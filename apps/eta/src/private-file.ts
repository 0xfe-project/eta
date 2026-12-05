/**
 * A file only this account can read, made so from the start: `writeFileSync`'s `mode` is not in
 * Xmas.JS's types, and `openSync` takes one. As with `writeFileSync`, a file that is there already
 * keeps its own mode.
 */
import { closeSync, openSync, writeSync } from "node:fs";

export function writePrivateFileSync(path: string, text: string): void {
  const fd = openSync(path, "w", 0o600);
  try {
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
}
