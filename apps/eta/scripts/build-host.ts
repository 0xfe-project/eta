/**
 * Build the host as a release ships it: `apps/eta/out/host/`, or the directory given.
 *
 *   bun apps/eta/scripts/build-host.ts [out]
 *
 * One file, `eta-host` (`eta-host.exe` on Windows): the host (`apps/eta`) bundled to ESM and
 * packed into an Xmas.JS `XMASPKG` single binary with everything it reads at run time inside the
 * payload. `apps/eta/scripts/embed.ts` generates the entry, worker entrypoints, and
 * `embedded-manifest.json`, and `apps/eta/src/resources.ts` loads them from the extracted app
 * directory:
 *
 *   migrations/     apps/eta/src/migrations
 *   web/            apps/client/dist/Eta, the page (built first: `bun run --cwd apps/client package:web`)
 *                   without its `.gz` copies, and THIRD_PARTY_NOTICES.md, written here next to it
 *   cpa/            CLIProxyAPI for this platform, and `cpa-launcher` next to it, both compressed
 *   daemon/         the manifest of the eta-daemon builds made with it: the version, and each
 *                   platform's file, hash and size
 *   workers/        bundled worker thread entrypoints
 *   native/         on Windows, the error-code shim DLL (`apps/daemon/native`, `windows-api.ts`)
 *
 * The daemons themselves are not in the file (`apps/eta/src/machines/builds.ts`). A release builds
 * them once and publishes each beside the host, and its hosts are built with `ETA_DAEMON_DIST`
 * naming the directory that has their manifest (`apps/daemon/scripts/build.ts --all --assets`): a
 * machine then downloads its daemon from the release. Without it this is a host no release knows,
 * so the daemons are built here and laid out in `daemon/` beside the executable, which is where
 * such a host serves them from.
 *
 * The host is the same build as its daemons: it takes their version from their manifest
 * (`ETA_DAEMON_VERSION`, or what `apps/daemon/scripts/build.ts` makes of the commit) and the commit
 * from git, by `--define` (`apps/eta/src/version.ts`). `ETA_HOST_UPSTREAM` is the repository the
 * build takes its upgrades from (`apps/eta/src/upgrade/upstream.ts`): `release.yml` names its own,
 * which is how a fork's builds come to follow the fork.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { cp } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { parseUpstream } from "../../../packages/releases/src/upstream";
import { WIN32_SHIM, win32ShimFile } from "../../daemon/src/win32-shim";
import {
  bundleForXmas,
  isXmasPlatform,
  packXmasBinary,
  type PackEntry,
} from "../../../scripts/xmas-pack";
import { EMBEDDED_MANIFEST } from "../src/resources";
import { bunExecutable } from "./bun-executable";
import { ptyFiles, writeEmbedded } from "./embed";
import { thirdPartyNotices } from "./notices";

const PLATFORM_OSES = [
  "darwin",
  "win32",
  "linux",
  "freebsd",
  "openbsd",
  "netbsd",
] as const;

const root = resolve(import.meta.dirname, "../../..");
const app = join(root, "apps", "eta");
const out = resolve(process.argv[2] ?? join(app, "out", "host"));

const platform = `${process.platform}-${process.arch}`;
if (!isXmasPlatform(platform)) {
  console.error(`Unsupported target platform for eta-host: ${platform}`);
  process.exit(1);
}

const runningBun = bunExecutable();
const bunName = basename(runningBun).toLowerCase();
const bunBin = bunName === "bun" || bunName === "bun.exe" ? runningBun : "bun";

const selectedWeb = process.env.ETA_WEB_DIR?.trim();
const web = selectedWeb
  ? resolve(root, selectedWeb)
  : join(root, "apps", "client", "dist", "Eta");
if (!existsSync(join(web, "index.html"))) {
  console.error(
    selectedWeb
      ? `no built frontend at ${web}: build ETA_WEB_DIR first`
      : `no built page at ${web}: run \`bun run --cwd apps/client package:web\` first`,
  );
  process.exit(1);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// With the page, so the one file carries its notices and the host serves them.
writeFileSync(join(web, "THIRD_PARTY_NOTICES.md"), thirdPartyNotices(root));

// The daemon for every platform it runs on: what this host keeps its machines at and installs new
// ones from (`apps/eta/src/machines/builds.ts`).
const released = process.env.ETA_DAEMON_DIST?.trim();
const daemons = released
  ? resolve(root, released)
  : join(root, "apps", "daemon", "out", "dist");
if (!released) {
  const daemonBuild = spawnSync(
    bunBin,
    ["run", "--cwd", join(root, "apps", "daemon"), "build:all"],
    { cwd: root, encoding: "utf8" },
  );
  if (daemonBuild.stdout !== "") process.stdout.write(daemonBuild.stdout);
  if (daemonBuild.stderr !== "") process.stderr.write(daemonBuild.stderr);
  if (daemonBuild.status !== 0) process.exit(daemonBuild.status ?? 1);
}
const { version, builds } = JSON.parse(
  readFileSync(join(daemons, "manifest.json"), "utf8"),
) as { version: string; builds: Record<string, { asset?: unknown }> };
if (released) {
  // A host that sends machines to a release has to be able to name every file in it.
  const bare = Object.entries(builds)
    .filter(([, build]) => build.asset === undefined)
    .map(([target]) => target);
  const wanted = process.env.ETA_DAEMON_VERSION?.trim();
  if (bare.length > 0 || (wanted && wanted !== version)) {
    console.error(
      bare.length > 0
        ? `${daemons}/manifest.json names no release file for ${bare.join(", ")}: build the daemons with --assets`
        : `${daemons} holds the daemons of ${version}, not of ${wanted}`,
    );
    process.exit(1);
  }
} else {
  await cp(daemons, join(out, "daemon"), { recursive: true });
}

const commitResult = spawnSync("git", ["rev-parse", "--short=12", "HEAD"], {
  cwd: root,
  encoding: "utf8",
});
const commit = commitResult.status === 0 ? commitResult.stdout.trim() : "";

// cpajs's own lookup, from where the host resolves it: the binary of the installed platform.
const appRequire = createRequire(join(app, "package.json"));
const server = (await import(
  pathToFileURL(appRequire.resolve("@cpajs/cpa-lite/server")).href
)) as {
  resolveBinary: () => { path: string };
};
const cpa = server.resolveBinary().path;
const launcher = join(dirname(cpa), "cpa-launcher");

// A Windows terminal runs in ConPTY through `node-pty`, which a compiled host carries and
// unpacks: there is no `node_modules` beside it to load the addon from. POSIX uses Bun's own PTY.
const daemonRequire = createRequire(
  join(root, "apps", "daemon", "package.json"),
);
const pty =
  process.platform === "win32"
    ? ptyFiles(
        dirname(daemonRequire.resolve("node-pty/package.json")),
        platform,
      )
    : [];

const embedded = await writeEmbedded({
  out: join(app, "out", "embed"),
  web,
  daemonManifest: join(daemons, "manifest.json"),
  cpa: existsSync(launcher) ? [cpa, launcher] : [cpa],
  pty,
});

const platformExternals = PLATFORM_OSES.flatMap((os) => [
  `@cpajs/${os}-*`,
  `@cpajs/lite-${os}-*`,
  `@searxng-js/${os}-*`,
]);
const upstream = process.env.ETA_HOST_UPSTREAM?.trim();
const define: Record<string, string> = {
  ETA_HOST_VERSION: JSON.stringify(version),
  ETA_HOST_COMMIT: JSON.stringify(commit),
  // Read now: a build that cannot upgrade would only find out in the field.
  ...(upstream
    ? { ETA_HOST_UPSTREAM: JSON.stringify(parseUpstream(upstream).api) }
    : {}),
};

const bundleDir = join(app, "out", "bundle");
rmSync(bundleDir, { recursive: true, force: true });
mkdirSync(bundleDir, { recursive: true });

try {
  const mainBundle = join(bundleDir, "main.js");
  await bundleForXmas({
    entrypoint: embedded.entry,
    outfile: mainBundle,
    define,
    external: platformExternals,
    minify: true,
    bunBin,
  });

  const assets: PackEntry[] = [
    {
      name: EMBEDDED_MANIFEST,
      data: readFileSync(embedded.manifestPath),
      mode: 0o644,
    },
  ];

  for (const worker of embedded.workers) {
    const workerOut = join(bundleDir, worker.archivePath);
    await bundleForXmas({
      entrypoint: worker.entry,
      outfile: workerOut,
      external: platformExternals,
      minify: true,
      bunBin,
    });
    assets.push({
      name: worker.archivePath,
      data: readFileSync(workerOut),
      mode: 0o644,
    });
  }

  // The Windows error-code shim, beside `main.js` where `windows-api.ts` opens it.
  if (process.platform === "win32")
    assets.push({
      name: WIN32_SHIM,
      data: readFileSync(win32ShimFile()),
      mode: 0o644,
    });

  for (const file of embedded.files) {
    const mode =
      process.platform !== "win32" && (statSync(file.path).mode & 0o111) !== 0
        ? 0o755
        : 0o644;
    assets.push({
      name: file.name,
      data: readFileSync(file.path),
      mode,
    });
  }

  const outfile = process.platform === "win32" ? "eta-host.exe" : "eta-host";
  await packXmasBinary({
    platform,
    mainJs: readFileSync(mainBundle),
    assets,
    outfile: join(out, outfile),
  });
} finally {
  rmSync(bundleDir, { recursive: true, force: true });
}

console.log(`built the host ${version} in ${out}`);
