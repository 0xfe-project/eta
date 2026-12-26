/**
 * The host's own files: in the checkout, or inside the executable.
 *
 * Run from source, a file the host reads (the migrations) is where the checkout
 * keeps it. A `bun build --compile` host has no checkout: `apps/eta/scripts/build-host.ts`
 * compiles it from a generated entry (`apps/eta/scripts/embed.ts`) that imports every file with
 * `{ type: "file" }` and hands the table over with `embedResources` before the host starts. A
 * name here is the file's name in that table, `migrations/0001-agents.sql`; what the bundler made
 * of it (`/$bunfs/root/0001-agents-n93k08rt.sql`) is its business.
 *
 * Embedded files can be read, not run, and not opened with `node:fs` streams: `Bun.file` and
 * `readFileSync` work, `createReadStream` does not. What has to run is unpacked on first use, by
 * `unpack`, to a directory named after its content under `<dataDir>/unpacked`.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  createWriteStream,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import process from "node:process";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { createZstdDecompress } from "node:zlib";

/** A compiled binary is its own program; run from source the program is bun. */
export const COMPILED = !basename(process.execPath).startsWith("bun");

/** What the generated module of a compiled host hands over. */
export interface Embedded {
  /** Each file's original name, and the path it has in the executable. */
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

/** Where a checkout keeps the files every host reads, by the first segment of their names. */
const CHECKOUT: Readonly<Record<string, URL>> = {
  migrations: new URL("migrations/", import.meta.url),
  "builtin-plugins": new URL("../builtin-plugins/", import.meta.url),
  "workspace-skills": new URL("../workspace-skills/", import.meta.url),
};

/** Set once, before anything reads a resource; a test puts it back with `undefined`. */
let embedded: Embedded | undefined;

export function embedResources(table: Embedded | undefined): void {
  embedded = table;
}

/** A path `Bun.file` and `readFileSync` can read `name` from. */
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
  const source = Bun.file(resource(name));
  const compressed = file.endsWith(".zst");
  const root = join(dataDir, "unpacked");
  const dir = join(root, `${group}-${digest}`);
  // A file deeper down keeps its place under the group: a package unpacks as it was laid out.
  const parent = join(dir, ...path.slice(0, -1));
  const target = join(parent, compressed ? file.slice(0, -4) : file);
  const size = expected?.size ?? source.size;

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
        Readable.fromWeb(source.stream() as never),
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

/**
 * Where built-in plugins live: directly in the source checkout when running from source, or
 * unpacked under `<dataDir>/unpacked/builtin-plugins-<digest>` inside a compiled host.
 */
export async function builtinPluginsDir(dataDir: string): Promise<string> {
  return await unpackedDir(dataDir, "builtin-plugins");
}

/**
 * Where bundled per-adapter workspace skills live: directly in the source checkout when running
 * from source, or unpacked under `<dataDir>/unpacked/workspace-skills-<digest>` inside a compiled
 * host.
 */
export async function workspaceSkillsDir(
  dataDir: string,
): Promise<string | undefined> {
  const files = embeddedFiles("workspace-skills");
  if (files !== undefined && Object.keys(files).length === 0) return undefined;
  return await unpackedDir(dataDir, "workspace-skills");
}

/** Synchronous workspace-skills root for prompt/skill hooks once unpacked (or straight from checkout). */
export function workspaceSkillsDirSync(
  unpackedRoot?: string,
): string | undefined {
  return (
    unpackedRoot ??
    (embedded === undefined ? resource("workspace-skills") : undefined)
  );
}

async function unpackedDir(dataDir: string, group: string): Promise<string> {
  const files = embeddedFiles(group);
  if (files === undefined) return resource(group);
  const names = Object.keys(files);
  if (names.length === 0) throw new Error(`no embedded ${group}`);
  const paths = await Promise.all(
    names.map((file) => unpack(dataDir, `${group}/${file}`)),
  );
  let root = paths[0]!;
  const depth = names[0]!.split("/").length;
  for (let i = 0; i < depth; i += 1) root = dirname(root);
  return root;
}

function sizeOf(path: string): number | undefined {
  try {
    return statSync(path).size;
  } catch {
    return undefined;
  }
}
