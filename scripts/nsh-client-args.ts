import {
  accessSync,
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { availableParallelism, homedir, tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

/**
 * Returns whether the current environment represents CI (`process.env.CI` set
 * to a truthy value other than `""`, `"0"`, or `"false"`).
 */
export function isCiEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.CI;
  if (raw === undefined) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized !== "" && normalized !== "0" && normalized !== "false";
}

/**
 * Default `-j` worker count for `nsh test`.
 *
 * Each test file runs on its own QuickJS engine, and `nsh-testing` hardcodes a
 * 5 s `WAIT` budget for first render (`crates/nsh-testing/src/headless/mod.rs`).
 * On 2-3 core CI runners (e.g. macOS) where Turbo runs sibling tasks concurrently,
 * `-j 2` oversubscribes CPU during cold starts and pushes first render past 5 s.
 * On 4+ core runners (Linux/Windows CI and local machines), `-j 2` is safe and
 * cuts the 299-file client test suite roughly in half.
 */
export function defaultClientTestJobs(
  env: NodeJS.ProcessEnv = process.env,
  parallelism = availableParallelism(),
): number {
  if (!isCiEnvironment(env)) return 2;
  return parallelism >= 4 ? 2 : 1;
}

/**
 * Derives the `nsh` CLI argument list for `scripts/nsh-client.ts`, injecting
 * `-j <jobs>` immediately after `test` when no job count or help flag is given.
 */
export function resolveNshClientArgs(
  rawArgs: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  if (rawArgs[0] !== "test") return [...rawArgs];
  const separator = rawArgs.indexOf("--");
  const flagArgs =
    separator === -1 ? rawArgs.slice(1) : rawArgs.slice(1, separator);
  if (flagArgs.includes("--help") || flagArgs.includes("-h")) {
    return [...rawArgs];
  }
  const jobsGiven = flagArgs.some(
    (arg) =>
      arg === "-j" ||
      arg === "--jobs" ||
      arg.startsWith("--jobs=") ||
      /^-j.+/.test(arg),
  );
  if (jobsGiven) return [...rawArgs];
  return [
    "test",
    "-j",
    String(defaultClientTestJobs(env)),
    ...rawArgs.slice(1),
  ];
}

export interface ClientTestShard {
  index: number;
  total: number;
}

const NSH_TEST_VALUE_FLAGS = new Set([
  "-j",
  "--jobs",
  "--filter",
  "--junit",
  "--target",
  "--browser",
  "--web-host",
  "--device",
  "--display",
]);

const CLIENT_TEST_IGNORED_DIRS = new Set([
  ".git",
  ".nsh",
  ".turbo",
  "dist",
  "node_modules",
  "out",
]);

function compareCodepoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isClientTestFile(fileName: string): boolean {
  return fileName.endsWith(".test.ts") || fileName.endsWith(".test.tsx");
}

/**
 * Parses a 1-based `<index>/<total>` shard specification, returning `undefined`
 * when unset or blank and throwing on malformed or out-of-range values.
 */
export function parseClientTestShard(
  raw: string | undefined,
): ClientTestShard | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  const match = /^(\d+)\/(\d+)$/.exec(trimmed);
  if (!match) {
    throw new Error(
      `Invalid test shard "${raw}" (expected <index>/<total>, e.g. 1/2).`,
    );
  }
  const index = Number(match[1]);
  const total = Number(match[2]);
  if (
    !Number.isSafeInteger(index) ||
    !Number.isSafeInteger(total) ||
    total < 1 ||
    index < 1 ||
    index > total
  ) {
    throw new Error(
      `Invalid test shard "${raw}" (require 1 <= index <= total and total >= 1).`,
    );
  }
  return { index, total };
}

/**
 * Strips `--shard` flags (which `nsh test` does not understand) and resolves
 * the active test shard from `--shard` or `ETA_CLIENT_TEST_SHARD`.
 */
