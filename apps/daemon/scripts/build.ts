/**
 * Build `eta-daemon`: one executable per platform, and a manifest the primary reads.
 *
 *   bun scripts/build.ts          this platform
 *   bun scripts/build.ts --all    every platform a daemon runs on (Linux and macOS, x64 and arm64)
 *   bun scripts/build.ts --all --assets    and each as a release publishes it, `<file>.gz`
 *
 * Bundles `src/main.ts` once to ESM `main.js` via `bun build` and packs it onto each target's
 * prebuilt Xmas.JS binary using `scripts/xmas-pack.ts`. Writes `out/dist/eta-daemon-<platform>`
 * and `out/dist/manifest.json`, and copies this platform's build to `out/eta-daemon` (what
 * `eta-daemon setup` is run from by hand). Every build carries the same version
 * (`--define ETA_DAEMON_VERSION`): `ETA_DAEMON_VERSION` from the environment, or the commit, with
 * a stamp when the tree has changes. The primary hands a daemon its build and replaces a daemon
 * that reports another version (`apps/eta/src/machines/builds.ts`).
 *
 * A released host does not carry the builds: a machine downloads its own from the release. Such a
 * file has to open on a bare Linux or macOS, which both have `gzip` and neither is sure to have
 * `xz` or `zstd`, so it is gzip. The manifest names each as `asset`, with the hash and size of
 * the file as published.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import process from "node:process";
import { gzipSync } from "node:zlib";
import {
  bundleForXmas,
  isXmasPlatform,
  packXmasBinary,
} from "../../../scripts/xmas-pack";
import { WIN32_SHIM, win32ShimFile } from "../src/win32-shim";

const PLATFORMS = [
  "linux-x64",
  "linux-arm64",
  "darwin-x64",
  "darwin-arm64",
] as const;

const root = resolve(import.meta.dirname, "..");
const out = join(root, "out");
const dist = join(out, "dist");
const bundleDir = join(out, "bundle");

function runCapture(command: string, args: readonly string[]): string {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : "";
}

function versionOf(): string {
  const given = process.env.ETA_DAEMON_VERSION?.trim();
  if (given !== undefined && given !== "") return given;
  const commit = runCapture("git", ["rev-parse", "--short=12", "HEAD"]);
  if (commit === "") return `dev.${Date.now().toString(36)}`;
  const dirty = runCapture("git", ["status", "--porcelain"]);
  return dirty === "" ? commit : `${commit}-dirty.${Date.now().toString(36)}`;
}

function bunExecutable(): string {
  const name = basename(process.execPath).toLowerCase();
  const bin = name.endsWith(".exe") ? name.slice(0, -4) : name;
  return bin === "bun" ? process.execPath : "bun";
}

const here = `${process.platform}-${process.arch}`;
const all = process.argv.includes("--all");
const targets = all ? [...PLATFORMS] : [here];
const version = versionOf();

for (const platform of targets) {
  if (!isXmasPlatform(platform)) {
    throw new Error(`Unsupported target platform for eta-daemon: ${platform}`);
  }
}

rmSync(dist, { recursive: true, force: true });
rmSync(bundleDir, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
mkdirSync(bundleDir, { recursive: true });

const bundleFile = join(bundleDir, "main.js");
await bundleForXmas({
  entrypoint: join(root, "src", "main.ts"),
  outfile: bundleFile,
  define: { ETA_DAEMON_VERSION: JSON.stringify(version) },
  minify: true,
  bunBin: bunExecutable(),
});

const mainJs = readFileSync(bundleFile);
const assets = process.argv.includes("--assets");
const sha256Of = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

interface Described {
  file: string;
  sha256: string;
  size: number;
}
const builds: Record<string, Described & { asset?: Described }> = {};
try {
  for (const platform of targets) {
    if (!isXmasPlatform(platform)) {
      throw new Error(
        `Unsupported target platform for eta-daemon: ${platform}`,
      );
    }
    const file = `eta-daemon-${platform}${platform.startsWith("win32") ? ".exe" : ""}`;
    const outfile = join(dist, file);
    await packXmasBinary({
      platform,
      mainJs,
      // The Windows error-code shim, beside `main.js` where `windows-api.ts` opens it.
      ...(platform.startsWith("win32")
        ? {
            assets: [
              {
                name: WIN32_SHIM,
                data: readFileSync(win32ShimFile()),
                mode: 0o644,
              },
            ],
          }
        : {}),
      outfile,
    });
    const bytes = readFileSync(outfile);
    builds[platform] = {
      file,
      sha256: sha256Of(bytes),
      size: statSync(outfile).size,
    };
    if (assets) {
      // Past 6 gzip gains a third of a percent here, once per release.
      const packed = gzipSync(bytes, { level: 9 });
      writeFileSync(join(dist, `${file}.gz`), packed);
      builds[platform].asset = {
        file: `${file}.gz`,
        sha256: sha256Of(packed),
        size: packed.byteLength,
      };
    }
  }
} finally {
  rmSync(bundleDir, { recursive: true, force: true });
}

writeFileSync(
  join(dist, "manifest.json"),
  `${JSON.stringify({ version, builds }, null, 2)}\n`,
);
if (builds[here] !== undefined) {
  const localOut = join(out, "eta-daemon");
  copyFileSync(join(dist, builds[here].file), localOut);
  if (process.platform !== "win32") chmodSync(localOut, 0o755);
}
console.log(`eta-daemon ${version}: ${Object.keys(builds).join(", ")}`);
