import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import {
  basename,
  delimiter,
  dirname,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import process from "node:process";
import {
  defaultSccacheDir,
  detectLinuxLlvmAr,
  isCiEnvironment,
} from "./nsh-client-args";

export const DEFAULT_PR_REPO = "0xfe-project/eta";
export const DEFAULT_PR_SECTION_TITLE = "Screenshots";

const MAX_GH_ATTACHMENTS = 50;
const STAMP_MTIME_TOLERANCE_MS = 50;

const WATCHED_FILES = [
  ".nsh_version",
  "apps/client/App.tsx",
  "apps/client/packaged-host-bootstrap.ts",
  "apps/client/nsh.json",
  "apps/client/nsh.lock",
  "apps/client/package.json",
  "packages/client-contracts/package.json",
  "packages/client-wire-proto/package.json",
] as const;

const WATCHED_DIRS = [
  "apps/client/src",
  "apps/client/assets",
  "packages/client-contracts/src",
  "packages/client-wire-proto/src",
] as const;

// Copied by scripts/nsh-client.ts on every nsh invocation (including check/test),
// so ignoring them prevents non-source runs from invalidating a fresh web bundle.
const IGNORED_WATCHED_PATHS = new Set([
  "apps/client/assets/qr-decoder.txt",
  "apps/client/assets/artifact-pdf-renderer.txt",
  "apps/client/assets/artifact-pdf-module-lexer.txt",
]);

interface ResolveNshOptions {
  repoRoot: string;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  platform?: NodeJS.Platform;
  which?: (bin: string) => string | null;
  probeVersion?: (bin: string) => string | undefined;
  isExecutable?: (path: string) => boolean;
}

interface ResolvedNshBinary {
  binary: string;
  version: string;
  source: "env" | "path" | "nshvm";
}

interface ResolveBuildEnvOptions {
  nshBinary: string;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  platform?: NodeJS.Platform;
  which?: (bin: string) => string | null;
  listDir?: (dir: string) => string[];
  isExecutable?: (path: string) => boolean;
}

interface ClientBuildFingerprint {
  fingerprint: string;
  maxMtimeMs: number;
  newestFile?: string;
  fileCount: number;
}

interface WebBundleStamp {
  nshVersion: string;
  fingerprint: string;
  builtAt?: string;
}

type FreshnessReason =
  | "forced-rebuild"
  | "missing-bundle"
  | "nsh-version-changed"
  | "sources-changed"
  | "stale-mtime"
  | "up-to-date";

interface WebBundleFreshness {
  fresh: boolean;
  reason: FreshnessReason;
  fingerprint: string;
  nshVersion: string;
  fileCount: number;
  detail?: string;
}

interface EnsureWebBundleOptions {
  repoRoot: string;
  webDir: string;
  mode: "incremental" | "rebuild";
  log?: (message: string) => void;
}

interface EnsureWebBundleResult {
  built: boolean;
  nshVersion: string;
  reason: FreshnessReason;
}

interface ShotMetadata {
  file: string;
  name: string;
  route: string;
  width: number;
  height: number;
  theme: "light" | "dark";
  ui: "legacy" | "next";
}

interface ExecGhOptions {
  cwd: string;
}

interface AttachScreenshotsOptions {
  prNumber: number;
  repo?: string;
  sectionTitle?: string;
  dryRun?: boolean;
  outDir: string;
  shots: ShotMetadata[];
  log?: (message: string) => void;
  execGh?: (args: string[], options: ExecGhOptions) => string;
}

interface AttachScreenshotsResult {
  mergedBody: string;
  editArgs: string[];
  dryRun: boolean;
}

function defaultWhich(bin: string): string | null {
  return typeof Bun !== "undefined" ? Bun.which(bin) : null;
}

function defaultIsExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function defaultProbeVersion(bin: string): string | undefined {
  const result = spawnSync(bin, ["--version"], {
    encoding: "utf8",
    timeout: 5_000,
  });
  if (result.error || result.status !== 0) return undefined;
  return parseNshVersionOutput(
    `${result.stdout ?? ""}\n${result.stderr ?? ""}`,
  );
}

function normalizeVersionToken(raw: string): string {
  return raw.trim().replace(/^v/i, "");
}

function toPosixRelative(repoRoot: string, absPath: string): string {
  return relative(repoRoot, absPath).split(sep).join("/");
}

/** Reads and normalizes the pinned nsh version from `<repoRoot>/.nsh_version`. */
export function readPinnedNshVersion(repoRoot: string): string {
  const versionPath = join(repoRoot, ".nsh_version");
  if (!existsSync(versionPath)) {
    throw new Error(`Missing .nsh_version file at ${versionPath}`);
  }
  const normalized = normalizeVersionToken(readFileSync(versionPath, "utf8"));
  if (!normalized) {
    throw new Error(`.nsh_version at ${versionPath} is empty`);
  }
  return normalized;
}

/** Extracts the semantic version string from `nsh --version` output. */
export function parseNshVersionOutput(output: string): string | undefined {
  const match = /\b(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)\b/.exec(output);
  return match ? match[1] : undefined;
}

function candidateNshvmRoots(
  env: NodeJS.ProcessEnv,
  homeDir: string,
): string[] {
  const roots = [
    env.NSHVM_DIR?.trim(),
    join(
      env.XDG_DATA_HOME?.trim() || join(homeDir, ".local", "share"),
      "nshvm",
    ),
    join(homeDir, "Library", "Application Support", "nshvm"),
    join(homeDir, ".nshvm"),
    env.LOCALAPPDATA?.trim()
      ? join(env.LOCALAPPDATA.trim(), "nshvm")
      : undefined,
  ].filter((item): item is string => Boolean(item));
  return [...new Set(roots)];
}

/** Resolves the pinned `nsh` binary matching `.nsh_version` via `ETA_NSH`, `PATH`, or `nshvm`. */
export function resolvePinnedNshBinary(
  options: ResolveNshOptions,
): ResolvedNshBinary {
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? homedir();
  const platform = options.platform ?? process.platform;
  const which = options.which ?? defaultWhich;
  const probeVersion = options.probeVersion ?? defaultProbeVersion;
  const isExecutable = options.isExecutable ?? defaultIsExecutable;

  const expectedVersion = readPinnedNshVersion(options.repoRoot);

  const envOverride = env.ETA_NSH?.trim();
  if (envOverride) {
    const resolved = isExecutable(envOverride)
      ? resolve(envOverride)
      : which(envOverride);
    if (!resolved) {
      throw new Error(
        `ETA_NSH is set to "${envOverride}", but it was not found or is not executable.`,
      );
    }
    return {
      binary: resolved,
      version: probeVersion(resolved) ?? expectedVersion,
      source: "env",
    };
  }

  let foundPathInfo: string | undefined;
  const pathNsh = which("nsh");
  if (pathNsh) {
    const pathVersion = probeVersion(pathNsh);
    if (pathVersion === expectedVersion) {
      return { binary: pathNsh, version: expectedVersion, source: "path" };
    }
    foundPathInfo = pathVersion
      ? ` (found ${pathVersion} at ${pathNsh})`
      : ` (found unrecognized nsh at ${pathNsh})`;
  }

  const binName = platform === "win32" ? "nsh.exe" : "nsh";
  for (const root of candidateNshvmRoots(env, homeDir)) {
    for (const versionDir of [expectedVersion, `v${expectedVersion}`]) {
      const candidate = join(root, "versions", versionDir, "bin", binName);
      if (isExecutable(candidate)) {
        return {
          binary: candidate,
          version: expectedVersion,
          source: "nshvm",
        };
      }
    }
  }

  // Fallback for non-standard nshvm install layouts on Unix systems.
  if (platform !== "win32" && which("nshvm")) {
    const shellProbe = spawnSync(
      "bash",
      [
        "-c",
        'eval "$(nshvm env --shell bash)" && nshvm use --no-install "$ETA_PINNED_NSH_VERSION" >/dev/null 2>&1 && command -v nsh',
      ],
      {
        encoding: "utf8",
        env: { ...env, ETA_PINNED_NSH_VERSION: expectedVersion },
        timeout: 10_000,
      },
    );
    if (!shellProbe.error && shellProbe.status === 0) {
      const rawBin = shellProbe.stdout.trim().split(/\r?\n/).pop()?.trim();
      if (rawBin) {
        let resolvedBin = rawBin;
        try {
          resolvedBin = realpathSync(rawBin);
        } catch {
          // Keep reported path when realpath is unavailable.
        }
        if (probeVersion(resolvedBin) === expectedVersion) {
          return {
            binary: resolvedBin,
            version: expectedVersion,
            source: "nshvm",
          };
        }
      }
    }
  }

  throw new Error(
    [
      `Pinned nsh version ${expectedVersion} (from .nsh_version) is not installed${foundPathInfo ?? ""}.`,
      "Install and activate it via nshvm:",
      `  nshvm install ${expectedVersion} && eval "$(nshvm env)" && nshvm use ${expectedVersion}`,
    ].join("\n"),
  );
}

/** Builds the child environment for `package:web` with pinned `nsh`, warm caches, and Linux `llvm-ar`. */
export function resolveUiSnapBuildEnv(
  options: ResolveBuildEnvOptions,
): NodeJS.ProcessEnv {
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? homedir();
  const platform = options.platform ?? process.platform;
  const which = options.which ?? defaultWhich;
  const next: NodeJS.ProcessEnv = { ...env };

  next.ETA_NSH = options.nshBinary;

  const nshDir = dirname(options.nshBinary);
  const existingPath = env.PATH ?? "";
  next.PATH = existingPath ? `${nshDir}${delimiter}${existingPath}` : nshDir;

  next.NSH_HOME = env.NSH_HOME?.trim() || join(homeDir, ".nsh");

  if (!env.RUSTC_WRAPPER?.trim() && which("sccache")) {
    next.RUSTC_WRAPPER = "sccache";
    if (!isCiEnvironment(env) && !env.SCCACHE_DIR?.trim()) {
      next.SCCACHE_DIR = defaultSccacheDir(homeDir);
    }
  }

  if (platform === "linux" && !env.AR_wasm32_unknown_unknown?.trim()) {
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

function stampPathForWebDir(webDir: string): string {
  return join(dirname(webDir), `.${basename(webDir)}.ui-snap-stamp.json`);
}

function walkWatchedDirectory(
  repoRoot: string,
  absDir: string,
  collected: string[],
): void {
  if (!existsSync(absDir)) return;
  const entries = readdirSync(absDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  for (const entry of entries) {
    if (entry.name === ".DS_Store") continue;
    const absPath = join(absDir, entry.name);
    if (entry.isDirectory()) {
      walkWatchedDirectory(repoRoot, absPath, collected);
    } else if (entry.isFile()) {
      const rel = toPosixRelative(repoRoot, absPath);
      if (IGNORED_WATCHED_PATHS.has(rel)) continue;
      collected.push(absPath);
    }
  }
}

/** Computes a content hash and max mtime across client build inputs. */
export function computeClientBuildFingerprint(
  repoRoot: string,
): ClientBuildFingerprint {
  const files: string[] = [];
  for (const relFile of WATCHED_FILES) {
    const absPath = join(repoRoot, relFile);
    if (existsSync(absPath) && statSync(absPath).isFile()) {
      files.push(absPath);
    }
  }
  for (const relDir of WATCHED_DIRS) {
    walkWatchedDirectory(repoRoot, join(repoRoot, relDir), files);
  }

  const normalized = files
    .map((absPath) => ({
      absPath,
      relPath: toPosixRelative(repoRoot, absPath),
    }))
    .sort((a, b) => a.relPath.localeCompare(b.relPath));

  const hash = createHash("sha256");
  let maxMtimeMs = 0;
  let newestFile: string | undefined;

  for (const { absPath, relPath } of normalized) {
    const stat = statSync(absPath);
    const content = readFileSync(absPath);
    hash.update(relPath);
    hash.update("\0");
    hash.update(String(content.byteLength));
    hash.update("\0");
    hash.update(content);
    hash.update("\0");
    if (stat.mtimeMs > maxMtimeMs) {
      maxMtimeMs = stat.mtimeMs;
      newestFile = relPath;
    }
  }

  return {
    fingerprint: hash.digest("hex"),
    maxMtimeMs,
    newestFile,
    fileCount: normalized.length,
  };
}

function readWebBundleStamp(
  webDir: string,
): { stamp: WebBundleStamp; mtimeMs: number } | undefined {
  const stampPath = stampPathForWebDir(webDir);
  if (!existsSync(stampPath)) return undefined;
  try {
    const parsed = JSON.parse(
      readFileSync(stampPath, "utf8"),
    ) as Partial<WebBundleStamp>;
    if (
      typeof parsed.nshVersion !== "string" ||
      typeof parsed.fingerprint !== "string"
    ) {
      return undefined;
    }
    return {
      stamp: {
        nshVersion: parsed.nshVersion,
        fingerprint: parsed.fingerprint,
        builtAt: parsed.builtAt,
      },
      mtimeMs: statSync(stampPath).mtimeMs,
    };
  } catch {
    return undefined;
  }
}

/** Writes the incremental build stamp sibling to `webDir`. */
export function writeWebBundleStamp(
  webDir: string,
  stamp: { nshVersion: string; fingerprint: string },
): string {
  const stampPath = stampPathForWebDir(webDir);
  mkdirSync(dirname(stampPath), { recursive: true });
  const payload: WebBundleStamp = {
    nshVersion: stamp.nshVersion,
    fingerprint: stamp.fingerprint,
    builtAt: new Date().toISOString(),
  };
  writeFileSync(stampPath, `${JSON.stringify(payload, null, 2)}\n`);
  return stampPath;
}

/** Checks whether `webDir` is fresh relative to client inputs and the pinned `nsh` version. */
export function checkWebBundleFreshness(options: {
  repoRoot: string;
  webDir: string;
  nshVersion: string;
  forceRebuild?: boolean;
}): WebBundleFreshness {
  const { fingerprint, maxMtimeMs, newestFile, fileCount } =
    computeClientBuildFingerprint(options.repoRoot);

  if (options.forceRebuild) {
    return {
      fresh: false,
      reason: "forced-rebuild",
      fingerprint,
      nshVersion: options.nshVersion,
      fileCount,
    };
  }

  const indexPath = join(options.webDir, "index.html");
  if (!existsSync(indexPath)) {
    return {
      fresh: false,
      reason: "missing-bundle",
      fingerprint,
      nshVersion: options.nshVersion,
      fileCount,
    };
  }

  const indexMtimeMs = statSync(indexPath).mtimeMs;
  const saved = readWebBundleStamp(options.webDir);
  if (saved && indexMtimeMs <= saved.mtimeMs + STAMP_MTIME_TOLERANCE_MS) {
    if (saved.stamp.nshVersion !== options.nshVersion) {
      return {
        fresh: false,
        reason: "nsh-version-changed",
        fingerprint,
        nshVersion: options.nshVersion,
        fileCount,
        detail: `${saved.stamp.nshVersion} -> ${options.nshVersion}`,
      };
    }
    if (saved.stamp.fingerprint !== fingerprint) {
      return {
        fresh: false,
        reason: "sources-changed",
        fingerprint,
        nshVersion: options.nshVersion,
        fileCount,
        detail: newestFile,
      };
    }
    return {
      fresh: true,
      reason: "up-to-date",
      fingerprint,
      nshVersion: options.nshVersion,
      fileCount,
    };
  }

  if (maxMtimeMs > indexMtimeMs) {
    return {
      fresh: false,
      reason: "stale-mtime",
      fingerprint,
      nshVersion: options.nshVersion,
      fileCount,
      detail: newestFile,
    };
  }

  return {
    fresh: true,
    reason: "up-to-date",
    fingerprint,
    nshVersion: options.nshVersion,
    fileCount,
  };
}

function runCommandInherit(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: "inherit",
    });
    child.once("error", rejectRun);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        resolveRun();
      } else {
        rejectRun(
          new Error(
            `${command} ${args.join(" ")} failed (${signal ? `signal=${signal}` : `exit=${code ?? "null"}`})`,
          ),
        );
      }
    });
  });
}

