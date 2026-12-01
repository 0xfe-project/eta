import { SNIPPET_BEFORE, SNIPPET_LENGTH } from "./rules";

export interface Snippet {
  text: string;
  before: boolean;
  after: boolean;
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

export function snippetAt(text: string, start: number): Snippet {
  const origin = codePointStart(text, start);
  const from = stepBack(text, origin, SNIPPET_BEFORE);
  const to = stepForward(text, from, SNIPPET_LENGTH);
  return {
    text: text.slice(from, to).replace(/\s+/g, " "),
    before: from > 0,
    after: to < text.length,
  };
}
