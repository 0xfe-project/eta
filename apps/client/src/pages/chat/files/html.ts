/**
 * HTML inside a file preview. TextView reads it (`html: true`) into its own
 * blocks; this pass drops what must not be read: scripts, event handlers, and
 * active URLs. Fenced and inline code is left as written.
 */

const SLOT = "";

const ALLOWED = new Set([
  "a",
  "b",
  "blockquote",
  "br",
  "caption",
  "center",
  "code",
  "dd",
  "del",
  "details",
  "div",
  "dl",
  "dt",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "i",
  "img",
  "ins",
  "kbd",
  "li",
  "mark",
  "ol",
  "p",
  "pre",
  "s",
  "small",
  "span",
  "strong",
  "sub",
  "summary",
  "sup",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "u",
  "ul",
  "wbr",
]);

/** Raw-text and active elements: the element and everything until it closes. */
const DROP = new Set([
  "applet",
  "audio",
  "base",
  "button",
  "canvas",
  "embed",
  "form",
  "frame",
  "frameset",
  "head",
  "iframe",
  "input",
  "link",
  "math",
  "meta",
  "noembed",
  "noframes",
  "noscript",
  "object",
  "script",
  "style",
  "svg",
  "template",
  "textarea",
  "title",
  "video",
]);

const VOID = new Set(["br", "hr", "img", "wbr"]);

const ALIGN = new Set([
  "p",
  "div",
  "td",
  "th",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

const NAMED: Record<string, string> = {
  amp: "&",
  apos: "'",
  colon: ":",
  gt: ">",
  lt: "<",
  nbsp: " ",
  newline: "\n",
  quot: '"',
  tab: "\t",
};

// NUL, DEL, and format characters that can sit inside a scheme.
// eslint-disable-next-line no-control-regex -- the class is those characters
const HIDDEN = /[\u0000-\u001F\u007F\u200B-\u200F\u2028-\u202F\u2060\uFEFF]/g;

interface Attr {
  name: string;
  value: string;
}

type Decision =
  | { kind: "emit"; html: string }
  | { kind: "unwrap" }
  | { kind: "text"; text: string };

interface OpenTag {
  name: string;
  emitted: boolean;
}

/** Markdown for the preview's rendered branch. The source view keeps the file. */
export function sanitizePreviewMarkdown(source: string): string {
  const shielded = shieldCode(source);
  return restore(sanitizeFragment(shielded.text), shielded.slots);
}

/**
 * An image TextView may load. Project-relative paths (`public/Eta-Banner.png`)
 * are not: the preview has no bytes for them and shows a placeholder instead.
 */
export function remoteImageSrc(src: string): string | undefined {
  const url = classifyImage(src);
  if (!url) return;
  const scheme = schemeOf(url);
  if (scheme === "http" || scheme === "https" || scheme === "data") return url;
}

function shieldCode(source: string): { text: string; slots: string[] } {
  if (source.includes(SLOT)) return { text: source, slots: [] };
  const slots: string[] = [];
  let text = "";
  let i = 0;
  while (i < source.length) {
    const fence = readFence(source, i);
    const inline = fence ? undefined : readInline(source, i);
    const block = fence ?? inline;
    if (block) {
      text += `${SLOT}${slots.length}${SLOT}`;
      slots.push(block);
      i += block.length;
      continue;
    }
    text += source[i];
    i += 1;
  }
  return { text, slots };
}

function readFence(source: string, i: number): string | undefined {
  if (i > 0 && source[i - 1] !== "\n") return;
  let cursor = i;
  let indent = 0;
  while (indent < 3 && source[cursor] === " ") {
    cursor += 1;
    indent += 1;
  }
  const char = source[cursor];
  if (char !== "`" && char !== "~") return;
  let marker = 0;
  while (source[cursor] === char) {
    cursor += 1;
    marker += 1;
  }
  if (marker < 3) return;
  const opened = source.indexOf("\n", cursor);
  if (opened === -1) return;
  let pos = opened + 1;
  while (pos < source.length) {
    let end = pos;
    let spaces = 0;
    while (spaces < 3 && source[end] === " ") {
      end += 1;
      spaces += 1;
    }
    let count = 0;
    while (source[end] === char) {
      end += 1;
      count += 1;
    }
    if (count >= marker) {
      while (source[end] === " " || source[end] === "\t") end += 1;
      if (end === source.length || source[end] === "\n")
        return source.slice(i, end);
    }
    const next = source.indexOf("\n", pos);
    if (next === -1) return;
    pos = next + 1;
  }
}

function readInline(source: string, i: number): string | undefined {
  if (source[i] !== "`") return;
  const open = /^`+/.exec(source.slice(i));
  if (!open) return;
  const ticks = open[0];
  let j = i + ticks.length;
  while (j < source.length) {
    const next = source.indexOf(ticks, j);
    if (next === -1) return;
    if (source[next + ticks.length] !== "`")
      return source.slice(i, next + ticks.length);
    j = next + ticks.length;
  }
}

function restore(text: string, slots: string[]): string {
  if (!slots.length) return text;
  return text.replace(
    new RegExp(`${SLOT}(\\d+)${SLOT}`, "g"),
    (_, index: string) => slots[Number(index)] ?? "",
  );
}

function sanitizeFragment(input: string): string {
  const open: OpenTag[] = [];
  let out = "";
  let i = 0;
  while (i < input.length) {
    const lt = input.indexOf("<", i);
    if (lt === -1) {
      out += input.slice(i);
      break;
    }
    out += input.slice(i, lt);
    if (input.startsWith("<!--", lt)) {
      const end = input.indexOf("-->", lt + 4);
      i = end === -1 ? input.length : end + 3;
      continue;
    }
    if (input.startsWith("<!", lt) || input.startsWith("<?", lt)) {
      const skipped = readTag(input, lt);
      i = skipped ? skipped.end : input.length;
      continue;
    }
    const tag = readTag(input, lt);
    if (!tag) {
      out += "<";
      i = lt + 1;
      continue;
    }
    const parsed = tagName(tag.raw);
    if (!parsed) {
      out += "<";
      i = lt + 1;
      continue;
    }
    if (parsed.closing) {
      out += closeTag(open, parsed.name);
      i = tag.end;
      continue;
    }
    if (DROP.has(parsed.name)) {
      i = selfClosing(tag.raw) ? tag.end : skipRaw(input, tag.end, parsed.name);
      continue;
    }
    if (!ALLOWED.has(parsed.name)) {
      i = tag.end;
      continue;
    }
    const decision = rebuild(parsed.name, tag.raw);
    const empty = selfClosing(tag.raw);
    if (decision.kind === "emit") {
      out += decision.html;
      if (!VOID.has(parsed.name)) {
        if (empty) out += `</${parsed.name}>`;
        else open.push({ name: parsed.name, emitted: true });
      }
    } else if (decision.kind === "text") {
      out += escapeText(decision.text);
    } else if (!VOID.has(parsed.name) && !empty) {
      open.push({ name: parsed.name, emitted: false });
    }
    i = tag.end;
  }
  return out;
}

function closeTag(open: OpenTag[], name: string): string {
  for (let index = open.length - 1; index >= 0; index -= 1) {
    if (open[index]?.name !== name) continue;
    const emitted = open[index]?.emitted === true;
    open.splice(index);
    return emitted ? `</${name}>` : "";
  }
  return "";
}

function skipRaw(input: string, from: number, name: string): number {
  const found = new RegExp(`</${name}\\s*>`, "i").exec(input.slice(from));
  if (!found) return input.length;
  return from + found.index + found[0].length;
}

function readTag(
  input: string,
  start: number,
): { raw: string; end: number } | undefined {
  let quote: '"' | "'" | undefined;
  for (let i = start + 1; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ">") return { raw: input.slice(start, i + 1), end: i + 1 };
  }
}

