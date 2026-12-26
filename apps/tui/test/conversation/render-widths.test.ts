import type { ToolBlock } from "@eta/client-contracts";
import type {
  RenderOptions,
  TranscriptItem,
} from "../../src/ext/conversation/contract";
import {
  resetCapabilitiesCache,
  setCapabilities,
  stripTerminalSequences,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it } from "vitest";
import { renderItem } from "../../src/ext/conversation/render";
import { testConfig } from "../ui-support/config";

afterEach(() => resetCapabilitiesCache());

const WIDE = "中文宽字符 👩‍💻 ❤️ and-a-very-long-word-without-any-break";

const MARKDOWN = [
  `# ${WIDE}`,
  `## two`,
  `### three`,
  "",
  `- ${WIDE}`,
  `  - nested **${WIDE}** \`code\``,
  "1. ordered [link](https://example.com/a/very/long/path/that/goes/on)",
  "",
  `> quoted ${WIDE}`,
  "> > nested quote",
  "",
  "| 名称 | value |",
  "|---|---|",
  `| ${WIDE} | 1 |`,
  "",
  "```ts",
  `const x = "${WIDE}";\t// tabbed`,
  "```",
  "```",
  WIDE,
  "```",
  "```nosuchlanguage",
  "x",
  "```",
  "inline $\\alpha+\\beta$ math",
  "",
  "$$\\sum_{i=1}^{n} i$$",
  "",
  "---",
  "unfinished **bold and `code and [link](",
  "```py",
  "def half(",
].join("\n");

function tool(
  name: string,
  input: unknown,
  extra: Partial<ToolBlock> = {},
): TranscriptItem {
  return {
    kind: "tool",
    key: "k",
    progress: extra.status === "running" ? `${WIDE}\nsecond` : undefined,
    tool: {
      type: "tool",
      id: "k",
      name,
      input,
      status: "completed",
      output: `${WIDE}\n\tindented output\n${"long ".repeat(40)}`,
      ...extra,
    },
  };
}

const SHAPES: [string, string, unknown][] = [
  ["command", "bash", { command: `${WIDE}\nsecond line` }],
  [
    "patch",
    "Edit",
    { file_path: `dir/${WIDE}.ts`, old_string: WIDE, new_string: `${WIDE}!` },
  ],
  ["write", "Write", { file_path: "a.ts", content: `const a = "${WIDE}";` }],
  ["plan", "update_plan", { plan: [{ step: WIDE, status: "completed" }] }],
  ["other", "search", { query: WIDE }],
];

const items: [string, TranscriptItem][] = [
  [
    "user",
    {
      kind: "user",
      key: "u",
      text: `${WIDE}\n\tpaste here`,
      pastes: [[0, 4]],
      attachments: [
        { id: "f", name: WIDE, contentType: "text/plain", size: 1 },
      ],
      images: [{ mimeType: "image/png", data: "", entryId: "e", index: 0 }],
    },
  ],
  [
    "author",
    { kind: "author", key: "a", name: WIDE, agentId: "x", members: ["x"] },
  ],
  [
    "voice, as written",
    {
      kind: "voice",
      key: "v",
      name: WIDE,
      source: WIDE,
      text: WIDE,
      markdown: false,
      attachments: [
        { id: "f", name: WIDE, contentType: "text/plain", size: 1 },
      ],
    },
  ],
  [
    "voice, markdown",
    {
      kind: "voice",
      key: "v",
      name: WIDE,
      source: undefined,
      text: MARKDOWN,
      markdown: true,
      attachments: [],
    },
  ],
  [
    "files",
    {
      kind: "files",
      key: "fs",
      attachments: [
        { id: "f", name: WIDE, contentType: "text/plain", size: 1 },
      ],
    },
  ],
  ["text", { kind: "text", key: "t", text: MARKDOWN, streaming: true }],
  ["thinking", { kind: "thinking", key: "h", text: WIDE, streaming: false }],
  ...SHAPES.flatMap(([shape, name, input]) =>
    (["running", "completed", "failed"] as const).map(
      (status): [string, TranscriptItem] => [
        `${shape} ${status}`,
        tool(name, input, {
          status,
          images: [{ mimeType: "image/png", data: "", entryId: "e", index: 0 }],
        }),
      ],
    ),
  ),
  [
    "steps",
    {
      kind: "steps",
      key: "s",
      replying: false,
      keepsSentence: true,
      steps: [tool("bash", { command: "x" }, { status: "failed" }) as never],
    },
  ],
  [
    "steps running",
    {
      kind: "steps",
      key: "s",
      replying: true,
      keepsSentence: true,
      steps: [tool("bash", { command: WIDE }, { status: "running" }) as never],
    },
  ],
  [
    "outcome",
    {
      kind: "outcome",
      key: "o",
      outcome: "failed",
      code: "run_failed",
      text: WIDE,
    },
  ],
  ["summary", { kind: "summary", key: "m", summary: "branch", text: MARKDOWN }],
  ["notice", { kind: "notice", key: "n", tone: "warning", text: WIDE }],
];

