/**
 * A reply drawn while it is written: whatever prefix of the markdown has arrived, the screen
 * shows no markup that the finished drawing does not show, never gets shorter, and ends as the
 * finished drawing.
 */
import { describe, expect, it } from "vitest";
import { renderItem } from "../../src/ext/conversation/render";
import { testConfig } from "../ui-support/config";

let keys = 0;

function drawer(width: number) {
  const key = `stream-${keys++}`;
  return (text: string, streaming: boolean) =>
    renderItem(
      { kind: "text", key, text, streaming },
      {
        width,
        previewLines: 5,
        expanded: false,
        theme: testConfig().theme,
        locale: "en",
      },
    ).plain;
}

function prefixes(text: string): string[] {
  const chars = [...text];
  return chars.map((_, i) => chars.slice(0, i + 1).join(""));
}

const MARKUP = ["*", "`", "|", "#", "~", "_", "$", "[", "]", "\\", ">", "-"];

function marks(lines: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const char of lines.join("\n"))
    if (MARKUP.includes(char)) counts.set(char, (counts.get(char) ?? 0) + 1);
  return counts;
}

const documents: Record<string, string> = {
  headings: "# 问题在哪\n\n## The plan\n\n### Third level\n\ntext under it",
  emphasis:
    "看完了，**慢在每次按键都把整个文件重新解析一遍**。Use *care* here too.",
  code: "Run `rm -rf build` then ``a ` b`` and **bold `code` inside** done.",
  literals: "2 * 3 = 6, src/*.ts, snake_case_name, arr[0] and $5 today.",
  links:
    "read [the docs](https://example.com/docs), then ![shot](https://example.com/a.png) see [1] there.",
  lists:
    "先改两处：\n\n1. 用滚动位置算出**第一行**\n2. 多画上下各 10 行\n   - 嵌套一层 `code`\n   - 再一层\n3. 行高固定\n\n- 不需要新的依赖\n- [ ] todo one\n- [x] done two\n\n要我现在就动手吗？",
  quote:
    "> 两处都改完，应该能压到 **10 毫秒** 以内。\n> second line with `code`\n\nafter the quote",
  fence:
    "先把切好的行缓存起来：\n\n```ts\nconst cache = new Map<string, Line[]>();\n\nexport const a = `x $\\u007B1} **y**`;\n```\n\n再让列表只画看得见的行。",
  tilde: "~~~py\nprint('```')\n~~~\n\ndone",
  table:
    "接口写好了：\n\n| 方法 | 路径 | 说明 |\n|---|:---:|---:|\n| POST | `/auth/code` | 发送验证码，**60 秒**内不能重发 |\n| POST | `/auth/verify` | 核对验证码 |\n\n验证码存 5 分钟。",
  quotedTable: "> | a | b |\n> |---|---|\n> | 1 | 2 |\n\nend",
  punctuation:
    "**注意：**后面接中文，**（括号）**也行，*斜体* 和 *强调*。\n\n**跨行的\n粗体** done",
  nested:
    "1. **先做**：\n\n   ```sh\n   bun test\n   ```\n\n2. 看[说明](https://en.wikipedia.org/wiki/Foo_(bar))\n\n## `api` 的 **改动**\n\n> > 两层引用 `x`\n> - 引用里的列表\n\n最后。",
  escaped: "| a \\| b | c |\n|---|---|\n| x \\| y | `z` |\n\ntail",
  rule: "above\n\n---\n\nbelow\n\nsetext\n\nlast",
};

describe.each([80, 30])(
  "a reply written one character at a time, %i wide",
  (width) => {
    it.each(Object.entries(documents))(
      "%s shows no half marker, never shrinks and ends as the finished drawing",
      (_name, text) => {
        const finished = drawer(width)(text, false);
        const limit = marks(finished);
        const draw = drawer(width);
        let previous: string[] = [];
        for (const prefix of prefixes(text)) {
          const lines = draw(prefix, true);
          const at = JSON.stringify(prefix.slice(-40));
          expect(lines.length, `shrank at ${at}`).toBeGreaterThanOrEqual(
            previous.length,
          );
          for (const [mark, count] of marks(lines))
            expect(
              count,
              `${mark} shown at ${at}: ${JSON.stringify(lines)}`,
            ).toBeLessThanOrEqual(limit.get(mark) ?? 0);
          previous = lines;
        }
        expect(previous).toEqual(finished);
      },
    );
  },
);

