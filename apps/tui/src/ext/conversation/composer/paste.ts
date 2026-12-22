import type { PasteRange } from "../contract";

const MARKER = /\[paste #(\d+)(?: (?:\+\d+ lines|\d+ chars))?\]/g;

export function outgoing(
  text: string,
  pastes: ReadonlyMap<number, string>,
): { text: string; pastes: PasteRange[] } {
  let expanded = "";
  let copied = 0;
  const ranges: PasteRange[] = [];
  for (const match of text.matchAll(MARKER)) {
    const content = pastes.get(Number(match[1]));
    if (content === undefined) continue;
    expanded += text.slice(copied, match.index);
    ranges.push([expanded.length, expanded.length + content.length]);
    expanded += content;
    copied = match.index + match[0].length;
  }
  expanded += text.slice(copied);
  const trimmed = expanded.trim();
  const lead = expanded.length - expanded.trimStart().length;
  return {
    text: trimmed,
    pastes: ranges.flatMap(([start, end]): PasteRange[] => {
      const from = Math.max(0, start - lead);
      const to = Math.min(trimmed.length, end - lead);
      return from < to ? [[from, to]] : [];
    }),
  };
}
