import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

export interface SearchTexts {
  placeholder: string;
  noMatches: string;
}

const PI_PLACEHOLDER = "Find in transcript";
const PI_NO_MATCHES = "No matches";

const ESCAPE = String.fromCharCode(27);
const BELL = String.fromCharCode(7);
const SEQUENCE = `${ESCAPE}(?:\\[[0-9;]*m|_[^${BELL}]*${BELL})`;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function acrossSequences(text: string): RegExp {
  return new RegExp(
    [...text]
      .map((char) => `(?:${SEQUENCE})*${char === " " ? "\\s" : char}`)
      .join(""),
  );
}

function overwritten(found: string, translated: string): string {
  const width = visibleWidth(found.replace(new RegExp(SEQUENCE, "g"), ""));
  const fitted = truncateToWidth(translated, width, "");
  const queue = [...graphemes.segment(fitted)].map((each) => each.segment);
  const parts = found.split(new RegExp(`(${SEQUENCE})`, "g"));
  let written = "";
  for (const [index, part] of parts.entries()) {
    if (index % 2 === 1) written += part;
    else written += [...part].map(() => queue.shift() ?? "").join("");
  }
  const rest = queue.join("");
  return written + rest + " ".repeat(Math.max(0, width - visibleWidth(fitted)));
}

const REPLACED = [
  { from: acrossSequences(PI_PLACEHOLDER), key: "placeholder" },
  { from: acrossSequences(PI_NO_MATCHES), key: "noMatches" },
] as const;

export function translatedSearchLines(
  lines: readonly string[],
  texts: SearchTexts,
): string[] {
  return lines.map((line) =>
    REPLACED.reduce(
      (current, { from, key }) =>
        texts[key] === ""
          ? current
          : current.replace(from, (found) => overwritten(found, texts[key])),
      line,
    ),
  );
}
