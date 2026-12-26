import { statSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface PathBase {
  cwd: string;
  home: string;
  windows: boolean;
}

function unquoted(text: string): string {
  const quote = text[0];
  return (quote === '"' || quote === "'") &&
    text.length > 1 &&
    text.endsWith(quote)
    ? text.slice(1, -1)
    : text;
}

export function expandPath(text: string, base: PathBase): string {
  if (text === "~") return base.home;
  if (text.startsWith("~/") || (base.windows && text.startsWith("~\\")))
    return join(base.home, text.slice(2));
  return resolve(base.cwd, text);
}

const NETWORK = /^[/\\]{2}/;

function fromUrl(text: string): string | undefined {
  if (!text.startsWith("file://")) return undefined;
  try {
    return fileURLToPath(text);
  } catch {
    return undefined;
  }
}

function exists(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

function unescaped(text: string): string {
  return text.replace(/\\(.)/g, "$1");
}

function mayBeEscaped(text: string, base: PathBase): boolean {
  return !base.windows && text.includes("\\");
}

export function typedPath(typed: string, base: PathBase): string {
  const bare = unquoted(typed.trim());
  const url = fromUrl(bare);
  if (url !== undefined) return url;
  const plain = expandPath(bare, base);
  if (!mayBeEscaped(bare, base) || exists(plain)) return plain;
  return expandPath(unescaped(bare), base);
}

export async function pastedFile(
  pasted: string,
  base: PathBase,
): Promise<string | undefined> {
  const text = pasted.trim();
  if (text === "" || text.includes("\n")) return undefined;
  const bare = unquoted(text);
  const looksLikePath =
    /^(?:~|\.{1,2})?[/\\]/.test(bare) ||
    bare.startsWith("file://") ||
    (base.windows && /^[a-z]:[/\\]/i.test(bare));
  if (!looksLikePath) return undefined;
  const url = fromUrl(bare);
  if (url === undefined && bare.startsWith("file://")) return undefined;
  if (NETWORK.test(url ?? bare)) return undefined;
  const paths = [url ?? expandPath(bare, base)];
  if (url === undefined && mayBeEscaped(bare, base))
    paths.push(expandPath(unescaped(bare), base));
  for (const path of paths) {
    try {
      return (await stat(path)).isFile() ? path : undefined;
    } catch {}
  }
  return undefined;
}
