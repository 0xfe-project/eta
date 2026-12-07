import { SQLiteError } from "xmas:sqlite";
import { messageOf } from "./protocol";

function codeOf(error: unknown): string | undefined {
  return error instanceof SQLiteError ? (error.code ?? "") : undefined;
}

export function isCorrupt(error: unknown): boolean {
  const code = codeOf(error);
  return (
    code !== undefined &&
    (code === "SQLITE_NOTADB" || code.startsWith("SQLITE_CORRUPT"))
  );
}

export function isLocked(error: unknown): boolean {
  return codeOf(error)?.startsWith("SQLITE_BUSY") === true;
}

export function isMissing(error: unknown): boolean {
  return codeOf(error)?.startsWith("SQLITE_CANTOPEN") === true;
}

export function isPossiblyDamaged(error: unknown): boolean {
  return (
    error instanceof SQLiteError &&
    !isCorrupt(error) &&
    !isLocked(error) &&
    !isMissing(error)
  );
}

export class SuspectDamageError extends Error {
  constructor(cause: unknown) {
    super(messageOf(cause), { cause });
  }
}