function tagName(raw: string): { name: string; closing: boolean } | undefined {
  const match = /^<\/?\s*([a-z][\w:-]*)/i.exec(raw);
  if (!match) return;
  return { name: match[1]!.toLowerCase(), closing: raw.startsWith("</") };
}

function selfClosing(raw: string): boolean {
  return /\/\s*>$/.test(raw);
}

function rebuild(name: string, raw: string): Decision {
  if (name === "a") return rebuildAnchor(raw);
  if (name === "img") return rebuildImage(raw);
  return rebuildSimple(name, raw);
}

function rebuildAnchor(raw: string): Decision {
  const attrs = parseAttributes(attributeSource(raw));
  const href = attr(attrs, "href");
  const url = href == null ? undefined : classifyLink(href);
  if (!url) return { kind: "unwrap" };
  const parts = [`href="${escapeAttr(url.href)}"`];
  if (url.external) {
    parts.push('target="_blank"', 'rel="noopener noreferrer"');
  }
  const title = plain(attr(attrs, "title"));
  if (title) parts.push(`title="${escapeAttr(title)}"`);
  return { kind: "emit", html: `<a ${parts.join(" ")}>` };
}

function rebuildImage(raw: string): Decision {
  const attrs = parseAttributes(attributeSource(raw));
  const alt = plain(attr(attrs, "alt")) ?? "";
  const src = classifyImage(attr(attrs, "src") ?? "");
  if (!src) return { kind: "text", text: alt };
  const parts = [`src="${escapeAttr(src)}"`];
  if (alt) parts.push(`alt="${escapeAttr(alt)}"`);
  const title = plain(attr(attrs, "title"));
  if (title) parts.push(`title="${escapeAttr(title)}"`);
  const width = sizeAttr(attr(attrs, "width"));
  const height = sizeAttr(attr(attrs, "height"));
  if (width) parts.push(`width="${width}"`);
  if (height) parts.push(`height="${height}"`);
  return { kind: "emit", html: `<img ${parts.join(" ")} />` };
}

