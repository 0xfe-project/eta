/** How much of a message is read for its preview, and how much of that is shown. */
const READ_CHARS = 2000;
const SHOWN_CHARS = 140;

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
/** The fences the app draws as a block of its own: what is in them is data, not words. */
const DRAWN_BLOCK = /^\s*(?:plot|diff|metrics|cards)\b/i;
const BLOCK_NAME = /\b(?:title|path)=(?:"([^"]*)"|'([^']*)')/;
const CONTAINER = /^ {0,3}:{3}/;
/** A ruler and the line under a table's head, both read without their spaces. */
const RULER = /^(?:\*{3,}|-{3,}|_{3,}|\|?(?::?-{3,}:?\|)+(?::?-{3,}:?)?)$/;
const LINE_MARKS = /^\s*(?:>\s?)*(?:#{1,6}\s+|[-*+]\s+(?:\[[ x]\]\s+)?)?/i;

/** Prose without its links, pictures and emphasis. Code spans are kept as they are. */
function words(line: string): string {
  return line
    .split(/(`+[^`]*`+)/)
    .map((part, index) =>
      index % 2 === 1
        ? part.replaceAll(/^`+ ?| ?`+$/g, "")
        : part
            .replaceAll(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
            .replaceAll(/(\*\*|~~)(?=\S)(.+?)(?<=\S)\1/g, "$2")
            .replaceAll(/\b__(?=\S)(.+?)(?<=\S)__\b/g, "$1")
            .replaceAll(/\*(?=\S)([^*]+)(?<=\S)\*/g, "$1")
            .replaceAll(/\b_(?=\S)([^_]+)(?<=\S)_\b/g, "$1"),
    )
    .join("");
}

/** A message as one line of a conversation list: its words, without the Markdown around them. */
export function previewText(markdown: string): string {
  const said: string[] = [];
  let fence: { mark: string; drawn: boolean } | undefined;
  for (const line of markdown.slice(0, READ_CHARS).split("\n")) {
    const mark = FENCE.exec(line);
    const info = mark === null ? "" : line.slice(mark[0].length);
    if (fence !== undefined) {
      if (mark?.[1]!.startsWith(fence.mark) && info.trim() === "")
        fence = undefined;
      else if (!fence.drawn) said.push(line);
      continue;
    }
    if (mark !== null) {
      const drawn = DRAWN_BLOCK.test(info);
      const name = drawn ? BLOCK_NAME.exec(info) : null;
      fence = { mark: mark[1]!, drawn };
      said.push(name?.[1] ?? name?.[2] ?? "");
      continue;
    }
    if (RULER.test(line.replaceAll(/\s/g, ""))) continue;
    if (CONTAINER.test(line)) {
      said.push(/\[([^\]]*)\]/.exec(line)?.[1] ?? "");
      continue;
    }
    const text = line.replace(LINE_MARKS, "");
    said.push(
      words(/^\s*\|.*\|\s*$/.test(text) ? text.replaceAll("|", " ") : text),
    );
  }
  return said.join(" ").replaceAll(/\s+/g, " ").trim().slice(0, SHOWN_CHARS);
}
