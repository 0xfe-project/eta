import {
  HAN_RANGES,
  HAN_RUN,
  HEX_DIGITS,
  PLAIN_RUN,
  TOKEN_BYTES_LIMIT,
} from "./rules";

const LOWER_Q = 0x71;
const SPACE = 0x20;
const NEWLINE = 0x0a;
const LOWER_A = 0x61;
const LOWER_Z = 0x7a;
const DIGIT_0 = 0x30;
const DIGIT_9 = 0x39;

const [[EXTENSION_FROM, EXTENSION_TO], [UNIFIED_FROM, UNIFIED_TO]] = HAN_RANGES;
const isHan = (unit: number) =>
  (unit >= UNIFIED_FROM && unit <= UNIFIED_TO) ||
  (unit >= EXTENSION_FROM && unit <= EXTENSION_TO);
const isPlain = (unit: number) =>
  (unit >= LOWER_A && unit <= LOWER_Z && unit !== LOWER_Q) ||
  (unit >= DIGIT_0 && unit <= DIGIT_9);

function encodeUnit(unit: number): string {
  if (isHan(unit)) return String.fromCharCode(unit);
  if (unit === LOWER_Q) return "qq";
  if (isPlain(unit)) return String.fromCharCode(unit);
  if (unit === SPACE) return "qs";
  if (unit === NEWLINE) return "qn";
  return `qx${unit.toString(16).padStart(4, "0")}`;
}

function encodeRange(folded: string, from: number, to: number): string {
  let out = "";
  for (let unit = from; unit < to; unit += 1)
    out += encodeUnit(folded.charCodeAt(unit));
  return out;
}

export class IndexTokens {
  #bytes = new Uint8Array(1 << 12);
  #length = 0;
  readonly #decoder = new TextDecoder();

  tokensOf(folded: string): string {
    const need = folded.length * TOKEN_BYTES_LIMIT;
    if (this.#bytes.length < need) this.#bytes = new Uint8Array(need);
    this.#length = 0;
    let start = 0;
    while (start < folded.length) {
      const han = isHan(folded.charCodeAt(start));
      let end = start + 1;
      while (end < folded.length && isHan(folded.charCodeAt(end)) === han)
        end += 1;
      const size = han ? HAN_RUN : PLAIN_RUN;
      for (let at = start; at < end; at += 1)
        this.#token(folded, at, Math.min(at + size, end));
      start = end;
    }
    return this.#decoder.decode(this.#bytes.subarray(0, this.#length));
  }

  #token(folded: string, from: number, to: number): void {
    if (this.#length > 0) this.#byte(SPACE);
    for (let unit = from; unit < to; unit += 1)
      this.#unit(folded.charCodeAt(unit));
  }

  #unit(unit: number): void {
    if (isHan(unit)) {
      this.#byte(0xe0 | (unit >> 12));
      this.#byte(0x80 | ((unit >> 6) & 0x3f));
      this.#byte(0x80 | (unit & 0x3f));
    } else if (unit === LOWER_Q) {
      this.#byte(LOWER_Q);
      this.#byte(LOWER_Q);
    } else if (isPlain(unit)) {
      this.#byte(unit);
    } else if (unit === SPACE) {
      this.#byte(LOWER_Q);
      this.#byte("s".charCodeAt(0));
    } else if (unit === NEWLINE) {
      this.#byte(LOWER_Q);
      this.#byte("n".charCodeAt(0));
    } else {
      this.#byte(LOWER_Q);
      this.#byte("x".charCodeAt(0));
      this.#byte(HEX_DIGITS.charCodeAt(unit >> 12));
      this.#byte(HEX_DIGITS.charCodeAt((unit >> 8) & 15));
      this.#byte(HEX_DIGITS.charCodeAt((unit >> 4) & 15));
      this.#byte(HEX_DIGITS.charCodeAt(unit & 15));
    }
  }

  #byte(value: number): void {
    this.#bytes[this.#length] = value;
    this.#length += 1;
  }
}

export function queryTerms(folded: string): string {
  const terms = new Set<string>();
  let start = 0;
  while (start < folded.length) {
    const han = isHan(folded.charCodeAt(start));
    let end = start + 1;
    while (end < folded.length && isHan(folded.charCodeAt(end)) === han)
      end += 1;
    const size = han ? HAN_RUN : PLAIN_RUN;
    if (end - start >= size) {
      for (let at = start; at + size <= end; at += 1)
        terms.add(`"${encodeRange(folded, at, at + size)}"`);
    } else {
      terms.add(`"${encodeRange(folded, start, end)}"*`);
    }
    start = end;
  }
  return [...terms].join(" AND ");
}
