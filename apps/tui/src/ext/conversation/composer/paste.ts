import type { PasteRange } from "../contract";

const MARKER = /\[paste #(\d+)(?: (?:\+\d+ lines|\d+ chars))?\]/g;
const LINES_SHOWN_AS_CHARS = 10;

export function folded(
  text: string,
  ranges: readonly PasteRange[],
  lastId: number,
): { text: string; pastes: Map<number, string> } {
  const pastes = new Map<number, string>();
  let written = "";
  let copied = 0;
  for (const [start, end] of ranges) {
    const content = text.slice(start, end);
    const id = lastId + pastes.size + 1;
    pastes.set(id, content);
    const lines = content.split("\n").length;
    const size =
      lines > LINES_SHOWN_AS_CHARS
        ? `+${lines} lines`
        : `${content.length} chars`;
    written += `${text.slice(copied, start)}[paste #${id} ${size}]`;
    copied = end;
  }
  return { text: written + text.slice(copied), pastes };
}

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

export function joined(
  parts: readonly { text: string; pastes: ReadonlyMap<number, string> }[],
): { text: string; pastes: Map<number, string> } {
  let text = "";
  const ranges: PasteRange[] = [];
  for (const part of parts) {
    const whole = outgoing(part.text, part.pastes);
    if (whole.text === "") continue;
    const at = text === "" ? 0 : text.length + 1;
    text = text === "" ? whole.text : `${text}\n${whole.text}`;
    ranges.push(
      ...whole.pastes.map(([from, to]): PasteRange => [from + at, to + at]),
    );
  }
  return folded(text, ranges, 0);
}
