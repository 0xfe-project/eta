import { SNIPPET_BEFORE, SNIPPET_LENGTH } from "./rules";

export interface Snippet {
  text: string;
  before: boolean;
  after: boolean;
}

export function snippetAt(text: string, codePoint: number): Snippet {
  const chars = Array.from(text);
  const from = Math.max(0, codePoint - SNIPPET_BEFORE);
  const to = Math.min(chars.length, from + SNIPPET_LENGTH);
  return {
    text: chars.slice(from, to).join("").replace(/\s+/g, " "),
    before: from > 0,
    after: to < chars.length,
  };
}
