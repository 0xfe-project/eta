import {
  stripTerminalSequences,
  truncateToWidth as truncate,
  visibleWidth,
} from "@earendil-works/pi-tui";

/** Cuts text to at most `columns` terminal columns, ending a cut text with `…`. Wide characters count as two. */
export function truncateToWidth(text: string, columns: number): string {
  if (visibleWidth(text) <= columns) return text;
  return stripTerminalSequences(truncate(text, columns, "…"));
}

export function oneLine(text: string): string {
  return text.replace(/ *[\r\n\t\v\f][ \r\n\t\v\f]*/g, " ");
}

const SPACES = / /g;
const NO_BREAK_SPACE = " ";

/**
 * A name to put into a sentence that may wrap: its spaces become no-break spaces, which look the
 * same, so a wrapping line breaks before or after the whole name instead of inside it. A name
 * wider than the whole line still breaks where the line ends.
 */
export function keepTogether(name: string): string {
  return name.replace(SPACES, NO_BREAK_SPACE);
}
