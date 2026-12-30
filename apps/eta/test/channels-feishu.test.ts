import { Buffer } from "node:buffer";
import { expect, it } from "vitest";
import { directAdapters } from "../src/channels/direct";
import { feishuFallback, feishuPost } from "../src/channels/feishu-markdown";

const adapter = directAdapters.find((item) => item.platform === "feishu")!;
const pieces = (text: string, lead = "", max = adapter.maxText) =>
  adapter.pieces!(text, lead, max);

const header = "| 项目 | 资料 |\n| :--- | ---: |";
const link = "[设计稿](https://example.com/a_(b)?q=中文)";
const lead = "Ada：\n";

it("keeps short text and a literal pipe plain, and detects Markdown without a bold title", () => {
  expect(pieces("  \n ")).toEqual([]);
  for (const text of ["你好！", "a | b", "snake_case", "plain <x>"]) {
    expect(pieces(text)).toEqual([text]);
    expect(feishuPost(text)).toBeUndefined();
  }
  for (const text of [
    link,
    "# Title",
    "~~done~~",
    "- [x] task",
    "> note",
    "*hi*",
    "_hi_",
    "`x|y`",
  ]) {
    expect(feishuPost(text)).toEqual({
      zh_cn: { content: [[{ tag: "md", text }]] },
    });
  }
});

it("preserves CJK, links, escaped pipes and code spans and separates adjacent tables", () => {
  const row = "| A\\|B | `x|y` |";
  const table = `${header}\n${row}`;
  const escaped = table.replace("x|y", "x\\|y");
  expect(pieces([table, table, "完"].join("\n"), lead)).toEqual([
    `${lead}\n${escaped}\n\n${escaped}\n\n完`,
  ]);
  const noOuter = `项目 | 文档\n--- | ---\n搜索 | ${link}`;
  expect(pieces(`日报\r\n${noOuter}\n\n结束`)).toEqual([
    `日报\n\n${noOuter}\n\n结束`,
  ]);
  expect(pieces(`${table}\n见 \`a|b\``)).toEqual([`${escaped}\n\n见 \`a|b\``]);
  expect(feishuFallback(escaped)).toContain("资料： `x\\|y`");
});

it("paginates a large table by complete rows with its speaker and alignment on each page", () => {
  const rows = Array.from({ length: 420 }, (_, i) => `| 项目${i} | ${link} |`);
  const pages = pieces([header, ...rows].join("\n"), lead);
  const start = `${lead}\n${header}\n`;
  expect(pages.length).toBeGreaterThan(5);
  for (const page of pages) {
    expect(page.startsWith(start)).toBe(true);
    expect(page.length).toBeLessThanOrEqual(3000);
    expect(feishuPost(page)?.zh_cn.content[0]).toEqual([
      { tag: "md", text: page },
    ]);
  }
  expect(pages.flatMap((page) => page.slice(start.length).split("\n"))).toEqual(
    rows,
  );
});

it("labels an oversized row and resumes the table without dropping a cell", () => {
  const value = "超长😀".repeat(1800);
  const row = "| 正常 | ok |";
  const pages = pieces(
    [header, row, `| 搜索 | ${value}${link} |`, row].join("\n"),
    lead,
  );
  expect(pages[0]).toBe(`${lead}\n${header}\n${row}`);
  expect(pages.at(-1)).toBe(pages[0]);
  const middle = pages.slice(1, -1);
  expect(
    middle.every((page) => page.startsWith(lead) && page.length <= 3000),
  ).toBe(true);
  expect(middle.map((page) => page.slice(lead.length)).join("")).toBe(
    `项目： 搜索资料： ${value}${link}`,
  );
  expect(middle.at(-1)).toContain(link);
});

