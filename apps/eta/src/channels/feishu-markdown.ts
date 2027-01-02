import type { Nodes, TableRow } from "mdast";
import { Buffer } from "node:buffer";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

function parseMarkdown(markdown: string) {
  return fromMarkdown(markdown, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
}

// https://open.feishu.cn/document/server-docs/im-v1/message-content-description/create_json
// Feishu interprets these tags even in text messages. Never turn model output into a notification.
export function feishuText(text: string): string {
  return text.replaceAll(/<(?=\/?at\b)/gi, "＜");
}

// Slice the GFM source rather than reformatting the agent's Markdown.
function raw(source: string, node: Nodes) {
  return source.slice(node.position!.start.offset, node.position!.end.offset);
}

function* spans(node: Nodes): Generator<Nodes> {
  if (
    node.type === "inlineCode" ||
    node.type === "link" ||
    node.type === "image"
  )
    yield node;
  else if ("children" in node)
    for (const child of node.children) yield* spans(child);
}

// GFM splits on unescaped pipes even inside code spans. For a malformed row,
// read its inline markup outside the table and protect just those pipes.
function escapeCellPipes(line: string) {
  for (const span of [...spans(parseMarkdown(line))].reverse()) {
    const { start, end } = span.position!;
    line =
      line.slice(0, start.offset) +
      raw(line, span).replaceAll(/(?<!\\)\|/g, "\\|") +
      line.slice(end.offset);
  }
  return line;
}

// Without blank lines GFM absorbs adjacent tables and closing prose as rows.
// Only reparse when Feishu needs those boundaries or a repaired cell.
function forDelivery(text: string) {
  const tree = parseMarkdown(text);
  const lines = text.split("\n");
  let changed = false;
  for (const table of tree.children) {
    if (table.type !== "table") continue;
    for (const row of table.children.slice(1)) {
      const i = row.position!.start.line - 1;
      const line = lines[i]!;
      if (
        i > table.position!.start.line + 1 &&
        /^[|: \t-]+$/.test(line) &&
        parseMarkdown(`${lines[i - 1]}\n${line}`).children[0]?.type === "table"
      ) {
        lines[i - 1] = `\n${lines[i - 1]}`;
        changed = true;
        continue;
      }
      const repaired =
        line.includes("`") ||
        (line.includes("](") &&
          row.children.length > table.children[0]!.children.length)
          ? escapeCellPipes(line)
          : line;
      if (!/(?<!\\)\|/.test(repaired)) {
        lines[i] = `\n${line}`;
        changed = true;
        break;
      }
      if (line !== repaired) {
        lines[i] = repaired;
        changed = true;
      }
    }
  }
  if (!changed) return { text, tree };
  text = lines.join("\n");
  return { text, tree: parseMarkdown(text) };
}

function markdown(text: string) {
  return { zh_cn: { content: [[{ tag: "md", text }]] } };
}

// The 30 KB limit applies to the request, including stringification of content.
// Leave room for the recipient, envelope and server-side style expansion.
const postBudget = 28_000;
function requestBytes(body: object) {
  return Buffer.byteLength(
    JSON.stringify({ msg_type: "post", content: JSON.stringify(body) }),
  );
}

export function feishuPost(text: string) {
  // Retain Feishu's existing plain text and bold-only post formats.
  const content: { tag: "text"; text: string; style?: string[] }[][] = [[]];
  function plain(value: string) {
    for (const [i, line] of value.split("\n").entries()) {
      if (i) content.push([]);
      if (line) content.at(-1)!.push({ tag: "text", text: line });
    }
  }
  let cursor = 0;
  for (const block of parseMarkdown(text).children) {
    if (block.type === "html") continue;
    if (block.type !== "paragraph") return markdown(text);
    for (const node of block.children) {
      if (node.type === "text" || node.type === "html") continue;
      const source = raw(text, node);
      if (node.type === "link" && node.url === source) continue;
      if (
        node.type !== "strong" ||
        !source.startsWith("**") ||
        source.includes("\n") ||
        node.children.some((c) => c.type !== "text" && c.type !== "html")
      )
        return markdown(text);
      plain(text.slice(cursor, node.position!.start.offset));
      content
        .at(-1)!
        .push({ tag: "text", text: source.slice(2, -2), style: ["bold"] });
      cursor = node.position!.end.offset!;
    }
  }
  if (!cursor) return;
  plain(text.slice(cursor));
  const bold = { zh_cn: { content } };
  return requestBytes(bold) <= postBudget ? bold : markdown(text);
}

function cells(text: string, row: TableRow) {
  return row.children.map(({ children }) =>
    children.map((child) => raw(text, child)).join(""),
  );
}

function fields(text: string, names: string[], row: TableRow) {
  const values = cells(text, row);
  return Array.from(
    { length: Math.max(names.length, values.length) },
    (_, i) => `${names[i] || String(i + 1)}： ${values[i] ?? ""}`,
  );
}

/** A rejected post is already one bounded piece. Keep each value next to its column name. */
export function feishuFallback(text: string) {
  let list = "";
  let cursor = 0;
  for (const table of parseMarkdown(text).children) {
    if (table.type !== "table" || table.children.length < 2) continue;
    const names = cells(text, table.children[0]!);
    list += text.slice(cursor, table.position!.start.offset);
    list += table.children
      .slice(1)
      .flatMap((row) => fields(text, names, row))
      .join("\n");
    cursor = table.position!.end.offset!;
  }
  list += text.slice(cursor);
  return Buffer.byteLength(JSON.stringify(JSON.stringify({ text: list }))) <=
    140_000
    ? list
    : text;
}

// String content is escaped twice, once for content and again for the HTTP body.
const emptyStringBytes = Buffer.byteLength(JSON.stringify(JSON.stringify("")));
function bytes(text: string) {
  return (
    Buffer.byteLength(JSON.stringify(JSON.stringify(text))) - emptyStringBytes
  );
}

const segmenter = new Intl.Segmenter();
function* graphemes(text: string) {
  for (const { segment } of segmenter.segment(text)) yield segment;
}

/** Move links and code spans intact whenever they fit on their own. */
function* fragments(line: string, fits: (s: string) => boolean) {
  let cursor = 0;
  for (const span of spans(parseMarkdown(line))) {
    const { start, end } = span.position!;
    yield* graphemes(line.slice(cursor, start.offset));
    const value = raw(line, span);
    if (fits(value)) yield value;
    else if (
      (span.type === "link" || span.type === "image") &&
      span.url &&
      fits(span.url) &&
      value.includes(span.url)
    ) {
      const i = value.lastIndexOf(span.url);
      yield* graphemes(value.slice(0, i));
      yield span.url;
      yield* graphemes(value.slice(i + span.url.length));
    } else yield* graphemes(value);
    cursor = end.offset!;
  }
  yield* graphemes(line.slice(cursor));
}

export function feishuPieces(
  source: string,
  lead: string,
  max: number,
): string[] {
  const { text, tree } = forDelivery(
    feishuText(source.trim().replaceAll(/\r\n?/g, "\n")),
  );
  const parts: string[] = [];
  const capacity = postBudget - requestBytes(markdown(lead));

  // One budget for ordinary messages, table pages and fenced code. Charge the
  // wrapper on every page, and the separator only between items on that page.
  function writer(open = "", close = "") {
    const limit = max - lead.length - open.length - close.length;
    const room = capacity - bytes(open + close);
    const fits = (s: string) => s.length <= limit && bytes(s) <= room;
    let pending: string | undefined;
    let used = 0;
    function flush() {
      if (pending !== undefined) parts.push(lead + open + pending + close);
      pending = undefined;
      used = 0;
    }
    function add(value: string, gap: string, prefix = "") {
      const size = bytes(value);
      if (
        pending !== undefined &&
        (pending.length + gap.length + value.length > limit ||
          used + bytes(gap) + size > room)
      )
        flush();
      const before = pending === undefined ? prefix : gap;
      pending = (pending ?? "") + before + value;
      used += bytes(before) + size;
    }
    function line(value: string) {
      if (fits(value)) return add(value, "\n");
      flush();
      const tokens = close ? graphemes(value) : fragments(value, fits);
      for (const token of tokens) add(token, "");
      flush();
    }
    return { add, fits, flush, line, canSplit: limit >= 2 && room >= 7 };
  }

  const message = writer();
  let previous = 0;
  let afterTable = false;
  for (const block of tree.children) {
    const table = block.type === "table";
    const gap =
      afterTable || table
        ? "\n\n"
        : text.slice(previous, block.position!.start.offset);
    previous = block.position!.end.offset!;
    afterTable = table;
    const prefix = table && lead ? "\n" : "";
    const full = raw(text, block);
    if (message.fits(prefix + full)) {
      message.add(full, gap, prefix);
      continue;
    }

    message.flush();
    if (table && block.children.length > 1) {
      const [header, ...rows] = block.children;
      const start = `${prefix}${full.split("\n", 2).join("\n")}\n`;
      if (message.fits(start)) {
        const page = writer(start);
        const names = cells(text, header!);
        for (const row of rows) {
          const value = raw(text, row);
          if (page.fits(value)) page.add(value, "\n");
          else {
            page.flush();
            for (const field of fields(text, names, row)) message.line(field);
            message.flush();
          }
        }
        page.flush();
        continue;
      }
    }
    if (block.type === "code") {
      // Reuse the language and fence width of the parsed code block.
      const first = full.split("\n", 1)[0]!;
      const marker = first.match(/^`+|^~+/)?.[0];
      if (marker) {
        const code = writer(`${first}\n`, `\n${marker}`);
        if (code.canSplit) {
          for (const line of block.value.split("\n")) code.line(line);
          code.flush();
          continue;
        }
      }
    }
    for (const line of full.split("\n")) message.line(line);
    message.flush();
  }
  message.flush();
  return parts;
}
