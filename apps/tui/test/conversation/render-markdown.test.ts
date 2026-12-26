import type {
  RenderedItem,
  RenderOptions,
} from "../../src/ext/conversation/contract";
import process from "node:process";
import { stripVTControlCharacters } from "node:util";
import {
  resetCapabilitiesCache,
  setCapabilities,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderItem } from "../../src/ext/conversation/render";
import { testConfig } from "../ui-support/config";

vi.hoisted(() => {
  // chalk picks its colour level when it is first imported; without this the lines carry no SGR.
  globalThis.process.env.FORCE_COLOR = "1";
});

const CYAN = "\u001B[36m";
const BOLD = "\u001B[1m";
const ESC = String.fromCharCode(27);
const YELLOW = `${ESC}[33m`;

afterEach(() => resetCapabilitiesCache());

function markdown(
  text: string,
  overrides: Partial<RenderOptions> & { streaming?: boolean } = {},
): RenderedItem {
  const { streaming = false, ...rest } = overrides;
  const options: RenderOptions = {
    width: 80,
    previewLines: 3,
    expanded: false,
    theme: testConfig().theme,
    locale: "en",
    ...rest,
  };
  const drawn = renderItem(
    { kind: "text", key: "t", text, streaming },
    options,
  );
  expect(drawn.plain).toHaveLength(drawn.lines.length);
  drawn.lines.forEach((line, index) =>
    expect(stripVTControlCharacters(line)).toBe(drawn.plain[index]),
  );
  for (const line of drawn.plain) {
    expect(
      visibleWidth(line),
      `too wide at ${options.width}: ${JSON.stringify(line)}`,
    ).toBeLessThanOrEqual(options.width);
    expect(line).toBe(line.trimEnd());
  }
  expect(drawn.plain[0]).not.toBe("");
  expect(drawn.plain.at(-1)).not.toBe("");
  return drawn;
}

