const CONTAINER = /^[ \t]*(?:>[ \t]*)*/;
const FENCE = /^(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)?(`{3,}(?!`)|~{3,}(?!~))(.*)$/;
const MARKER_ONLY =
  /^(?:#{1,6}|\+|!|-{1,2}|\*{1,2}|\d{1,9}[.)]?|`{1,2}|~{1,2}|(?:[-+*]|\d{1,9}[.)])[ \t]+\[[ x]?\]?)?[ \t]*$/i;
const BLOCK_START = /^(?:[-+*][ \t]|\d{1,9}[.)][ \t]|#{1,6}[ \t]|\||```|~~~)/;
const ONE_LINE_BLOCK = /^(?:#{1,6}[ \t]|\||```|~~~)/;
const DELIMITER =
  /^\|?(?:[ \t]*:?-+:?[ \t]*\|)*[ \t]*:?-+:?[ \t]*(?:\|[ \t]*)?$/;
const DELIMITER_SO_FAR = /^\|[ \t:|-]*$/;
const INLINE_MARK = /`+|\*+|(?<![a-z0-9])!?\[|\]/gi;
const LINK_TARGET = /\((?:[^()\n]|\([^()\n]*\))*\)/y;
const OPENS_NOTHING_BEFORE = /^[\s.,:;!?/)\]}]/;
const DEEPEST_CLOSED = 2;

interface Line {
  start: number;
  prefix: string;
  body: string;
}

function linesIn(text: string): Line[] {
  let start = 0;
  return text.split("\n").map((raw) => {
    const prefix = CONTAINER.exec(raw)![0];
    const line = { start, prefix, body: raw.slice(prefix.length) };
    start += raw.length + 1;
    return line;
  });
}

function openFence(lines: readonly Line[]): Line | undefined {
  let open: { mark: string; line: Line } | undefined;
  for (const line of lines) {
    if (open === undefined) {
      const [, mark, info = ""] = FENCE.exec(line.body) ?? [];
      if (mark !== undefined && !(mark.startsWith("`") && info.includes("`")))
        open = { mark, line };
    } else {
      const run = line.body.trimEnd();
      if (run.startsWith(open.mark) && run === run[0]!.repeat(run.length))
        open = undefined;
    }
  }
  return open?.line;
}

function cellsOf(row: string): string[] {
  const cells = row.trim().split(/(?<!\\)\|/);
  if (cells[0] === "") cells.shift();
  if (cells.length > 0 && cells.at(-1) === "") cells.pop();
  return cells;
}

const closedByPipe = (row: string) => /(?<!\\)\|$/.test(row.trimEnd());

function delimiterFor(header: Line, typed: string): string {
  const given = cellsOf(typed);
  const cells = cellsOf(header.body).map((_, column) => {
    const cell = given[column] ?? "";
    return DELIMITER.test(cell) ? cell : "---";
  });
  return `${header.prefix}|${cells.join("|")}|`;
}

function tableSoFar(text: string, lines: readonly Line[]): string | undefined {
  const ended = text.endsWith("\n");
  const written = ended ? lines.slice(0, -1) : lines;
  let first = written.length;
  while (first > 0 && written[first - 1]!.body.startsWith("|")) first--;
  const [header, delimiter, ...rows] = written.slice(first);
  if (header === undefined) return undefined;
  for (let above = first - 1; above >= 0; above--) {
    const { body } = written[above]!;
    if (body === "") break;
    if (body.includes("|") && DELIMITER.test(body)) return undefined;
  }
  const last = written.at(-1)!;
  const before = text.slice(0, last.start);
  if (delimiter === undefined) {
    if (!ended || !closedByPipe(header.body)) return before;
    return text + delimiterFor(header, "");
  }
  if (rows.length === 0) {
    if (ended || !DELIMITER_SO_FAR.test(delimiter.body)) return text;
    return before + delimiterFor(header, delimiter.body);
  }
  if (ended || !DELIMITER.test(delimiter.body)) return text;
  const whole =
    !closedByPipe(header.body) ||
    (closedByPipe(last.body) &&
      cellsOf(last.body).length >= cellsOf(header.body).length);
  return whole ? text : before;
}

function lastBlockStart(lines: readonly Line[]): number {
  let at = lines.length - 1;
  while (at > 0 && lines[at]!.body === "") at--;
  while (at > 0) {
    const line = lines[at]!;
    const above = lines[at - 1]!;
    if (BLOCK_START.test(line.body) || ONE_LINE_BLOCK.test(above.body)) break;
    if (above.body === "") break;
    if (line.prefix.includes(">") !== above.prefix.includes(">")) break;
    at--;
  }
  return lines[at]!.start;
}

function closedInline(text: string): string {
  let end = text.trimEnd().length;
  let code: { mark: string; at: number } | undefined;
  let link: { mark: string; at: number } | undefined;
  const stars: { mark: string; at: number }[] = [];
  const dropped: { mark: string; at: number }[] = [];
  const marks = new RegExp(INLINE_MARK);
  for (let found = marks.exec(text); found; found = marks.exec(text)) {
    const [mark] = found;
    const at = found.index;
    const last = at + mark.length >= end;
    if (code !== undefined) {
      if (mark === code.mark) code = undefined;
      else if (mark.startsWith("`") && last) end = at;
    } else if (mark.startsWith("`")) code = { mark, at };
    else if (mark.startsWith("*")) {
      const open = stars.at(-1);
      const before = text[at - 1] ?? " ";
      if (open && mark.length >= open.mark.length && !/\s/.test(before))
        stars.pop();
      else if (last) end = at;
      else if (
        !/[a-z0-9]/i.test(before) &&
        !OPENS_NOTHING_BEFORE.test(text.slice(at + mark.length))
      )
        stars.push({ mark, at });
    } else if (mark.endsWith("[")) link = { mark, at };
    else if (link !== undefined) {
      LINK_TARGET.lastIndex = at + 1;
      if (last) dropped.push(link, { mark, at });
      else if (LINK_TARGET.test(text)) marks.lastIndex = LINK_TARGET.lastIndex;
      else if (text[at + 1] === "(") {
        dropped.push(link);
        end = at;
        link = undefined;
        break;
      }
      link = undefined;
    }
  }
  if (link !== undefined) dropped.push(link);
  let closer = "";
  if (code !== undefined) {
    if (code.at + code.mark.length >= end) end = code.at;
    else closer = code.mark;
  }
  for (const star of [...stars].reverse()) {
    if (star.at + star.mark.length >= end) end = star.at;
    else if (stars.length <= DEEPEST_CLOSED) closer += star.mark;
  }
  let kept = "";
  let from = 0;
  for (const { mark, at } of dropped) {
    kept += text.slice(from, Math.min(at, end));
    from = at + mark.length;
  }
  kept += text.slice(from, Math.max(from, end));
  if (closer !== "") return kept.trimEnd() + closer;
  return end < text.trimEnd().length || dropped.length > 0 ? kept : text;
}

export function partialMarkdown(text: string): string {
  const lines = linesIn(text);
  const last = lines.at(-1)!;
  const fence = openFence(lines);
  if (fence !== undefined)
    return fence === last ? text.slice(0, last.start) : text;
  if (text !== "" && !text.endsWith("\n") && MARKER_ONLY.test(last.body))
    return partialMarkdown(text.slice(0, last.start));
  const table = tableSoFar(text, lines);
  if (table !== undefined) return table;
  let written = lines.length - 1;
  while (written > 0 && lines[written]!.body === "") written--;
  if (text.endsWith("\n\n") || FENCE.test(lines[written]!.body)) return text;
  const from = lastBlockStart(lines);
  return text.slice(0, from) + closedInline(text.slice(from));
}
