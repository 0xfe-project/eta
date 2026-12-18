import {
  accessSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
} from "node:fs";
import { availableParallelism, homedir } from "node:os";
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

/**
 * Modules from `apps/client/nsh.json` that have no HarmonyOS native build and
 * are replaced in `.nsh/harmonyos-source-*` staging by file-level stubs.
 */
export const HARMONYOS_STUBBED_MODULES = {
  "nsh-file-dialogs": "src/shared/system-save.ts",
  "nsh-extra": "src/pages/chat/artifacts/system-share.ts",
} as const;

export const HARMONYOS_SYSTEM_SAVE_STUB = `/** HarmonyOS has no nsh-file-dialogs build. Saves go through the share sheet. */
export function fileDialogsAvailable(): boolean {
  return false;
}
export async function hasSaveDialog(): Promise<boolean> {
  return false;
}
export async function saveWithDialog(): Promise<string | null> {
  return null;
}
export async function revealSaved(): Promise<void> {}
`;

export const HARMONYOS_SYSTEM_SHARE_STUB = `/** HarmonyOS has no nsh-extra build. Nothing shares there. */
export async function shareAvailable(): Promise<boolean> {
  return false;
}
export async function showShare(content: { title: string; files: string[] }): Promise<{ action: "dismissed" }> {
  return { action: "dismissed" };
}
`;

export const HARMONYOS_FILE_DIALOGS_STUB_PATH =
  "./harmonyos-stubs/nsh-file-dialogs.ts";

export const HARMONYOS_FILE_DIALOGS_STUB = `/** HarmonyOS has no nsh-file-dialogs build. */
export const FileDialogs = {
  isAvailable: false as const,
  available(): boolean {
    return false;
  },
  async save(): Promise<string | null> {
    return null;
  },
  async reveal(): Promise<void> {},
  async open(): Promise<string | null> {
    return null;
  },
};
`;

export interface NshResolveConfig {
  alias?: Record<string, string>;
  [key: string]: unknown;
}

/**
 * Builds the `resolve` block for staged HarmonyOS `nsh.json`, aliasing
 * `nsh-file-dialogs` to a HarmonyOS no-op stub while preserving any existing
 * `resolve` and `resolve.alias` entries.
 */
export function buildHarmonyosResolve(
  metaResolve?: NshResolveConfig,
): NshResolveConfig {
  return {
    ...metaResolve,
    alias: {
      ...metaResolve?.alias,
      "nsh-file-dialogs": HARMONYOS_FILE_DIALOGS_STUB_PATH,
    },
  };
}

/**
 * Resolves the `dependencies` block written into staged HarmonyOS `nsh.json`.
 * Includes `nsh-platform-harmonyos` plus every HarmonyOS-compatible dependency
 * (including pure-TSX packages such as `nsh-ui-sdk`), while omitting native
 * desktop/mobile-only modules listed in `HARMONYOS_STUBBED_MODULES`.
 */
export function buildHarmonyosDependencies(
  metaDependencies: Record<string, unknown>,
): Record<string, unknown> {
  const deps: Record<string, unknown> = {
    // A release tag, not the default branch: v0.9.0 targets NSH 0.9 (moving to
    // ohos-arkui-binding 0.6.8 + ohos-xcomponent-binding 0.7.0 and retargeting
    // older nsh-* deps in third-party nshms to 0.9). harmonyos.nsh.lock pins
    // the tag's commit.
    "nsh-platform-harmonyos": {
      github: "huacnlee/nsh-platform-harmonyos",
      tag: "v0.9.0",
    },
  };
  for (const [name, spec] of Object.entries(metaDependencies)) {
    if (name in HARMONYOS_STUBBED_MODULES) continue;
    deps[name] = spec;
  }
  return deps;
}
