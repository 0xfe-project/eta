/**
 * A file an agent hands to the host to show the user (`send_file`): which files it may name, and
 * the bytes it gets for them.
 *
 * The file leaves this machine for the conversation, and for a chat platform's servers, so the
 * path is checked on the real file: `..` and a link that leads out of the allowed directories
 * are refused because the check is made after links are followed. Only a regular, non-empty file
 * up to the size a conversation keeps is read.
 */
import { readFile, realpath, stat } from "node:fs/promises";
import { basename, extname, isAbsolute, relative, resolve } from "node:path";
import { MAX_ATTACHMENT_BYTES } from "@eta/client-contracts";

const TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".csv": "text/csv",
  ".json": "application/json",
  ".html": "text/html",
  ".zip": "application/zip",
};

/** Whether `path` is `root` or inside it. */
function within(root: string, path: string): boolean {
  const from = relative(root, path);
  return from === "" || (!from.startsWith("..") && !isAbsolute(from));
}

/**
 * The file `path` names, if it is inside one of `roots` once every link is followed. A relative
 * path is read from `base` (the agent's working directory); with none, only an absolute path will
 * do. Throws a sentence for the agent when it cannot be sent.
 */
export async function readOutgoing(input: {
  path: string;
  base: string | undefined;
  roots: readonly string[];
}): Promise<{ name: string; contentType: string; bytes: Uint8Array }> {
  const given = input.path.trim();
  if (given === "") throw new Error("path is empty");
  if (!isAbsolute(given) && input.base === undefined)
    throw new Error(`Give an absolute path: ${given} is relative`);
  const candidate = resolve(input.base ?? "", given);
  let real: string;
  try {
    real = await realpath(candidate);
  } catch {
    throw new Error(`No such file: ${given}`);
  }
  const roots: string[] = [];
  for (const root of input.roots) {
    try {
      roots.push(await realpath(root));
    } catch {
      // A directory that is not there holds no file.
    }
  }
  if (!roots.some((root) => within(root, real)))
    throw new Error(
      `${given} is outside what send_file may send: only files in the project directory or this conversation's attachments`,
    );
  const info = await stat(real);
  if (!info.isFile()) throw new Error(`${given} is not a regular file`);
  if (info.size === 0) throw new Error(`${given} is empty`);
  if (info.size > MAX_ATTACHMENT_BYTES)
    throw new Error(
      `${given} is ${Math.ceil(info.size / (1024 * 1024))} MB, over the ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB send_file takes`,
    );
  const name = basename(candidate);
  return {
    name,
    contentType:
      TYPES[extname(name).toLowerCase()] ?? "application/octet-stream",
    bytes: await readFile(real),
  };
}
