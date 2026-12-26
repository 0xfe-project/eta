import { Buffer } from "node:buffer";
import { unlink, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";

const NAME_BYTES = 200;
const SUFFIX_LIMIT = 1000;
const UNUSABLE =
  /[<>:"|?*\p{Cc}\u202A-\u202E\u2066-\u2069\u2400-\u2421\uFFFD]/gu;
const RESERVED = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])[ .]*(?:\.|$)/i;

function fitted(stem: string, ending: string): string {
  const characters = [...stem];
  while (Buffer.byteLength(characters.join("") + ending) > NAME_BYTES)
    if (characters.pop() === undefined) break;
  return characters.join("") + ending;
}

export function safeFileName(raw: string): string {
  const last = raw.split(/[\\/]/).at(-1) ?? "";
  const cleaned = last
    .replace(UNUSABLE, "_")
    .trim()
    .replace(/^\.+/, "")
    .replace(/[ .]+$/, "")
    .trim();
  if (cleaned === "") return "file";
  const name = RESERVED.test(cleaned) ? `_${cleaned}` : cleaned;
  const ending = extname(name);
  const stem = name.slice(0, name.length - ending.length);
  return Buffer.byteLength(ending) < NAME_BYTES / 2
    ? fitted(stem, ending)
    : fitted(name, "");
}

const codeOf = (error: unknown) =>
  error instanceof Error && "code" in error ? error.code : undefined;

export async function writeNewFile(
  directory: string,
  name: string,
  bytes: Uint8Array,
): Promise<string> {
  const safe = safeFileName(name);
  const ending = extname(safe);
  const stem = safe.slice(0, safe.length - ending.length);
  for (let number = 1; number < SUFFIX_LIMIT; number++) {
    const path = join(
      directory,
      number === 1 ? safe : `${stem} (${number})${ending}`,
    );
    try {
      await writeFile(path, bytes, { flag: "wx" });
      return path;
    } catch (error) {
      if (codeOf(error) === "EEXIST") continue;
      await unlink(path).catch(() => {});
      throw error;
    }
  }
  throw new Error(`${safe} and its numbered names are all taken`);
}