/** Ensures `apps/client/dist/Eta` is built with pinned `nsh` and warm caches when stale or forced. */
export async function ensureClientWebBundle(
  options: EnsureWebBundleOptions,
): Promise<EnsureWebBundleResult> {
  const log =
    options.log ??
    ((message: string) => {
      process.stdout.write(`${message}\n`);
    });

  const resolved = resolvePinnedNshBinary({ repoRoot: options.repoRoot });
  const freshness = checkWebBundleFreshness({
    repoRoot: options.repoRoot,
    webDir: options.webDir,
    nshVersion: resolved.version,
    forceRebuild: options.mode === "rebuild",
  });

  if (freshness.fresh) {
    if (!readWebBundleStamp(options.webDir)) {
      writeWebBundleStamp(options.webDir, {
        nshVersion: resolved.version,
        fingerprint: freshness.fingerprint,
      });
    }
    log(
      `[ui:snap] web bundle up-to-date (nsh ${resolved.version}, ${freshness.fileCount} source files) — skipping package:web`,
    );
    return {
      built: false,
      nshVersion: resolved.version,
      reason: freshness.reason,
    };
  }

  const stampPath = stampPathForWebDir(options.webDir);
  if (options.mode === "rebuild") {
    rmSync(options.webDir, { recursive: true, force: true });
    rmSync(stampPath, { force: true });
  }

  const detailSuffix = freshness.detail ? ` (${freshness.detail})` : "";
  log(
    `[ui:snap] building apps/client web bundle [${freshness.reason}${detailSuffix}, nsh ${resolved.version} via ${resolved.source}]...`,
  );

  const buildEnv = resolveUiSnapBuildEnv({ nshBinary: resolved.binary });
  const bunBin = process.execPath || "bun";
  await runCommandInherit(
    bunBin,
    ["run", "--cwd", "apps/client", "package:web"],
    options.repoRoot,
    buildEnv,
  );

  const indexPath = join(options.webDir, "index.html");
  if (!existsSync(indexPath)) {
    throw new Error(
      `package:web finished without producing expected bundle at ${indexPath}`,
    );
  }

  const postBuild = computeClientBuildFingerprint(options.repoRoot);
  writeWebBundleStamp(options.webDir, {
    nshVersion: resolved.version,
    fingerprint: postBuild.fingerprint,
  });

  return {
    built: true,
    nshVersion: resolved.version,
    reason: freshness.reason,
  };
}

