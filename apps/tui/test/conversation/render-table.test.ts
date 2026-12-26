import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { renderItem } from "../../src/ext/conversation/render";
import { testConfig } from "../ui-support/config";

function drawn(text: string, width: number, streaming = false) {
  const { plain } = renderItem(
    { kind: "text", key: "k", text, streaming },
    {
      width,
      previewLines: 5,
      expanded: false,
      theme: testConfig().theme,
      locale: "zh",
    },
  );
  for (const line of plain)
    expect(visibleWidth(line)).toBeLessThanOrEqual(width);
  return plain;
}

const table = (...rows: string[][]) =>
  [rows[0]!, rows[0]!.map(() => "---"), ...rows.slice(1)]
    .map((cells) => `| ${cells.join(" | ")} |`)
    .join("\n");

const WIDE = table(
  ["位置", "开关", "耗时", "做了什么", "负责人", "状态"],
  ["解析", "关开关", "183 ms", "每次过滤都重新切行", "Ada", "需要压测"],
  ["绘制", "开开关", "90 ms", "把看不见的行也画出来", "Ben", "已完成"],
);

describe("a table too wide to read as columns", () => {
  it("is read row by row, the first column as each group's title", () => {
    const lines = drawn(WIDE, 40);
    expect(lines).toEqual([
      "解析",
      "  开关：关开关",
      "  耗时：183 ms",
      "  做了什么：每次过滤都重新切行",
      "  负责人：Ada",
      "  状态：需要压测",
      "─".repeat(40),
      "绘制",
      "  开关：开开关",
      "  耗时：90 ms",
      "  做了什么：把看不见的行也画出来",
      "  负责人：Ben",
      "  状态：已完成",
      "─".repeat(40),
    ]);
  });

  it("uses a half-width colon for headers without Chinese", () => {
    const lines = drawn(
      table(
        ["Name", "Time taken", "Switch state", "Owner of it"],
        ["parser", "183 ms", "switched off", "Ada Lovelace"],
      ),
      30,
    );
    expect(lines).toContain("  Time taken: 183 ms");
  });

  it("wraps a long value under itself", () => {
    const lines = drawn(
      table(["A", "B", "C"], ["a", "word ".repeat(20).trim(), "x y z"]),
      18,
    );
    expect(lines[0]).toBe("a");
    expect(lines[1]).toBe("  B: word word");
    expect(lines[2]).toMatch(/^ {4}word/);
  });

  it("stays a grid while every column can be read", () => {
    const lines = drawn(WIDE, 100);
    expect(lines[0]).toContain("│");
    expect(lines.join("\n")).toContain("183 ms");
    expect(lines.join("\n")).toContain("关开关");
  });

  it("never breaks a short cell while it is a grid", () => {
    for (let width = 20; width <= 120; width += 1) {
      const text = drawn(WIDE, width).join("\n");
      for (const cell of ["关开关", "183 ms", "需要压测", "90 ms"])
        expect(text, `width ${width}`).toContain(cell);
    }
  });

  it("changes its layout at most once and never loses a line while written", () => {
    const rows = [
      [
        "k1",
        "a long sentence that wraps many times over in a narrow grid column here and then some more",
      ],
      ["k2", "short"],
      ["k3", "an_identifier_long"],
      ["k4", "tail"],
    ];
    const whole = table(["Key", "Value"], ...rows);
    for (const width of [16, 22, 26, 30, 34]) {
      let height = 0;
      let grid = true;
      for (let at = 1; at <= whole.length; at += 1) {
        const lines = drawn(whole.slice(0, at), width, true);
        const isGrid = lines.some((line) => line.includes("│"));
        if (lines.length === 0) continue;
        if (grid && !isGrid && lines.some((line) => line.startsWith("  ")))
          grid = false;
        else if (!grid)
          expect(isGrid, `back to a grid at ${at}/${width}`).toBe(false);
        expect(lines.length, `shrank at ${at}/${width}`).toBeGreaterThanOrEqual(
          height,
        );
        height = lines.length;
      }
      expect(drawn(whole, width).length).toBeGreaterThanOrEqual(height);
    }
  });
});
