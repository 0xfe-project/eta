/**
 * Generate the entries and manifest a compiled host is built from: `apps/eta/scripts/build-host.ts`
 * calls `writeEmbedded`, bundles `main.ts` and the worker entrypoints, and packs them alongside the
 * listed assets and `embedded-manifest.json` into an Xmas.JS `XMASPKG` binary.
 *
 * What is embedded is named here, directory by directory, so nothing else on this computer can
 * end up in the executable; within them, dotfiles (a stray `.env`) stay out.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import process from "node:process";
import { constants, zstdCompressSync } from "node:zlib";
import { EMBEDDED_MANIFEST, type Embedded } from "../src/resources";

/** The directories whose files are unpacked; `resources.ts` names their directories by digest. */
const UNPACKED = ["cpa", "pty"];

/**
 * What a Windows host carries of `node-pty` (`apps/eta/src/projects/windows-pty.ts`): its code,
 * and this platform's prebuilt addons with the ConPTY they load. Not the debug symbols (`.pdb`,
 * 30 MB), the other platforms' builds, the sources, or the copy under `third_party`.
 */
export function ptyFiles(dir: string, platform: string): EmbeddedFile[] {
  const prebuilds = `prebuilds/${platform}/`;
  return filesIn(dir, "pty").filter(({ name }) => {
    const path = name.slice("pty/".length);
    if (path === "package.json" || path === "LICENSE") return true;
    if (path.startsWith("lib/"))
      return path.endsWith(".js") && !path.endsWith(".test.js");
    return path.startsWith(prebuilds) && !path.endsWith(".pdb");
  });
}

/**
 * CLIProxyAPI is 78 MB of Go and comes to 20.3 MB at 19 (22.8 at 9, 20.0 at 22). It takes 40
 * seconds, so a file is compressed once and kept by its hash; unpacking it takes a fifth of one.
 */
const ZSTD_LEVEL = 19;

/** One embedded file: its name in the table, and the file to read at build time. */
export interface EmbeddedFile {
  name: string;
  path: string;
  /** What a compressed file (`.zst`) unpacks to. */
  unpacked?: { size: number; sha256: string };
}

interface EmbeddedWorker {
  readonly name: string;
  readonly entry: string;
  readonly archivePath: string;
}

export interface EmbeddedBundle {
  readonly entry: string;
  readonly workers: readonly EmbeddedWorker[];
  readonly files: readonly EmbeddedFile[];
  readonly manifestPath: string;
  readonly manifest: Embedded;
}

const isDotfile = (segment: string): boolean => segment.startsWith(".");

const byName = (a: EmbeddedFile, b: EmbeddedFile): number =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

/** Every file in `dir`, named `<prefix>/<path inside it>`, dotfiles left out. */
export function filesIn(dir: string, prefix: string): EmbeddedFile[] {
  const paths: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (isDotfile(entry.name)) continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) paths.push(full);
    }
  };
  walk(dir);
  return paths.map((path) => ({
    name: `${prefix}/${relative(dir, path).split(sep).join("/")}`,
    path,
  }));
}

/** The hash of a directory's files, names and bytes: the name of its unpacked directory. */
export function digestOf(files: readonly EmbeddedFile[]): string {
  const hash = createHash("sha256");
  for (const { name, path } of [...files].sort(byName)) {
    hash.update(`${name}\0`);
    hash.update(readFileSync(path));
  }
  return hash.digest("hex").slice(0, 16);
}

/**
 * The workers a compiled host carries: each name's module in the manifest, and the module of a
 * dependency it runs. A worker module listens for its messages when it is loaded, so importing it
 * is all an entry of its own has to do.
 */
const WORKERS: Readonly<
  Record<
    string,
    { entryFile: string; archivePath: string; resolve: () => string }
  >
> = {
  extract: {
    entryFile: "extract-worker.ts",
    archivePath: "workers/extract-worker.js",
    // Beside the package's entry: its exports name the entry only.
    resolve: () =>
      join(
        dirname(createRequire(import.meta.url).resolve("@searxng-js/sex-page")),
        "extract-worker.js",
      ),
  },
  search: {
    entryFile: "search-worker.ts",
    archivePath: "workers/search-worker.js",
    resolve: () =>
      resolve(import.meta.dirname, "..", "src", "search", "worker.ts"),
  },
};

/**
 * A file compressed for the executable, named `<prefix>/<its name>.zst`, with what it has to unpack
 * to. `cache` keeps the compressed file from one build to the next, by the hash of the original.
 */
export async function compressed(
  path: string,
  prefix: string,
  cache: string,
): Promise<EmbeddedFile> {
  const bytes = readFileSync(path);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const packed = join(cache, `${sha256}-${ZSTD_LEVEL}.zst`);
  if (!existsSync(packed)) {
    mkdirSync(cache, { recursive: true });
    const part = `${packed}.${process.pid}.part`;
    const zstdLevelKey = (constants as Record<string, number>)
      .ZSTD_c_compressionLevel;
    writeFileSync(
      part,
      zstdCompressSync(
        bytes,
        zstdLevelKey === undefined
          ? undefined
          : { params: { [zstdLevelKey]: ZSTD_LEVEL } },
      ),
    );
    renameSync(part, packed);
  }
  return {
    name: `${prefix}/${path.split(sep).at(-1) ?? path}.zst`,
    path: packed,
    unpacked: { size: bytes.length, sha256 },
  };
}