describe("text", () => {
  it("copies the markdown as written and does not fold", () => {
    const text = "# Title\n\nSome **bold** words.";
    const drawn = markdown(text);
    expect(drawn.source).toBe(text);
    expect(drawn.foldable).toBe(false);
    expect(markdown(text, { expanded: true }).plain).toEqual(drawn.plain);
  });

  it("draws headings bold in the accent colour, the third level with its hashes", () => {
    const drawn = markdown("# Top\n## Second\n### Third");
    expect(drawn.plain).toEqual(["Top", "", "Second", "", "### Third"]);
    expect(drawn.lines[0]).toContain(BOLD);
    expect(drawn.lines[0]).toContain(CYAN);
  });

  it("keeps one blank line between paragraphs and none at either end", () => {
    expect(markdown("\n\nfirst\n\n\n\nsecond\n\n").plain).toEqual([
      "first",
      "",
      "second",
    ]);
  });

  it("draws bullet and numbered lists with their markers", () => {
    expect(
      markdown("- one\n- two\n  - nested\n1. first\n2. second").plain,
    ).toEqual(["- one", "- two", "    - nested", "1. first", "2. second"]);
  });

  it("wraps a list item under its text", () => {
    const drawn = markdown("- alpha beta gamma delta epsilon zeta eta", {
      width: 20,
    });
    expect(drawn.plain[0]?.startsWith("- alpha")).toBe(true);
    for (const line of drawn.plain.slice(1))
      expect(line.startsWith("  ")).toBe(true);
  });

  it("makes a link clickable where the terminal can, without printing its address", () => {
    setCapabilities({ images: null, trueColor: true, hyperlinks: true });
    const drawn = markdown("read [the docs](https://example.com/docs).");
    expect(drawn.plain).toEqual(["read the docs."]);
    expect(drawn.lines[0]).toContain(`${ESC}]8;;https://example.com/docs`);
  });

  it("draws bold, inline code and links without their markers", () => {
    setCapabilities({ images: null, trueColor: true, hyperlinks: false });
    const drawn = markdown(
      "Use **care** with `rm -rf` and read [the docs](https://example.com/docs).",
    );
    expect(drawn.plain).toEqual([
      "Use care with rm -rf and read the docs (https://example.com/docs).",
    ]);
    expect(drawn.lines[0]).toContain(`${BOLD}care`);
    expect(drawn.lines[0]).toContain(`${CYAN}rm -rf`);
    expect(drawn.lines[0]).not.toContain(`${ESC}]8`);
  });

  it("draws a code block indented, highlighted by its language", () => {
    const drawn = markdown("```ts\nconst a = 1;\nreturn a;\n```\nafter");
    expect(drawn.plain).toEqual([
      "```ts",
      "  const a = 1;",
      "  return a;",
      "```",
      "",
      "after",
    ]);
    expect(drawn.lines[1]).toContain(`${CYAN}const`);
    expect(drawn.lines[1]).toContain(`${YELLOW}1`);
  });

  it("draws a code block that is not closed yet, while the text streams", () => {
    const drawn = markdown("Here:\n```python\nprint('x')\nfor i in", {
      streaming: true,
    });
    expect(drawn.plain).toEqual([
      "Here:",
      "",
      "```python",
      "  print('x')",
      "  for i in",
      "```",
    ]);
    expect(drawn.lines.join("|")).toContain(`${CYAN}print`);
  });

  it("draws a table as its header, one rule and its rows, with no outer frame", () => {
    const drawn = markdown(
      "| Name | Size |\n|---|---|\n| a.txt | 12 |\n| 中文名 | 3 |",
    );
    expect(drawn.plain).toEqual([
      "Name   │ Size",
      "───────┼─────",
      "a.txt  │ 12",
      "中文名 │ 3",
    ]);
    expect(drawn.lines[0]).toContain(`${BOLD}Name`);
  });

  it("rules off rows only beside a row whose cells wrap", () => {
    const table = [
      "| K | V |",
      "|---|---|",
      "| a | 1 |",
      "| b | one two three four five six seven |",
      "| c | 3 |",
      "| d | 4 |",
    ].join("\n");
    expect(markdown(table, { width: 20 }).plain).toEqual([
      "K │ V",
      "──┼─────────────────",
      "a │ 1",
      "──┼─────────────────",
      "b │ one two three",
      "  │ four five six",
      "  │ seven",
      "──┼─────────────────",
      "c │ 3",
      "d │ 4",
    ]);
  });

  it("aligns columns as the delimiter row says", () => {
    const drawn = markdown(
      "| left | mid | right |\n|:---|:---:|---:|\n| a | b | 1 |\n| `c` | dd | 22 |",
    );
    expect(drawn.plain).toEqual([
      "left │ mid │ right",
      "─────┼─────┼──────",
      "a    │  b  │     1",
      "c    │ dd  │    22",
    ]);
    expect(drawn.lines[3]).toContain(`${CYAN}c`);
  });

  it("keeps wide characters and links in cells under their columns", () => {
    setCapabilities({ images: null, trueColor: true, hyperlinks: true });
    const drawn = markdown(
      "| 文件 | 说明 |\n|---:|---|\n| [文档](https://example.com/d) | 中文 |\n| ab | x |",
    );
    expect(drawn.plain).toEqual([
      "文件 │ 说明",
      "─────┼─────",
      "文档 │ 中文",
      "  ab │ x",
    ]);
    expect(drawn.lines[2]).toContain(`${ESC}]8;;https://example.com/d`);
  });

  it("gives the width of the missing frame to the cells", () => {
    // Two columns cost three columns of rules, not seven: both words fit 13 columns.
    expect(
      markdown("| aaaaa | bbbbb |\n|---|---|", { width: 13 }).plain,
    ).toEqual(["aaaaa │ bbbbb", "──────┼──────"]);
  });

  it("keeps the table inside a quote, and the text after it apart", () => {
    expect(
      markdown("> | a | b |\n> |---|---|\n> | 1 | 2 |\n\nafter").plain,
    ).toEqual(["│ a │ b", "│ ──┼──", "│ 1 │ 2", "", "after"]);
  });

  it("reads row by row when there is no room for a column each", () => {
    expect(
      markdown("| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |", { width: 8 })
        .plain,
    ).toEqual(["1", "  b: 2", "  c: 3", "────────"]);
  });

  it("wraps a table's cells to fit a narrow width", () => {
    const table = [
      "| Column one | Column two | Column three |",
      "|---|---|---|",
      "| some long words in here | 这里是比较长的中文单元格内容 | /a/long/path/to/somewhere.ts |",
    ].join("\n");
    // The width check runs inside `markdown` at every width. A column narrower than its longest
    // word breaks the word across lines, and the next column's lines sit between the halves, so
    // the words read whole only where the columns hold them.
    for (const width of [20, 40]) markdown(table, { width });
    const wide = markdown(table, { width: 80 }).plain.join("\n");
    for (const word of [
      "Column three",
      "words",
      "这里是比较长的中文单元格内容",
      "/a/long/path/to/somewhere.ts",
    ])
      expect(wide).toContain(word);
  });

  it("keeps a heading, a paragraph and a list of Chinese and long paths within 20 columns", () => {
    const drawn = markdown(
      [
        "# 一个很长很长的中文标题需要折行",
        "",
        "这是一段很长的中文段落，混着 English words 与 `inline code`，需要正确折行。",
        "",
        "- /home/someone/projects/eta/apps/tui/src/ext/conversation/render/index.ts",
        "",
        "```",
        "a-very-long-code-line-that-has-no-spaces-at-all-and-must-still-fit",
        "```",
      ].join("\n"),
      { width: 20 },
    );
    expect(drawn.plain.length).toBeGreaterThan(10);
  });

  it("draws a horizontal rule", () => {
    expect(markdown("above\n\n---\n\nbelow").plain).toEqual([
      "above",
      "",
      "─".repeat(80),
      "",
      "below",
    ]);
  });
});

