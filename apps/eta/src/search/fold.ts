const ASCII_LIMIT = 0x80;
const TABLE_LIMIT = 0x30000;
const WORD_BITS = 32;
const TABLE_WORDS = TABLE_LIMIT / WORD_BITS;
const BMP_LIMIT = 0xffff;
const NON_ASCII = /[\u0080-\uFFFF]/;

interface Resized {
  start: number;
  size: number;
  foldedStart: number;
  foldedSize: number;
}

interface Stability {
  known: Uint32Array;
  stable: Uint32Array;
}

let stability: Stability | undefined;

interface FoldedText {
  readonly text: string;
  originalOffsetOf: (unit: number) => number;
}

function pieceOf(char: string): string {
  if (char.length === 1 && char.charCodeAt(0) < ASCII_LIMIT)
    return char.toLowerCase();
  return char.normalize("NFKC").toLowerCase();
}

function stabilityTable(): Stability {
  stability ??= {
    known: new Uint32Array(TABLE_WORDS),
    stable: new Uint32Array(TABLE_WORDS),
  };
  return stability;
}

function isSelfFolded(codePoint: number): boolean {
  const char = String.fromCodePoint(codePoint);
  return pieceOf(char) === char;
}

function isStable(codePoint: number): boolean {
  if (codePoint >= TABLE_LIMIT) return isSelfFolded(codePoint);
  const table = stabilityTable();
  const word = codePoint >>> 5;
  const bit = 1 << (codePoint & 31);
  if ((table.known[word]! & bit) === 0) {
    table.known[word] = table.known[word]! | bit;
    if (isSelfFolded(codePoint)) table.stable[word] = table.stable[word]! | bit;
  }
  return (table.stable[word]! & bit) !== 0;
}

function scan(text: string, resized: Resized[] | undefined): string {
  let out = "";
  let from = 0;
  let at = 0;
  while (at < text.length) {
    const codePoint = text.codePointAt(at)!;
    const width = codePoint > BMP_LIMIT ? 2 : 1;
    if (!isStable(codePoint)) {
      const piece = pieceOf(text.slice(at, at + width));
      out += text.slice(from, at) + piece;
      if (resized !== undefined && piece.length !== width)
        resized.push({
          start: at,
          size: width,
          foldedStart: out.length - piece.length,
          foldedSize: piece.length,
        });
      from = at + width;
    }
    at += width;
  }
  return from === 0 ? text : out + text.slice(from);
}

function foldText(text: string, resized: Resized[] | undefined): string {
  return NON_ASCII.test(text) ? scan(text, resized) : text.toLowerCase();
}

export function fold(text: string): string {
  return foldText(text, undefined);
}

export function foldMapped(text: string): FoldedText {
  const resized: Resized[] = [];
  return {
    text: foldText(text, resized),
    originalOffsetOf: (unit) => offsetOfFolded(resized, unit),
  };
}

function offsetOfFolded(resized: readonly Resized[], unit: number): number {
  let low = 0;
  let high = resized.length - 1;
  let found: Resized | undefined;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const candidate = resized[middle]!;
    if (candidate.foldedStart <= unit) {
      found = candidate;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  if (found === undefined) return unit;
  const foldedEnd = found.foldedStart + found.foldedSize;
  if (unit < foldedEnd) return found.start;
  return unit - foldedEnd + found.start + found.size;
}
