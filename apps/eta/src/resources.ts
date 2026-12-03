/**
 * The host's own files: in the checkout, or inside the XMASPKG self-extracting executable.
 *
 * Run from source, a file the host reads (the migrations) is where the checkout keeps it.
 * A compiled host (`apps/eta/scripts/build-host.ts` + `apps/eta/scripts/embed.ts`) carries its
 * assets and `embedded-manifest.json` right beside `main.js` inside the Xmas.JS `XMASPKG` archive,
 * unpacked to `~/.xmas/apps/<hash>/`.
 *
 * Files that have to run as binaries or native addons (`cpa/`, `pty/`) are unpacked on first use
 * by `unpack` to `<dataDir>/unpacked`.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import process from "node:process";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createZstdDecompress } from "node:zlib";

const RUNTIME_BINS = new Set(["bun", "node", "xmas"]);

export const EMBEDDED_MANIFEST = "embedded-manifest.json";

/** Whether `execPath` is a compiled executable rather than a source runtime (`bun`, `node`, `xmas`). */
export function isCompiledBinary(execPath: string = process.execPath): boolean {
  const name = basename(execPath.replaceAll("\\", "/")).toLowerCase();
  const bin = name.endsWith(".exe") ? name.slice(0, -4) : name;
  return !RUNTIME_BINS.has(bin);
}

/** A compiled binary is its own program; run from source the program is `bun`, `node`, or `xmas`. */
export const COMPILED = isCompiledBinary();

/**
 * CLI arguments excluding the executable (and script path, when present).
 *
 * In Xmas.JS `XMASPKG` mode `pack.rs` runs `main.js` without inserting `"main.js"` at `argv[1]`,
 * so user CLI flags start at `argv[1]` instead of `argv[2]`.
 */
export function cliArgs(
  argv: readonly string[] = process.argv,
  entryPath?: string,
  compiled: boolean = COMPILED,
): string[] {
  if (!compiled) return argv.slice(2);
  const first = argv[1];
  if (first === undefined) return [];
  if (
    first.startsWith("/$bunfs/") ||
    /^[A-Za-z]:[\\/]~BUN[\\/]/.test(first) ||
    (entryPath !== undefined &&
      (first === entryPath || resolve(first) === resolve(entryPath)))
  ) {
    return argv.slice(2);
  }
  return argv.slice(1);
}

/** What the manifest of a compiled host hands over. */
export interface Embedded {
  /** Each file's original name, and the path it has on disk. */
  files: Readonly<Record<string, string>>;
  /** For each directory that gets unpacked, a hash of what is in it. */
  digests: Readonly<Record<string, string>>;
  /**
   * The worker modules compiled in as entries of their own, by name, as URLs a `Worker` takes
   * (`embed.ts`'s `WORKERS`). Absent in a table that carries none.
   */
  workers?: Readonly<Record<string, string>>;
  /** For each file embedded compressed (`.zst`), what it unpacks to. */
  unpacked?: Readonly<Record<string, { size: number; sha256: string }>>;
}

/** Load `embedded-manifest.json` from an extracted XMASPKG app directory if present. */
export function loadEmbeddedManifest(dir: string): Embedded | undefined {
  const manifestPath = join(dir, EMBEDDED_MANIFEST);
  if (!existsSync(manifestPath)) return undefined;
  const raw = JSON.parse(
    readFileSync(manifestPath, "utf8"),
  ) as Partial<Embedded>;
  const files = Object.fromEntries(
    Object.entries(raw.files ?? {}).map(([name, rel]) => [
      name,
      resolve(dir, rel),
    ]),
  );
  const workers =
    raw.workers === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(raw.workers).map(([name, rel]) => [
            name,
            pathToFileURL(resolve(dir, rel)).href,
          ]),
        );
  return {
    files,
    digests: raw.digests ?? {},
    ...(workers === undefined ? {} : { workers }),
    ...(raw.unpacked === undefined ? {} : { unpacked: raw.unpacked }),
  };
}

/** Where a checkout keeps the files every host reads, by the first segment of their names. */
const CHECKOUT: Readonly<Record<string, URL>> = {
  migrations: new URL("migrations/", import.meta.url),
};

/** Set from `embedded-manifest.json` when compiled, or by tests; a test puts it back with `undefined`. */
let embedded: Embedded | undefined = COMPILED
  ? loadEmbeddedManifest(import.meta.dirname)
  : undefined;

export function embedResources(table: Embedded | undefined): void {
  embedded = table;
}

/** A path `readFileSync` and `statSync` can read `name` from. */
export function resource(name: string): string {
  if (embedded === undefined) return checkoutPath(name);
  const path = embedded.files[name];
  if (path === undefined) throw new Error(`no resource named ${name}`);
  return path;
}

/**
 * The URL of the worker module `name` inside the executable; undefined when run from source,
 * where the library finds its own beside it (and with a table that carries no workers).
 */
export const workerUrl = (name: string): string | undefined =>
  embedded?.workers?.[name];