describe("markdown built to be slow", () => {
  /** Draws `text` once to load the renderer, then again on the clock. */
  function timed(text: string, width = 80) {
    markdown(text.slice(0, 200), { width });
    const started = performance.now();
    const drawn = markdown(text, { width });
    return { drawn, ms: performance.now() - started };
  }

  // Each is 40 KB or so on one line; the bound is loose against a busy machine, the aim is far under.
  const BOUND_MS = 3000;
  const n = 20_000;
  const cases: [string, string][] = [
    ["link openers that never close", `${"[".repeat(n)}${"](".repeat(n)}`],
    ["underline tags that never close", "<u>a".repeat(n / 2)],
    ["emphasis openers", `${"*a".repeat(n)}`],
    ["underscores between words", "a_b ".repeat(n / 2)],
    ["backticks between words", "`a ".repeat(n / 2)],
    ["strikethrough openers", "~~a".repeat(n / 2)],
    ["links with nested brackets", "[a[b](c(d)".repeat(n / 8)],
  ];

  it.each(cases)("draws %s within the bound, losing nothing", (_name, text) => {
    const { drawn, ms } = timed(text);
    expect(ms).toBeLessThan(BOUND_MS);
    expect(drawn.plain.length).toBeGreaterThan(1);
  });

  /** Draws `text` once to load the renderer, then again, counting the CPU time this process spent. */
  function timedCpu(text: string) {
    markdown(text.slice(0, 200));
    const before = process.cpuUsage();
    const drawn = markdown(text);
    const spent = process.cpuUsage(before);
    return { drawn, ms: (spent.user + spent.system) / 1000 };
  }

  // 160 KB on one line, each drawn in about 200 ms. Work that grows with the square of the length
  // takes seconds already at 40 KB, and 8 to 18 seconds here. CPU time rather than the clock, but
  // the process's CPU time also counts the test files running alongside in other threads, which
  // pushed it past one second in a full run; three seconds still catches the square.
  const LONG_BOUND_MS = 3000;
  const long = 160_000;
  // Each with the line's last words, which a parse that gave up would not reach.
  const longCases: [string, string, string][] = [
    ["underline tags that never close", "<u>a".repeat(long / 4), "<u>a"],
    [
      "spaces before a letter, which a table separator never has",
      `x\n${" ".repeat(long)}a`,
      "a",
    ],
    [
      "a table separator followed by spaces and a letter",
      `| a |\n|-|-${" ".repeat(long)}x`,
      "x",
    ],
    [
      "a code fence followed by spaces and a sign",
      `${"`".repeat(3)}${" ".repeat(long)}!`,
      "!",
    ],
    [
      "a run of backticks that never closes, before words",
      `x ${"`".repeat(long)}a b`,
      "a b",
    ],
  ];

  it.each(longCases)(
    "draws 160 KB of %s within three seconds, to its end",
    (_name, text, end) => {
      const { drawn, ms } = timedCpu(text);
      expect(ms).toBeLessThan(LONG_BOUND_MS);
      expect(drawn.plain.join("\n")).toContain(end);
    },
  );

  it("draws the 40 KB of link openers as the characters it was written with", () => {
    const text = `${"[".repeat(n)}${"](".repeat(n)}`;
    const { drawn } = timed(text);
    expect(drawn.plain.join("")).toBe(text);
  });
});

describe("lines that would not fit", () => {
  it("keeps a list nested deeper than the width within the width", () => {
    const nested = Array.from(
      { length: 50 },
      (_, i) => `${"  ".repeat(i)}- item ${i}`,
    ).join("\n");
    for (const width of [20, 40, 80]) {
      const drawn = markdown(nested, { width });
      // Every item's words are still there, if a letter to a line past the width.
      expect(drawn.plain.join("").replace(/\s/g, "")).toContain("item49");
    }
  });

  it("keeps numbered lists nested fifteen deep within 40 columns", () => {
    const nested = Array.from(
      { length: 15 },
      (_, i) => `${"   ".repeat(i)}${i + 1}. step ${i + 1}`,
    ).join("\n");
    const drawn = markdown(nested, { width: 40 });
    expect(drawn.plain.join("").replace(/\s/g, "")).toContain("step15");
  });

  it("draws a line of nothing but backticks rather than nothing", () => {
    const fence = "`".repeat(40);
    const drawn = markdown(`before\n\n${fence}`, { width: 20 });
    expect(drawn.plain).toEqual(["before", "", "```", "", "```"]);
  });

  it("draws a long line of backticks that the text ends on", () => {
    const fence = "`".repeat(2001);
    const drawn = markdown(fence, { width: 80 });
    expect(drawn.plain.join("")).toContain("```");
  });
});
