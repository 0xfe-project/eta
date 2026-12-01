import { Buffer } from "node:buffer";

import { ARCHIVED, UNARCHIVED } from "./rules";

export interface Position {
  segment: number;
  upper: number;
}

const CURSOR_SHAPE = /^([01]):([1-9]\d*)$/;

export function startPosition(): Position {
  return { segment: UNARCHIVED, upper: Number.MAX_SAFE_INTEGER };
}

export function encodeCursor(position: Position): string {
  return Buffer.from(`${position.segment}:${position.upper}`).toString(
    "base64url",
  );
}

export function decodeCursor(cursor: string | undefined): Position {
  if (cursor === undefined) return startPosition();
  const match = CURSOR_SHAPE.exec(
    Buffer.from(cursor, "base64url").toString("utf8"),
  );
  if (match === null) throw new Error("invalid search cursor");
  const upper = Number(match[2]);
  if (!Number.isSafeInteger(upper)) throw new Error("invalid search cursor");
  return {
    segment: match[1] === String(ARCHIVED) ? ARCHIVED : UNARCHIVED,
    upper,
  };
}