/** The names of the files in `dir`, sorted. */
export function resourceNames(dir: string): string[] {
  const files =
    embedded === undefined
      ? readdirSync(checkoutPath(dir))
      : Object.keys(embeddedFiles(dir) ?? {});
  return files.map((file) => `${dir}/${file}`).sort();
}

/**
 * The files the executable carries under `dir`, by their paths inside it, with where each one is.
 * Undefined when run from source, where the page and the daemons are not resources: `--web-dir`
 * names the page and the daemons are the checkout's builds.
 */
export function embeddedFiles(
  dir: string,
): Readonly<Record<string, string>> | undefined {
  if (embedded === undefined) return undefined;
  const prefix = `${dir}/`;
  return Object.fromEntries(
    Object.entries(embedded.files)
      .filter(([name]) => name.startsWith(prefix))
      .map(([name, path]) => [name.slice(prefix.length), path]),
  );
}

function checkoutPath(name: string): string {
  const [top = name, ...rest] = name.split("/");
  const base = CHECKOUT[top];
  if (base === undefined) throw new Error(`no resource named ${name}`);
  return join(fileURLToPath(base), ...rest);
}

/** The unpacking in progress in this process, so two callers share one write. */
const unpacking = new Map<string, Promise<string>>();

/**
 * An embedded file as a real one, written the first time it is needed, and the path to it.
 * `<dir>/<file>` lands in `<dataDir>/unpacked/<dir>-<digest>/`, without the `.zst` of a compressed
 * one, and `<dir>/<sub>/<file>` in `<sub>` under that. The directory is named after the content, so another build of the host has one of its
 * own, and it is the one left: the others under `<dir>-` go. Deleted, it is simply written again.
 *
 * Hosts may start together on one data directory: each writes a file of its own and renames it
 * into place, so the name only ever holds a whole file. `expected` is what a compressed file comes
 * to, and what any file must be for this to go on; the table says it for the files the build
 * compressed, so one already unpacked is told by its size and left alone.
 */
export function unpack(
  dataDir: string,
  name: string,
  expected?: { size: number; sha256: string },
): Promise<string> {
  const key = `${dataDir}\0${name}`;
  let running = unpacking.get(key);
  if (running === undefined) {
    running = write(
      dataDir,
      name,
      expected ?? embedded?.unpacked?.[name],
    ).finally(() => unpacking.delete(key));
    unpacking.set(key, running);
  }
  return running;
}

async function write(
  dataDir: string,
  name: string,
  expected: { size: number; sha256: string } | undefined,
): Promise<string> {
  const [group, ...path] = name.split("/");
  const digest = embedded?.digests[group ?? ""];
  const file = path.at(-1);
  if (
    group === undefined ||
    file === undefined ||
    path.some(
      (segment) => segment === "" || segment === "." || segment === "..",
    )
  )
    throw new Error(`cannot unpack ${name}`);
  if (digest === undefined) throw new Error(`no digest for ${group}`);
  const sourcePath = resource(name);
  const compressed = file.endsWith(".zst");
  const root = join(dataDir, "unpacked");
  const dir = join(root, `${group}-${digest}`);
  // A file deeper down keeps its place under the group: a package unpacks as it was laid out.
  const parent = join(dir, ...path.slice(0, -1));
  const target = join(parent, compressed ? file.slice(0, -4) : file);
  const size = expected?.size ?? statSync(sourcePath).size;

  if (sizeOf(target) !== size) {
    mkdirSync(parent, { recursive: true });
    // Whatever the umask made of them.
    chmodSync(root, 0o755);
    chmodSync(dir, 0o755);
    const part = join(
      parent,
      `.${basename(target)}.${process.pid}.${randomBytes(4).toString("hex")}.part`,
    );
    const hash = createHash("sha256");
    try {
      await pipeline([
        Readable.from([readFileSync(sourcePath)], { objectMode: false }),
        ...(compressed ? [createZstdDecompress()] : []),
        new Transform({
          transform: (chunk: Uint8Array, _encoding, done) => {
            hash.update(chunk);
            done(null, chunk);
          },
        }),
        createWriteStream(part),
      ]);
      const sha256 = hash.digest("hex");
      if (expected !== undefined && sha256 !== expected.sha256)
        throw new Error(
          `${name} unpacked to ${sha256}, not ${expected.sha256}`,
        );
      chmodSync(part, 0o755);
      try {
        renameSync(part, target);
      } catch (error) {
        // On Windows a concurrent caller putting `target` in place makes MoveFileEx fail with EPERM.
        if (sizeOf(target) === size) rmSync(part, { force: true });
        else throw error;
      }
    } catch (error) {
      rmSync(part, { force: true });
      throw error;
    }
  }

  for (const entry of readdirSync(root)) {
    if (entry.startsWith(`${group}-`) && join(root, entry) !== dir)
      rmSync(join(root, entry), { recursive: true, force: true });
  }
  return target;
}

function sizeOf(path: string): number | undefined {
  try {
    return statSync(path).size;
  } catch {
    return undefined;
  }
}