describe("lines already on screen", () => {
  it.each(Object.entries(documents).filter(([name]) => !/table/i.test(name)))(
    "%s: stay where they were drawn",
    (_name, text) => {
      const draw = drawer(60);
      let previous: string[] = [];
      for (const prefix of prefixes(text)) {
        const lines = draw(prefix, true);
        // The last two lines can be the one being written and the fence closing a code block.
        const kept = previous.slice(0, -2);
        expect(
          lines.slice(0, kept.length),
          JSON.stringify(prefix.slice(-40)),
        ).toEqual(kept);
        previous = lines;
      }
    },
  );
});

describe("what is held back while it is written", () => {
  /** Letters and digits of a drawing, which are what a reader would miss. */
  const words = (lines: readonly string[]) =>
    lines.join("").replace(/[^\p{L}\p{N}]/gu, "");

  it.each(Object.entries(documents))(
    "%s: everything before the line being written is shown",
    (_name, text) => {
      const draw = drawer(80);
      const all = prefixes(text);
      for (const prefix of all) {
        const end = prefix.lastIndexOf("\n");
        if (end < 0) continue;
        const done = prefix.slice(0, end + 1);
        const shown = words(draw(prefix, true));
        const settled = words(drawer(80)(done, true));
        expect(
          shown.length,
          JSON.stringify(prefix.slice(-40)),
        ).toBeGreaterThanOrEqual(settled.length);
      }
    },
  );

  it.each([
    ["emphasis openers", "*a".repeat(20_000)],
    ["many openers left open", "*a **b ".repeat(500)],
    ["a run of backticks", `x ${"`".repeat(80_000)}a b`],
    ["link openers", `${"[".repeat(20_000)}${"](".repeat(20_000)}`],
    ["a delimiter followed by spaces", `| a |\n|-|-${" ".repeat(20_000)}x`],
  ])("works out a long reply of %s quickly", (_name, text) => {
    const started = performance.now();
    drawer(80)(text, true);
    expect(performance.now() - started).toBeLessThan(3000);
  });

  it("loses nothing when the reply stops in the middle of a construct", () => {
    for (const cut of [
      "text `half code",
      "text **half bold",
      "see [half a link",
      "see [docs](https://exa",
      "| a | b |\n|---|---|\n| 1 | ha",
    ]) {
      const stopped = words(drawer(80)(cut, false));
      const raw = cut.replace(/[^\p{L}\p{N}]/gu, "");
      expect(stopped).toBe(raw);
    }
  });

  it("shows a table row by row, a half written row not at all", () => {
    const draw = drawer(80);
    const head = "| 方法 | 路径 |\n|---|---|\n| GET | /a |\n";
    const before = draw(head, true);
    expect(draw(`${head}| POST | /long`, true)).toEqual(before);
    expect(draw(`${head}| POST | /longer-path |`, true)).toHaveLength(
      before.length + 1,
    );
  });

  it("takes pipes under a table that no blank line ended as its rows", () => {
    const draw = drawer(80);
    const head = "| a | b |\n|---|---|\n| 1 | 2 |\nwords\n| c | d |\n";
    const before = draw(head, true);
    expect(draw(`${head}|---|-`, true).length).toBeGreaterThanOrEqual(
      before.length,
    );
  });

  it("draws the header of a table as a table before its delimiter arrives", () => {
    const draw = drawer(80);
    expect(draw("| 方法 | 路径", true)).toEqual([]);
    expect(draw("| 方法 | 路径 |\n", true)).toEqual([
      "方法 │ 路径",
      "─────┼─────",
    ]);
    expect(draw("| 方法 | 路径 |\n|--", true)).toEqual([
      "方法 │ 路径",
      "─────┼─────",
    ]);
  });
});