/* eslint-disable no-control-regex */
const OWN = /\u001B\[[\d;]*m|\u001B\]8;[^\u0007\u001B]*(?:\u0007|\u001B\\)/g;
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/;
/* eslint-enable no-control-regex */

const WIDTHS = [1, 2, 3, 4, 7, 12, 20, 39, 80];

describe.each(items)("%s at every width", (_name, item) => {
  it.each([true, false])("expanded %s", (expanded) => {
    setCapabilities({ images: null, trueColor: true, hyperlinks: true });
    for (const width of WIDTHS)
      for (const locale of ["en", "zh"] as const) {
        const options: RenderOptions = {
          width,
          previewLines: 3,
          expanded,
          theme: testConfig().theme,
          locale,
        };
        const drawn = renderItem(item, options);
        expect(drawn.plain).toHaveLength(drawn.lines.length);
        expect(drawn.lines.length).toBeGreaterThan(0);
        drawn.lines.forEach((line, i) => {
          const plain = drawn.plain[i] ?? "";
          const at = `${width} ${JSON.stringify(line)}`;
          expect(visibleWidth(line), at).toBeLessThanOrEqual(width);
          expect(plain, at).toBe(stripTerminalSequences(line).trimEnd());
          expect(CONTROL.test(plain), at).toBe(false);
          expect(CONTROL.test(line.replace(OWN, "")), at).toBe(false);
          if (plain === "") expect(line, at).toBe("");
        });
      }
  });
});

describe("open styles", () => {
  it("are all closed by the end of each line of a wrapped reply", () => {
    const drawn = renderItem(
      {
        kind: "text",
        key: "t",
        text: `**${"bold words ".repeat(10)}** _${"leaning ".repeat(10)}_`,
        streaming: false,
      },
      {
        width: 12,
        previewLines: 3,
        expanded: false,
        theme: { ...testConfig().theme, text: "red" },
        locale: "en",
      },
    );
    for (const line of drawn.lines) {
      const open = new Set<string>();
      // eslint-disable-next-line no-control-regex
      for (const [, codes = ""] of line.matchAll(/\u001B\[([\d;]*)m/g))
        for (const code of codes.split(";")) {
          if (code === "1") open.add("22");
          else if (code === "3") open.add("23");
          else if (code === "31") open.add("39");
          else if (code === "0" || code === "") open.clear();
          else open.delete(code);
        }
      expect([...open], JSON.stringify(line)).toEqual([]);
    }
  });
});

describe("a reply being written", () => {
  it("is drawn the same as by itself at every step and after other replies, and at the end as the finished text", () => {
    const theme = testConfig().theme;
    const at = (key: string, text: string, streaming: boolean) =>
      renderItem(
        { kind: "text", key, text, streaming },
        { width: 30, previewLines: 3, expanded: false, theme, locale: "en" },
      ).lines;
    for (let end = 0; end <= MARKDOWN.length; end += 37) {
      const text = MARKDOWN.slice(0, end) || "x";
      expect(at("a", text, true)).toEqual(at(`alone ${end}`, text, true));
      const other = `${"other ".repeat(end % 11)}reply ${end}`;
      expect(at("b", other, true)).toEqual(at("b", other, false));
    }
    expect(at("a", MARKDOWN, true)).toEqual(at("a", MARKDOWN, false));
  });
});