export function extractClientTestShardArgs(
  rawArgs: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): { args: string[]; shard: ClientTestShard | undefined } {
  if (rawArgs[0] !== "test") {
    return { args: [...rawArgs], shard: undefined };
  }

  const separator = rawArgs.indexOf("--");
  const flagEnd = separator === -1 ? rawArgs.length : separator;
  const stripped: string[] = ["test"];
  let hasCliShard = false;
  let cliShardRaw: string | undefined;
  let hasHelp = false;
  let hasPositionalPath = separator !== -1 && separator + 1 < rawArgs.length;

  for (let i = 1; i < flagEnd; i += 1) {
    const arg = rawArgs[i]!;
    if (arg === "--shard") {
      const next = i + 1 < flagEnd ? rawArgs[i + 1] : undefined;
      if (next === undefined) {
        throw new Error(
          "Missing value for --shard (expected <index>/<total>).",
        );
      }
      hasCliShard = true;
      cliShardRaw = next;
      i += 1;
      continue;
    }
    if (arg.startsWith("--shard=")) {
      const value = arg.slice("--shard=".length);
      if (value.trim() === "") {
        throw new Error(
          "Missing value for --shard (expected <index>/<total>).",
        );
      }
      hasCliShard = true;
      cliShardRaw = value;
      continue;
    }

    stripped.push(arg);
    if (arg === "--help" || arg === "-h") {
      hasHelp = true;
      continue;
    }
    if (NSH_TEST_VALUE_FLAGS.has(arg)) {
      if (i + 1 < flagEnd) {
        stripped.push(rawArgs[i + 1]!);
        i += 1;
      }
      continue;
    }
    if (!arg.startsWith("-")) {
      hasPositionalPath = true;
    }
  }

  if (separator !== -1) {
    stripped.push(...rawArgs.slice(separator));
  }

  if (hasHelp) {
    return { args: stripped, shard: undefined };
  }

  if (hasCliShard) {
    const shard = parseClientTestShard(cliShardRaw);
    if (hasPositionalPath) {
      throw new Error("Cannot combine --shard with an explicit test path.");
    }
    return { args: stripped, shard };
  }

  if (hasPositionalPath) {
    return { args: stripped, shard: undefined };
  }

  return {
    args: stripped,
    shard: parseClientTestShard(env.ETA_CLIENT_TEST_SHARD),
  };
}

/**
 * Lists all client test files (`*.test.ts`, `*.test.tsx`) under `clientTestDir`
 * as POSIX relative paths in deterministic codepoint order.
 */
export function listClientTestFiles(clientTestDir: string): string[] {
  if (!existsSync(clientTestDir)) return [];
  const found: string[] = [];

  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (CLIENT_TEST_IGNORED_DIRS.has(entry.name)) continue;
        walk(join(dir, entry.name), rel);
      } else if (entry.isFile() && isClientTestFile(entry.name)) {
        found.push(rel);
      }
    }
  };

  walk(clientTestDir, "");
  return found.sort(compareCodepoint);
}

/**
 * Deterministically partitions sorted test files across `shard.total` shards
 * using interleaved modulo assignment (`idx % total === index - 1`).
 */
export function partitionClientTestFiles(
  files: readonly string[],
  shard: ClientTestShard,
): string[] {
  if (
    !Number.isSafeInteger(shard.index) ||
    !Number.isSafeInteger(shard.total) ||
    shard.total < 1 ||
    shard.index < 1 ||
    shard.index > shard.total
  ) {
    throw new Error(
      `Invalid test shard ${String(shard.index)}/${String(shard.total)}.`,
    );
  }
  const sorted = Array.from(new Set(files)).sort(compareCodepoint);
  return sorted.filter((_, idx) => idx % shard.total === shard.index - 1);
}

export interface StagedClientWorkspace {
  stagingRoot: string;
  stagedClientDir: string;
  selectedFiles: string[];
  totalFiles: number;
}

function linkDirectory(source: string, destination: string): void {
  symlinkSync(
    source,
    destination,
    process.platform === "win32" ? "junction" : "dir",
  );
}

function copyDirectory(source: string, destination: string): void {
  cpSync(source, destination, { recursive: true, dereference: true });
}

/**
 * Stages a temporary `<root>/apps/client` mirror containing only the test files
 * assigned to `shard`, preserving ancestor paths (`packages`, `test`,
 * `node_modules`) while copying internal client subdirectories (`src`, `assets`,
 * `scripts`, `test/fixtures`) so `nsh`'s bundler sees every imported asset's
 * `realpath` strictly inside `stagedClientDir`.
 */