/**
 * The page's files without their `.gz` copies. The build writes each compressible file three
 * times, as it is, `.gz` and `.br`; the host serves the `.br` to whoever takes it and makes the
 * gzip itself for whoever only takes that (`apps/eta/src/http.ts`).
 */
function pageFiles(dir: string): EmbeddedFile[] {
  const files = filesIn(dir, "web");
  const names = new Set(files.map(({ name }) => name));
  return files.filter(
    ({ name }) => !(name.endsWith(".gz") && names.has(name.slice(0, -3))),
  );
}

/** Build the `embedded-manifest.json` structure for an XMASPKG host payload. */
export function embeddedManifest(
  files: readonly EmbeddedFile[],
  digests: Readonly<Record<string, string>>,
  workers: Readonly<Record<string, string>> = {},
): Embedded {
  const sorted = [...files].sort(byName);
  const unpackedEntries = sorted.flatMap(({ name, unpacked }) =>
    unpacked === undefined ? [] : ([[name, unpacked]] as const),
  );
  return {
    files: Object.fromEntries(sorted.map(({ name }) => [name, name])),
    digests: { ...digests },
    ...(Object.keys(workers).length === 0 ? {} : { workers: { ...workers } }),
    ...(unpackedEntries.length === 0
      ? {}
      : { unpacked: Object.fromEntries(unpackedEntries) }),
  };
}

/** Write the entrypoint, workers, and manifest to `out` for bundling and XMASPKG packing. */
export async function writeEmbedded(options: {
  out: string;
  /** The directory of the built frontend. */
  web: string;
  /**
   * The manifest of the daemon builds made with this host. The builds are not embedded: a machine
   * downloads its own (`apps/eta/src/machines/builds.ts`).
   */
  daemonManifest: string;
  /** CLIProxyAPI for this platform, and `cpa-launcher` where there is one; embedded compressed. */
  cpa: readonly string[];
  /** `node-pty`'s files, on Windows, where a terminal needs them (`ptyFiles`). */
  pty?: readonly EmbeddedFile[];
  /** Where compressed files are kept between builds; beside `out` by default. */
  cache?: string;
}): Promise<EmbeddedBundle> {
  const { out } = options;
  const eta = resolve(import.meta.dirname, "..");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  const cpa = await Promise.all(
    options.cpa.map((path) =>
      compressed(path, "cpa", options.cache ?? join(out, "..", "zst")),
    ),
  );
  const files = [
    ...filesIn(join(eta, "src", "migrations"), "migrations"),
    ...pageFiles(options.web),
    ...cpa,
    ...(options.pty ?? []),
    { name: "daemon/manifest.json", path: options.daemonManifest },
  ];
  const digests = Object.fromEntries(
    UNPACKED.map((dir) => [
      dir,
      digestOf(files.filter(({ name }) => name.startsWith(`${dir}/`))),
    ]),
  );

  const workers: EmbeddedWorker[] = Object.entries(WORKERS).map(
    ([name, worker]) => {
      const module = worker.resolve();
      const workerEntry = join(out, worker.entryFile);
      writeFileSync(
        workerEntry,
        `// Generated by apps/eta/scripts/embed.ts: the ${name} worker, an entry of its own.\nimport ${JSON.stringify(module)};\n`,
      );
      return { name, entry: workerEntry, archivePath: worker.archivePath };
    },
  );

  const workerMap = Object.fromEntries(
    workers.map(({ name, archivePath }) => [name, archivePath]),
  );
  const manifest = embeddedManifest(files, digests, workerMap);
  const manifestPath = join(out, EMBEDDED_MANIFEST);
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  const entry = join(out, "main.ts");
  const shell = resolve(eta, "..", "daemon", "src", "windows-shell.ts");
  const resources = join(eta, "src", "resources.ts");
  const hostMain = join(eta, "src", "main.ts");
  writeFileSync(
    entry,
    [
      "// Generated by apps/eta/scripts/embed.ts: routes Windows service runs before loading the host.",
      'import process from "node:process";',
      'import { fileURLToPath } from "node:url";',
      `import { cliArgs } from ${JSON.stringify(resources)};`,
      "const args = cliArgs(process.argv, fileURLToPath(import.meta.url));",
      'if (args[0] === "service-run") {',
      `  const { runServiceShell } = await import(${JSON.stringify(shell)});`,
      "  runServiceShell(args.slice(1));",
      "} else {",
      `  await import(${JSON.stringify(hostMain)});`,
      "}",
      "",
    ].join("\n"),
  );
  return { entry, workers, files, manifestPath, manifest };
}