function sanitizeInlineCell(value: string): string {
  return value.replace(/\|/g, "/").replace(/\s+/g, " ").trim();
}

/** Formats alt text safe for both Markdown image syntax and `gh pr edit --attach <path>#<alt>`. */
export function formatShotAltText(shot: ShotMetadata): string {
  return `${shot.name} — ${shot.route} (${shot.width}x${shot.height}, ${shot.theme}, ${shot.ui})`
    .replace(/#/g, "")
    .replace(/\|/g, "/")
    .replace(/\[/g, "(")
    .replace(/\]/g, ")")
    .replace(/\s+/g, " ")
    .trim();
}

function stripClosingHashes(raw: string): string {
  const trimmed = raw.trimEnd();
  let end = trimmed.length;
  while (end > 0 && trimmed[end - 1] === "#") end--;
  if (end === trimmed.length) return trimmed;
  if (end === 0 || trimmed[end - 1] === " " || trimmed[end - 1] === "\t") {
    return trimmed.slice(0, end).trimEnd();
  }
  return trimmed;
}

function parseAtxHeading(
  line: string,
): { level: number; text: string } | undefined {
  let i = 0;
  while (i < line.length && i < 3 && line[i] === " ") i++;
  let level = 0;
  while (i + level < line.length && line[i + level] === "#") level++;
  if (level < 1 || level > 6) return undefined;
  const afterHashes = i + level;
  if (
    afterHashes < line.length &&
    line[afterHashes] !== " " &&
    line[afterHashes] !== "\t"
  ) {
    return undefined;
  }
  const text = stripClosingHashes(line.slice(afterHashes).trimStart());
  return { level, text };
}

function parseSectionHeading(sectionTitle: string): {
  level: number;
  text: string;
  markdown: string;
} {
  const trimmed = sectionTitle.trim();
  const parsed = parseAtxHeading(trimmed);
  if (parsed && parsed.text.length > 0) {
    return {
      level: parsed.level,
      text: parsed.text,
      markdown: `${"#".repeat(parsed.level)} ${parsed.text}`,
    };
  }
  const text = trimmed || DEFAULT_PR_SECTION_TITLE;
  return { level: 2, text, markdown: `## ${text}` };
}

/** Renders a clean GFM Markdown screenshot section with relative `./<file>` links for `gh --attach`. */
export function renderScreenshotsMarkdownSection(
  shots: ShotMetadata[],
  sectionTitle: string = DEFAULT_PR_SECTION_TITLE,
): string {
  const heading = parseSectionHeading(sectionTitle);
  const rows = shots.map((shot) => {
    const capture = `\`${sanitizeInlineCell(shot.name)}\` (\`${sanitizeInlineCell(shot.route)}\`)`;
    const viewport = `\`${shot.width}x${shot.height}\``;
    const theme = `\`${shot.theme}\``;
    const ui = `\`${shot.ui}\``;
    const alt = formatShotAltText(shot);
    return `| ${capture} | ${viewport} | ${theme} | ${ui} | ![${alt}](./${shot.file}) |`;
  });

  return [
    heading.markdown,
    "",
    "| Capture | Viewport | Theme | UI | Preview |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

function updateFenceState(
  line: string,
  state: { char?: "`" | "~"; length: number },
): boolean {
  let i = 0;
  while (i < line.length && i < 3 && line[i] === " ") i++;
  if (state.char) {
    let count = 0;
    while (i + count < line.length && line[i + count] === state.char) count++;
    if (count >= state.length && line.slice(i + count).trim() === "") {
      state.char = undefined;
      state.length = 0;
    }
    return true;
  }
  const ch = line[i];
  if (ch !== "`" && ch !== "~") return false;
  let count = 0;
  while (i + count < line.length && line[i + count] === ch) count++;
  if (count < 3) return false;
  const rest = line.slice(i + count);
  if (ch === "`" && rest.includes("`")) return false;
  state.char = ch;
  state.length = count;
  return true;
}

/** Replaces an existing matching Markdown section (ignoring fenced code blocks) or appends it cleanly. */
export function upsertMarkdownSection(
  existingBody: string,
  sectionMarkdown: string,
  sectionTitle: string = DEFAULT_PR_SECTION_TITLE,
): string {
  const target = parseSectionHeading(sectionTitle);
  const normalizedBody = existingBody.replace(/\r\n/g, "\n");
  const normalizedSection = sectionMarkdown.replace(/\r\n/g, "\n").trim();

  if (!normalizedBody.trim()) {
    return `${normalizedSection}\n`;
  }

  const lines = normalizedBody.split("\n");
  const fenceState: { char?: "`" | "~"; length: number } = { length: 0 };
  let startIdx = -1;
  let endIdx = lines.length;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (updateFenceState(line, fenceState)) continue;

    const heading = parseAtxHeading(line);
    if (!heading) continue;
    const { level, text } = heading;

    if (startIdx === -1) {
      if (
        level === target.level &&
        text.toLowerCase() === target.text.toLowerCase()
      ) {
        startIdx = i;
      }
    } else if (level <= target.level) {
      endIdx = i;
      break;
    }
  }

  if (startIdx === -1) {
    return `${normalizedBody.trimEnd()}\n\n${normalizedSection}\n`;
  }

  const before = lines.slice(0, startIdx).join("\n").trimEnd();
  const after = lines.slice(endIdx).join("\n").trimStart();
  const parts = [before, normalizedSection, after].filter(
    (part) => part.length > 0,
  );
  return `${parts.join("\n\n")}\n`;
}

function defaultExecGh(args: string[], options: ExecGhOptions): string {
  const result = spawnSync("gh", args, {
    cwd: options.cwd,
    encoding: "utf8",
  });
  if (result.error) {
    throw new Error(`Failed to execute gh: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail =
      result.stderr?.trim() ||
      result.stdout?.trim() ||
      `exit status ${result.status ?? "null"}`;
    throw new Error(`gh ${args.slice(0, 3).join(" ")} failed: ${detail}`);
  }
  return result.stdout ?? "";
}

/** Merges a `## Screenshots` section into a PR body and uploads PNGs inline via `gh pr edit --attach`. */
export function attachScreenshotsToPr(
  options: AttachScreenshotsOptions,
): AttachScreenshotsResult {
  const repo = options.repo?.trim() || DEFAULT_PR_REPO;
  const sectionTitle = options.sectionTitle?.trim() || DEFAULT_PR_SECTION_TITLE;
  const dryRun = options.dryRun ?? false;
  const execGh = options.execGh ?? defaultExecGh;
  const log =
    options.log ??
    ((message: string) => {
      process.stdout.write(`${message}\n`);
    });

  if (options.shots.length === 0) {
    throw new Error("Cannot attach screenshots to PR: no shots were captured.");
  }
  if (options.shots.length > MAX_GH_ATTACHMENTS) {
    throw new Error(
      `Cannot attach ${options.shots.length} screenshots in one call: gh pr edit --attach supports at most ${MAX_GH_ATTACHMENTS} files.`,
    );
  }

  let existingBody = "";
  try {
    const raw = execGh(
      ["pr", "view", "-R", repo, String(options.prNumber), "--json", "body"],
      { cwd: options.outDir },
    );
    const parsed = JSON.parse(raw) as { body?: unknown };
    existingBody = typeof parsed.body === "string" ? parsed.body : "";
  } catch (error) {
    if (!dryRun) throw error;
    const message = error instanceof Error ? error.message : String(error);
    log(
      `[ui:snap] dry-run warning: could not read PR #${options.prNumber} body (${message}); previewing append onto empty body`,
    );
  }

  const sectionMarkdown = renderScreenshotsMarkdownSection(
    options.shots,
    sectionTitle,
  );
  const mergedBody = upsertMarkdownSection(
    existingBody,
    sectionMarkdown,
    sectionTitle,
  );

  const bodyFilePath = join(
    options.outDir,
    `.pr-body-${options.prNumber}-${process.pid}.md`,
  );
  const attachArgs = options.shots.flatMap((shot) => [
    "--attach",
    `./${shot.file}#${formatShotAltText(shot)}`,
  ]);
  const editArgs = [
    "pr",
    "edit",
    "-R",
    repo,
    String(options.prNumber),
    "--body-file",
    bodyFilePath,
    ...attachArgs,
  ];

  if (dryRun) {
    log(
      `[ui:snap] dry-run: would run in ${options.outDir}:\n  gh ${editArgs.map((arg) => (/\s/.test(arg) ? JSON.stringify(arg) : arg)).join(" ")}`,
    );
    log(`[ui:snap] dry-run merged section:\n${sectionMarkdown}`);
    return { mergedBody, editArgs, dryRun: true };
  }

  mkdirSync(options.outDir, { recursive: true });
  writeFileSync(bodyFilePath, mergedBody);
  try {
    execGh(editArgs, { cwd: options.outDir });
    log(
      `[ui:snap] attached ${options.shots.length} screenshot(s) to ${repo}#${options.prNumber}`,
    );
  } finally {
    if (existsSync(bodyFilePath)) {
      unlinkSync(bodyFilePath);
    }
  }

  return { mergedBody, editArgs, dryRun: false };
}
