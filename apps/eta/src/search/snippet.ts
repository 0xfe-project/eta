import { SNIPPET_BEFORE, SNIPPET_LENGTH } from "./rules";

export interface Snippet {
  text: string;
  before: boolean;
  after: boolean;
  match: [number, number];
}

function isHighSurrogate(unit: number): boolean {
  return unit >= 0xd800 && unit <= 0xdbff;
}

function isLowSurrogate(unit: number): boolean {
  return unit >= 0xdc00 && unit <= 0xdfff;
}

function codePointStart(text: string, at: number): number {
  return at > 0 &&
    isLowSurrogate(text.charCodeAt(at)) &&
    isHighSurrogate(text.charCodeAt(at - 1))
    ? at - 1
    : at;
}

function codePointEnd(text: string, at: number): number {
  return isHighSurrogate(text.charCodeAt(at)) &&
    isLowSurrogate(text.charCodeAt(at + 1))
    ? at + 2
    : at + 1;
}

function stepBack(text: string, at: number, count: number): number {
  let from = at;
  for (let step = 0; step < count && from > 0; step += 1)
    from = codePointStart(text, from - 1);
  return from;
}

function stepForward(text: string, at: number, count: number): number {
  let to = at;
  for (let step = 0; step < count && to < text.length; step += 1)
    to = codePointEnd(text, to);
  return to;
}

const collapse = (text: string) => text.replace(/\s+/g, " ");

/**
 * The part of `text` around the hit at [`start`, `end`): `before` code points ahead of it (at most
 * `SNIPPET_BEFORE`), `SNIPPET_LENGTH` in all, runs of white space as one space, and where the hit
 * is in it (cut at the snippet's end when the hit runs past it).
 */
export function snippetAt(
  text: string,
  start: number,
  end: number = codePointEnd(text, start),
  before: number = SNIPPET_BEFORE,
): Snippet {
  const origin = codePointStart(text, start);
  const from = stepBack(
    text,
    origin,
    Math.max(0, Math.min(SNIPPET_BEFORE, before)),
  );
  const to = stepForward(text, from, SNIPPET_LENGTH);
  const stop = Math.max(origin, Math.min(end, to));
  const lead = collapse(text.slice(from, origin));
  const hit = collapse(text.slice(origin, stop));
  return {
    text: lead + hit + collapse(text.slice(stop, to)),
    before: from > 0,
    after: to < text.length,
    match: [lead.length, lead.length + hit.length],
  };
}

/** Where the code point that holds UTF-16 unit `at` ends. */
export function endOfCodePoint(text: string, at: number): number {
  return codePointEnd(text, codePointStart(text, at));
}