export function stageShardedClientWorkspace(options: {
  repoRoot: string;
  shard: ClientTestShard;
  tempRoot?: string;
}): StagedClientWorkspace {
  const { repoRoot, shard } = options;
  const clientDir = join(repoRoot, "apps", "client");
  const clientTestDir = join(clientDir, "test");
  const allFiles = listClientTestFiles(clientTestDir);
  const selectedFiles = partitionClientTestFiles(allFiles, shard);
  const selectedSet = new Set(selectedFiles);

  const stagingRoot = mkdtempSync(
    join(
      options.tempRoot ?? tmpdir(),
      `eta-client-shard-${shard.index}of${shard.total}-`,
    ),
  );

  try {
    for (const topDir of ["node_modules", "packages", "test"]) {
      const src = join(repoRoot, topDir);
      if (existsSync(src)) {
        linkDirectory(src, join(stagingRoot, topDir));
      }
    }

    const stagedClientDir = join(stagingRoot, "apps", "client");
    mkdirSync(stagedClientDir, { recursive: true });

    const skippedClientEntries = new Set([
      ".nsh",
      "dist",
      "out",
      "target",
      "test",
    ]);
    for (const entry of readdirSync(clientDir, { withFileTypes: true })) {
      if (skippedClientEntries.has(entry.name)) continue;
      const src = join(clientDir, entry.name);
      const dst = join(stagedClientDir, entry.name);
      if (entry.name === "node_modules") {
        linkDirectory(src, dst);
      } else if (entry.isDirectory()) {
        // Copy internal client trees (src, assets, scripts, ...) so nsh's bundler
        // sees every asset's realpath inside stagedClientDir rather than outside it.
        copyDirectory(src, dst);
      } else if (entry.isFile()) {
        copyFileSync(src, dst);
      } else if (entry.isSymbolicLink()) {
        if (statSync(src).isDirectory()) copyDirectory(src, dst);
        else copyFileSync(src, dst);
      }
    }

    const iconsDir = join(clientDir, ".nsh", "icons");
    if (existsSync(iconsDir)) {
      mkdirSync(join(stagedClientDir, ".nsh"), { recursive: true });
      copyDirectory(iconsDir, join(stagedClientDir, ".nsh", "icons"));
    }

    const populateTestDir = (
      srcDir: string,
      dstDir: string,
      relPrefix: string,
    ) => {
      mkdirSync(dstDir, { recursive: true });
      for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
        const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        const src = join(srcDir, entry.name);
        const dst = join(dstDir, entry.name);
        if (entry.isDirectory()) {
          if (CLIENT_TEST_IGNORED_DIRS.has(entry.name)) continue;
          const dirPrefix = `${rel}/`;
          const containsTests = allFiles.some((file) =>
            file.startsWith(dirPrefix),
          );
          if (!containsTests) {
            copyDirectory(src, dst);
          } else {
            populateTestDir(src, dst, rel);
          }
        } else if (entry.isFile()) {
          if (isClientTestFile(entry.name)) {
            if (selectedSet.has(rel)) {
              copyFileSync(src, dst);
            }
          } else {
            copyFileSync(src, dst);
          }
        }
      }
    };

    if (existsSync(clientTestDir)) {
      populateTestDir(clientTestDir, join(stagedClientDir, "test"), "");
    }

    return {
      stagingRoot,
      stagedClientDir,
      selectedFiles,
      totalFiles: allFiles.length,
    };
  } catch (error) {
    rmSync(stagingRoot, { recursive: true, force: true });
    throw error;
  }
}

export const HARMONYOS_RUNNER_LOCK_FILE = "harmonyos-runner.Cargo.lock";

/**
 * Pre-seeds `.nsh/harmonyos/runner/Cargo.lock` from the repo-tracked lockfile so
 * `nsh-platform-harmonyos` builds keep compatible transitive crate resolutions.
 */
export function seedHarmonyosRunnerCargoLock(
  clientDir: string,
): string | undefined {
  const source = join(clientDir, HARMONYOS_RUNNER_LOCK_FILE);
  if (!existsSync(source)) return undefined;
  const runnerDir = join(clientDir, ".nsh", "harmonyos", "runner");
  mkdirSync(runnerDir, { recursive: true });
  const target = join(runnerDir, "Cargo.lock");
  copyFileSync(source, target);
  return target;
}

function cargoLockStringField(line: string, key: string): string | undefined {
  if (!line.startsWith(key)) return undefined;
  const rest = line.slice(key.length).trimStart();
  if (!rest.startsWith("=")) return undefined;
  const value = rest.slice(1).trim();
  return value.startsWith('"') && value.endsWith('"') && value.length >= 2
    ? value.slice(1, -1)
    : undefined;
}

/** Returns every resolved `version` recorded for `packageName` in a Cargo.lock file. */
export function cargoLockVersionsOf(
  lockText: string,
  packageName: string,
): string[] {
  const versions: string[] = [];
  let inPackage = false;
  let name: string | undefined;
  let version: string | undefined;

  const flush = () => {
    if (name === packageName && version !== undefined) {
      versions.push(version);
    }
    name = undefined;
    version = undefined;
  };

  for (const rawLine of lockText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("[")) {
      flush();
      inPackage = line === "[[package]]";
      continue;
    }
    if (!inPackage) continue;
    const parsedName = cargoLockStringField(line, "name");
    if (parsedName !== undefined) {
      name = parsedName;
      continue;
    }
    const parsedVersion = cargoLockStringField(line, "version");
    if (parsedVersion !== undefined) {
      version = parsedVersion;
    }
  }
  flush();
  return versions;
}

