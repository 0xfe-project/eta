import { Buffer } from "node:buffer";

// https://open.feishu.cn/document/server-docs/im-v1/message-content-description/create_json
// Feishu interprets these tags even in text messages. Never turn model output into a notification.
export function feishuText(text: string): string {
  return text.replaceAll(/<(?=\/?at\b)/gi, "＜");
}

const fence = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;
const rule = /^(?:\|\s*)?:?-+:?(?:\s*\|\s*:?-+:?)*\s*\|?$/;
function divider(line: string | undefined) {
  return line?.includes("|") && rule.test(line.trim());
}
const inline =
  /(`+)[^`\n]+\1|\[[^[\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)|https?:\/\/[^\s<>|，。！？]+/gi;

// A pipe in a code span still needs escaping in a GFM table. Keep the source
// (including spacing, optional outer pipes and alignment) for normal delivery.
function tableLine(line: string) {
  return line.replaceAll(inline, (token) =>
    token.replaceAll(/(?<!\\)\|/g, "\\|"),
  );
}

function cells(line: string) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
}

type Block =
  | { kind: "text"; lines: string[] }
  | { kind: "code"; open: string; close: string; lines: string[] }
  | { kind: "table"; header: string; rule: string; lines: string[] };

function* blocks(source: string): Generator<Block> {
  const lines = source.split("\n");
  let prose: string[] = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i++]!;
    const marker = fence.exec(line)?.[1];
    const next = lines[i];
    if (marker) {
      if (prose.length) yield { kind: "text", lines: prose };
      prose = [];
      const end = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`);
      const start = i;
      while (i < lines.length && !end.test(lines[i]!)) i++;
      yield {
        kind: "code",
        open: line,
        lines: lines.slice(start, i),
        close: lines[i++] ?? marker,
      };
    } else if (
      line.includes("|") &&
      divider(next) &&
      cells(tableLine(line)).length === cells(next!).length
    ) {
      if (prose.length) yield { kind: "text", lines: prose };
      prose = [];
      i++;
      const rows: string[] = [];
      while (
        i < lines.length &&
        lines[i]!.includes("|") &&
        !fence.test(lines[i]!) &&
        !divider(lines[i + 1])
      ) {
        const row = tableLine(lines[i]!);
        if (!/(?<!\\)\|/.test(row)) break;
        rows.push(row);
        i++;
      }
      yield {
        kind: "table",
        header: tableLine(line),
        rule: next!,
        lines: rows,
      };
    } else {
      prose.push(line);
    }
  }
  if (prose.length) yield { kind: "text", lines: prose };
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
  if (
    /^ {0,3}(?:#{1,6}\s|>|[-+*]\s|\d+[.)]\s|~{3,})|`|~~.+~~|\[[^[\]\n]+\]\(|(?:^|\s)(?:\*[^*\n]+\*|_{1,2}[^_\n]+_{1,2})(?!\w)/m.test(
      text,
    ) ||
    text.split("\n").some(divider)
  )
    return markdown(text);
  if (!/\*\*[^*\n]+\*\*/.test(text)) return;
  // Keep the existing bold-only messages. Many small style nodes can
  // exceed the request limit even when the source is short.
  const bold = {
    zh_cn: {
      content: text.split("\n").map((line) =>
        line
          .split(/(\*\*[^*]+\*\*)/)
          .filter(Boolean)
          .map((part) =>
            part.startsWith("**")
              ? { tag: "text", text: part.slice(2, -2), style: ["bold"] }
              : { tag: "text", text: part },
          ),
      ),
    },
  };
  return requestBytes(bold) <= postBudget ? bold : markdown(text);
}

function fields(header: string, row: string) {
  const names = cells(header);
  const values = cells(row);
  return Array.from(
    { length: Math.max(names.length, values.length) },
    (_, i) => `${names[i] || String(i + 1)}： ${values[i] ?? ""}`,
  );
}

/** A rejected post is already one bounded piece. Keep each value next to its column name. */
export function feishuFallback(text: string) {
  const lines: string[] = [];
  for (const block of blocks(text)) {
    if (block.kind === "table" && block.lines.length) {
      for (const row of block.lines)
        lines.push(fields(block.header, row).join("\n"));
    } else if (block.kind === "table") lines.push(block.header, block.rule);
    else if (block.kind === "code")
      lines.push(block.open, ...block.lines, block.close);
    else lines.push(...block.lines);
  }
  const list = lines.join("\n");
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

/** Move links and code spans intact whenever they fit on their own. */
function* fragments(line: string, fits: (s: string) => boolean) {
  const segmenter = new Intl.Segmenter();
  let at = 0;
  for (const match of line.matchAll(inline)) {
    for (const { segment } of segmenter.segment(line.slice(at, match.index)))
      yield segment;
    const token = match[0];
    if (fits(token)) yield token;
    else {
      // Even when a label alone is oversized, keep the link destination together.
      const url = token.startsWith("[")
        ? token.slice(token.indexOf("](") + 2, -1)
        : "";
      if (url && fits(url)) {
        for (const { segment } of segmenter.segment(
          token.slice(0, -url.length - 1),
        ))
          yield segment;
        yield url;
        yield ")";
      } else for (const { segment } of segmenter.segment(token)) yield segment;
    }
    at = match.index + match[0].length;
  }
  for (const { segment } of segmenter.segment(line.slice(at))) yield segment;
}

export function feishuPieces(
  source: string,
  lead: string,
  max: number,
): string[] {
  const text = feishuText(source.trim().replaceAll(/\r\n?/g, "\n"));
  if (!text) return [];
  const parts: string[] = [];
  const capacity = postBudget - requestBytes(markdown(lead));
  const fits = (s: string) =>
    lead.length + s.length <= max && bytes(s) <= capacity;
  let pending = "";
  let afterTable = false;
  function flush() {
    if (pending) parts.push(lead + pending);
    pending = "";
    afterTable = false;
  }

  function append(
    value: string,
    kind: "line" | "table" | "paragraph" = "line",
  ) {
    const gap = kind !== "line" || afterTable ? "\n\n" : "\n";
    if (pending && !fits(pending + gap + value)) flush();
    if (pending) pending += gap;
    else if (kind === "table" && lead) pending = "\n";
    pending += value;
    afterTable = kind === "table";
  }

  function splitLine(line: string, open = "", close = "") {
    if (fits(open + line + close)) {
      append(open + line + close);
      return;
    }
    flush();
    const room = capacity - bytes(open + close);
    const limit = max - lead.length - open.length - close.length;
    let chunk = "";
    let used = 0;
    for (const token of fragments(
      line,
      (s) => s.length <= limit && bytes(s) <= room,
    )) {
      const size = bytes(token);
      if (
        chunk &&
        (chunk.length + token.length > limit || used + size > room)
      ) {
        parts.push(lead + open + chunk + close);
        chunk = "";
        used = 0;
      }
      chunk += token;
      used += size;
    }
    pending = open + chunk + close;
  }

  for (const block of blocks(text)) {
    if (block.kind === "text") {
      const prose = block.lines.join("\n").replace(/^\n+|\n+$/g, "");
      if (!prose) continue;
      if (fits(prose)) append(prose);
      else
        for (const paragraph of prose.split("\n\n")) {
          if (fits(paragraph)) append(paragraph, "paragraph");
          else for (const line of paragraph.split("\n")) splitLine(line);
        }
      continue;
    }

    const table = block.kind === "table";
    const open = table ? `${block.header}\n${block.rule}` : block.open;
    const close = table ? "" : `\n${block.close}`;
    const prefix = table && lead ? "\n" : "";
    const full = [open, ...block.lines].join("\n") + close;
    if (fits(prefix + full)) {
      append(full, table ? "table" : "line");
      continue;
    }

    // Each page repeats the table header and rule, or both fence markers.
    flush();
    const start = `${prefix}${open}\n`;
    const limit = max - lead.length - start.length - close.length;
    const room = capacity - bytes(start + close);
    // A surrogate pair needs two code units. A JSON-escaped control can take seven bytes.
    if (!block.lines.length || limit < 2 || room < 7) {
      // Even the header or fence is oversized. Send its source in order.
      for (const line of full.split("\n")) splitLine(line);
      flush();
      continue;
    }
    let page: string[] = [];
    let length = 0;
    let used = 0;
    const finish = () => {
      if (page.length) parts.push(lead + start + page.join("\n") + close);
      page = [];
      length = 0;
      used = 0;
    };
    for (const line of block.lines) {
      const size = bytes(line);
      if (length + line.length > limit || used + size > room) finish();
      if (line.length <= limit && size <= room) {
        page.push(line);
        length += line.length + 1;
        used += size + bytes("\n");
      } else {
        if (table) {
          for (const field of fields(block.header, line)) splitLine(field);
        } else splitLine(line, start, close);
        flush();
      }
    }
    finish();
  }
  flush();
  return parts;
}