function rebuildSimple(name: string, raw: string): Decision {
  const attrs = parseAttributes(attributeSource(raw));
  const parts: string[] = [];
  const align = plain(attr(attrs, "align"));
  if (align && ALIGN.has(name) && /^(?:left|center|right)$/i.test(align))
    parts.push(`align="${align.toLowerCase()}"`);
  if (name === "td" || name === "th") {
    const colspan = intAttr(attr(attrs, "colspan"));
    const rowspan = intAttr(attr(attrs, "rowspan"));
    if (colspan) parts.push(`colspan="${colspan}"`);
    if (rowspan) parts.push(`rowspan="${rowspan}"`);
  }
  if (name === "ol") {
    const start = intAttr(attr(attrs, "start"));
    if (start) parts.push(`start="${start}"`);
  }
  if (name === "details" && attrs.some((item) => item.name === "open"))
    parts.push("open");
  const body = parts.length ? ` ${parts.join(" ")}` : "";
  if (VOID.has(name)) return { kind: "emit", html: `<${name}${body} />` };
  return { kind: "emit", html: `<${name}${body}>` };
}

function attributeSource(raw: string): string {
  return raw.replace(/^<\/?\s*[a-z][\w:-]*/i, "").replace(/\/?\s*>$/, "");
}

function parseAttributes(raw: string): Attr[] {
  const attrs: Attr[] = [];
  const re = /([^\s=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of raw.matchAll(re)) {
    const name = match[1]!.replace(HIDDEN, "").toLowerCase();
    if (!name || name.startsWith("on")) continue;
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    if (value.length > 32_000) continue;
    attrs.push({ name, value });
  }
  return attrs;
}

function attr(attrs: Attr[], name: string): string | undefined {
  return attrs.find((item) => item.name === name)?.value;
}

function classifyLink(
  raw: string,
): { href: string; external: boolean } | undefined {
  const url = cleanUrl(raw);
  if (!url || url.startsWith("//")) return;
  const scheme = schemeOf(url);
  if (!scheme) return { href: url, external: false };
  const direct = /^([a-z][a-z0-9+.-]*):/i.exec(url);
  if (!direct || direct[1]!.toLowerCase() !== scheme) return;
  if (scheme === "http" || scheme === "https")
    return { href: url, external: true };
  if (scheme === "mailto") return { href: url, external: false };
}

function classifyImage(raw: string): string | undefined {
  const url = cleanUrl(raw);
  if (!url || url.startsWith("//") || url.includes("\\")) return;
  const scheme = schemeOf(url);
  if (!scheme) return url;
  const direct = /^([a-z][a-z0-9+.-]*):/i.exec(url);
  if (!direct || direct[1]!.toLowerCase() !== scheme) return;
  if (scheme === "http" || scheme === "https") return url;
  const data = url.replace(/\s+/g, "");
  if (
    scheme === "data" &&
    /^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(data)
  )
    return data;
}

function schemeOf(url: string): string | undefined {
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(url.replace(/\s+/g, ""));
  return match?.[1]?.toLowerCase();
}

function cleanUrl(raw: string): string {
  return decodeOnce(raw).replace(HIDDEN, "").trim();
}

function plain(value: string | undefined): string | undefined {
  if (value == null) return;
  const text = decodeOnce(value).replace(HIDDEN, "").trim();
  return text || undefined;
}

function decodeOnce(raw: string): string {
  return raw.replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+);)/g,
    (
      entity,
      hex: string | undefined,
      dec: string | undefined,
      name?: string,
    ) => {
      if (name) return NAMED[name.toLowerCase()] ?? entity;
      const code = Number.parseInt((hex ?? dec)!, hex ? 16 : 10);
      if (
        !Number.isInteger(code) ||
        code < 0 ||
        code > 0x10ffff ||
        (code >= 0xd800 && code <= 0xdfff)
      )
        return "";
      return String.fromCodePoint(code);
    },
  );
}

function sizeAttr(value: string | undefined): string | undefined {
  const text = plain(value);
  if (text && /^(?:\d{1,4}|\d{1,3}%)$/.test(text)) return text;
}

function intAttr(value: string | undefined): string | undefined {
  const text = plain(value);
  if (text && /^[1-9]\d{0,3}$/.test(text)) return text;
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
