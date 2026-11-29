/**
 * Read one file on the machine.
 *
 * The path is the machine's, as `resolve` takes it. `..` is refused before it can be folded away:
 * a read must not climb out of the directory it was named in. Links are followed — a repository is
 * full of them — and then each step still has to sit inside the directory that step was named in.
 * A link to somewhere else is refused; the file it points at can still be read by its own path.
 *
 * At most 1 MiB comes back. Past that the reply is a prefix and `truncated`. The first 8 KiB decide
 * binary: a NUL, or bytes that are not UTF-8, and the reply is the metadata only.
 */
import type { PathFlavor } from "@eta/client-contracts";
import type { PlaceFs } from "./system";
import { pathModule } from "./rules";
import { PlaceError } from "./system";

/** What one call returns, however large the file or the `limit` asked for. */
export const MAX_READ_BYTES = 1024 * 1024;

/** How much of the start is looked at to tell text from binary. */
export const BINARY_PROBE_BYTES = 8 * 1024;

export interface ReadEnv {
  flavor: PathFlavor;
  /** A typed path as the machine means it, or a `PlaceError` when it cannot be one. */
  resolve: (raw: string) => string;
  /** Whether `path` is strictly inside `root`, by the machine's own rules. */
  inside: (root: string, path: string) => boolean;
  fs: PlaceFs;
}

/** A `..` segment. Checked on the typed text: `resolve` would otherwise fold it into another place. */
function climbs(raw: string, flavor: PathFlavor): boolean {
  const sep = flavor === "win32" ? /[\\/]/ : /\//;
  return raw.split(sep).includes("..");
}

/**
 * Drop a UTF-8 character cut in half at the end of a prefix. The bytes are not the whole file, so
 * a trailing partial sequence is the next character starting, not proof that the file is binary.
 */
function trimPartialUtf8(bytes: Uint8Array): Uint8Array {
  if (bytes.length === 0) return bytes;
  let i = bytes.length - 1;
  let cont = 0;
  while (i >= 0 && cont < 3 && (bytes[i]! & 0xc0) === 0x80) {
    i--;
    cont++;
  }
  if (i < 0) return bytes.subarray(0, 0);
  const lead = bytes[i]!;
  let need = 1;
  if (lead >= 0xc0 && lead < 0xe0) need = 2;
  else if (lead >= 0xe0 && lead < 0xf0) need = 3;
  else if (lead >= 0xf0 && lead < 0xf8) need = 4;
  else if (lead >= 0x80) return bytes;
  if (bytes.length - i < need) return bytes.subarray(0, i);
  return bytes;
}

function decodes(bytes: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** NUL anywhere in the sample, or bytes that are not UTF-8. A prefix may end mid-character. */
function isBinary(bytes: Uint8Array, wholeFile: boolean): boolean {
  if (bytes.includes(0)) return true;
  const sample = wholeFile ? bytes : trimPartialUtf8(bytes);
  if (sample.length === 0 && bytes.length > 0) return true;
  return !decodes(sample);
}

/** UTF-8 text, or undefined when these bytes are not text. A prefix may end mid-character. */
function decodeText(
  bytes: Uint8Array,
  wholeFile: boolean,
): { text: string; bytes: number } | undefined {
  const sample = wholeFile ? bytes : trimPartialUtf8(bytes);
  if (sample.length === 0 && bytes.length > 0) return { text: "", bytes: 0 };
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(sample);
    return { text, bytes: sample.length };
  } catch {
    return undefined;
  }
}

/**
 * Follow the path one step at a time and refuse the step whose real place is outside the real
 * place of the directory it was named in. The root is where the walk starts, so a link from
 * `/tmp` to `/private/tmp` stays (it is still inside `/`); a link from a project to `/etc` does not.
 */
async function assertContained(env: ReadEnv, lexical: string): Promise<void> {
  const p = pathModule(env.flavor);
  const { root } = p.parse(lexical);
  if (root === "") throw new PlaceError("invalid");
  let realParent = await env.fs.realpath(root);
  let at = root;
  const names = lexical
    .slice(root.length)
    .split(p.sep)
    .filter((part) => part !== "");
  for (const name of names) {
    at = p.join(at, name);
    const real = await env.fs.realpath(at);
    if (!env.inside(realParent, real))
      throw new PlaceError("invalid", "leaves");
    realParent = real;
  }
}

/** A file's text, or the fact of it when it is not text. Not a wire action. */
export interface ReadFile {
  path: string;
  size: number;
  /** NUL, or bytes that are not UTF-8, in the first 8 KiB: nothing of the contents is sent. */
  binary: boolean;
  /** UTF-8, empty when `binary`, and a prefix when `truncated`. */
  content: string;
  truncated: boolean;
}

export async function readPlaceFile(
  env: ReadEnv,
  raw: string,
  offset?: number,
  limit?: number,
): Promise<ReadFile> {
  const from = offset ?? 0;
  const asked = limit ?? MAX_READ_BYTES;
  if (!Number.isSafeInteger(from) || from < 0) throw new PlaceError("invalid");
  if (!Number.isSafeInteger(asked) || asked < 1)
    throw new PlaceError("invalid");
  const take = Math.min(asked, MAX_READ_BYTES);

  if (climbs(raw, env.flavor)) throw new PlaceError("invalid", "climbs");
  const path = env.resolve(raw);
  await assertContained(env, path);

  const found = await env.fs.stat(path);
  if (found === undefined) throw new PlaceError("not_found");
  if (found.directory) throw new PlaceError("invalid");

  const probe = await env.fs.read(path, 0, BINARY_PROBE_BYTES);
  const probedAll = probe.bytes.byteLength >= probe.size;
  if (isBinary(probe.bytes, probedAll)) {
    return {
      path,
      size: probe.size,
      binary: true,
      content: "",
      truncated: false,
    };
  }

  const start = Math.min(from, probe.size);
  const want = Math.min(take, probe.size - start);
  const bytes =
    start + want <= probe.bytes.byteLength
      ? probe.bytes.subarray(start, start + want)
      : (await env.fs.read(path, start, want)).bytes;
  const whole = start + bytes.byteLength >= probe.size;
  const text = decodeText(bytes, whole);
  if (text === undefined) {
    return {
      path,
      size: probe.size,
      binary: true,
      content: "",
      truncated: false,
    };
  }
  return {
    path,
    size: probe.size,
    binary: false,
    content: text.text,
    truncated: start + text.bytes < probe.size,
  };
}