it.each(["```", "~~~~"])(
  "reopens %s fences without treating code as a table",
  (marker) => {
    const open = `${marker}ts\n`;
    const close = `\n${marker}`;
    const code = `${(`${header}\n| a | b |\n`).repeat(300)}end`;
    const pages = pieces(open + code + close, lead);
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) {
      expect(page.startsWith(lead + open)).toBe(true);
      expect(page.endsWith(close)).toBe(true);
      expect(page.length).toBeLessThanOrEqual(3000);
    }
    expect(
      pages.map((p) => p.slice((lead + open).length, -close.length)).join("\n"),
    ).toBe(code);
    const line = "😀".repeat(4500);
    expect(
      pieces(open + line + close)
        .map((p) => p.slice(open.length, -close.length))
        .join(""),
    ).toBe(line);
  },
);

it("keeps a whole link or grapheme together at the 3000-unit boundary", () => {
  for (const n of [2999, 3000, 3001])
    expect(pieces("文".repeat(n))).toHaveLength(n > 3000 ? 2 : 1);
  const url = "https://example.com/details";
  const oversized = `[${"文".repeat(2995)}](${url})`;
  const pages = pieces(oversized);
  expect(pages.join("")).toBe(oversized);
  expect(pages.at(-1)).toContain(url);
  const first = "文".repeat(2999 - lead.length);
  for (const token of [link, "https://example.org/abc", "👩🏽‍💻", "e\u0301"]) {
    expect(pieces(`${first + token}。`, lead)).toEqual([
      lead + first,
      `${lead + token}。`,
    ]);
  }
});

it("budgets both JSON layers in UTF-8, including speaker and repeated Markdown", () => {
  // Exercise the byte ceiling independently of the lower direct-reader character limit.
  const row = `| 中文 | ${'中"\\'.repeat(200)} |`;
  const rows = Array.from({ length: 24 }).fill(row);
  const pages = pieces([header, ...rows].join("\n"), lead, 50_000);
  expect(pages.length).toBeGreaterThan(1);
  for (const page of pages) {
    const body = {
      receive_id: "oc_chat",
      msg_type: "post",
      content: JSON.stringify(feishuPost(page)),
    };
    expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThan(30_000);
  }
  expect(pages.flatMap((page) => page.split("\n").slice(4))).toEqual(rows);
  const dense = "**a** ".repeat(490).trim();
  expect(feishuPost(dense)?.zh_cn.content[0]).toEqual([
    { tag: "md", text: dense },
  ]);
});

it("uses GFM structure for references, nested emphasis and literal punctuation", () => {
  for (const text of [
    "报告\n===",
    "[设计稿][docs]\n\n[docs]: https://example.com/a",
    "**结果有 *变化***",
  ]) {
    expect(feishuPost(text)?.zh_cn.content[0]).toEqual([{ tag: "md", text }]);
  }
  for (const text of [
    "请输出一个 ` 字符",
    "\\*literal\\*",
    "a | b\n--- | --- | ---",
  ]) {
    expect(feishuPost(text)).toBeUndefined();
  }
  expect(feishuPost("**甲**\n\n普通文本 **乙**")?.zh_cn.content).toEqual([
    [{ tag: "text", text: "甲", style: ["bold"] }],
    [],
    [
      { tag: "text", text: "普通文本 " },
      { tag: "text", text: "乙", style: ["bold"] },
    ],
  ]);
});

it("keeps nested links and multi-backtick code spans whole across pages", () => {
  const first = "文".repeat(2996);
  for (const value of [
    "[设计 [v2]](https://example.com/a_(b_(c)))",
    "``代码 `a` 与 `b` 结束``",
  ]) {
    expect(pieces(first + value, "")).toEqual([first, value]);
  }
});

it("labels cells from source spans without interpreting table syntax inside code", () => {
  const example = "示例\n\n    | A | B |\n    |---|---|\n    | 1 | 2 |";
  const row = "| **A\\|B** | [图 [2]](https://example.com/p_(1)) |";
  const text = [example, `${header}\n${row}`].join("\n\n");
  expect(pieces(text)).toEqual([text]);
  expect(feishuFallback(text)).toBe(
    `${
      example
    }\n\n项目： **A\\|B**\n资料： [图 [2]](https://example.com/p_(1))`,
  );
});