/** Default shared `sccache` directory across local eta git worktrees. */
export function defaultSccacheDir(homeDir = homedir()): string {
  return join(homeDir, ".cache", "eta-sccache");
}

interface DetectLlvmArOptions {
  which?: (bin: string) => string | null;
  listDir?: (dir: string) => string[];
  isExecutable?: (path: string) => boolean;
}

function defaultWhich(bin: string): string | null {
  return typeof Bun !== "undefined" ? Bun.which(bin) : null;
}

function defaultListDir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function defaultIsExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Finds `llvm-ar` on Linux for `wasm32-unknown-unknown` builds, checking `PATH`
 * first and falling back to versioned LLVM directories (`/usr/lib/llvm-*` and
 * `/usr/bin/llvm-ar-*`) ordered highest version first.
 */
export function detectLinuxLlvmAr(
  options: DetectLlvmArOptions = {},
): string | undefined {
  const which = options.which ?? defaultWhich;
  const listDir = options.listDir ?? defaultListDir;
  const isExecutable = options.isExecutable ?? defaultIsExecutable;

  const fromPath = which("llvm-ar");
  if (fromPath) return fromPath;

  const llvmDirs = listDir("/usr/lib")
    .map((name) => {
      const match = /^llvm-(\d+)$/.exec(name);
      return match ? { name, version: Number(match[1]) } : null;
    })
    .filter(
      (entry): entry is { name: string; version: number } => entry !== null,
    )
    .sort((a, b) => b.version - a.version);

  for (const { name } of llvmDirs) {
    const candidate = `/usr/lib/${name}/bin/llvm-ar`;
    if (isExecutable(candidate)) return candidate;
  }

  const versionedBins = listDir("/usr/bin")
    .map((name) => {
      const match = /^llvm-ar-(\d+)$/.exec(name);
      return match ? { name, version: Number(match[1]) } : null;
    })
    .filter(
      (entry): entry is { name: string; version: number } => entry !== null,
    )
    .sort((a, b) => b.version - a.version);

  for (const { name } of versionedBins) {
    const candidate = `/usr/bin/${name}`;
    if (isExecutable(candidate)) return candidate;
  }

  return undefined;
}

interface ResolveNshClientEnvOptions extends DetectLlvmArOptions {
  env?: NodeJS.ProcessEnv;
  target?: string;
  platform?: NodeJS.Platform;
  homeDir?: string;
}

/**
 * Resolves the child environment for spawning `nsh` commands, wiring local
 * `sccache` defaults across git worktrees outside CI and auto-detecting
 * `llvm-ar` for Linux web targets when unset.
 */
export function resolveNshClientEnv(
  options: ResolveNshClientEnvOptions = {},
): NodeJS.ProcessEnv {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const homeDir = options.homeDir ?? homedir();
  const which = options.which ?? defaultWhich;
  const next: NodeJS.ProcessEnv = { ...env };

  if (!isCiEnvironment(env)) {
    if (env.RUSTC_WRAPPER === undefined && which("sccache")) {
      next.RUSTC_WRAPPER = "sccache";
      if (!env.SCCACHE_DIR?.trim()) {
        next.SCCACHE_DIR = defaultSccacheDir(homeDir);
      }
    }
  }

  if (
    platform === "linux" &&
    options.target === "web" &&
    !env.AR_wasm32_unknown_unknown?.trim()
  ) {
    const llvmAr = detectLinuxLlvmAr({
      which,
      listDir: options.listDir,
      isExecutable: options.isExecutable,
    });
    if (llvmAr) {
      next.AR_wasm32_unknown_unknown = llvmAr;
    }
  }

  return next;
}

/** Ensures Cargo did not resolve multiple copies of critical HarmonyOS crates. */
export function assertUniqueHarmonyosCargoCrates(
  lockText: string,
  crateNames: readonly string[] = [
    "nsh-platform-harmonyos",
    "ohos-xcomponent-binding",
    "ohos-arkui-binding",
  ],
): void {
  for (const crateName of crateNames) {
    const versions = cargoLockVersionsOf(lockText, crateName);
    if (versions.length > 1) {
      throw new Error(
        `HarmonyOS runner Cargo.lock resolved multiple versions of ${crateName}: ${versions.join(", ")}`,
      );
    }
  }
}
