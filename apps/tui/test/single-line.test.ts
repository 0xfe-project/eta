/** A text drawn on one line stays on one line, whatever it holds. */
import type { Extension, ShellContext, View } from "../src/extensions/types";
import type { AppOptions, RenderedApp } from "./ui-support/app";
import { stripVTControlCharacters } from "node:util";
import { visibleWidth } from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config/defaults";
import { constant } from "../src/extensions/source";
import { ViewBase } from "../src/extensions/view";
import { footerLine } from "../src/ui/shell/status-line";
import { createStyles } from "../src/ui/styles";
import { renderApp } from "./ui-support/app";
import { flush, plain } from "./ui-support/render";

const open: { unmount: () => void }[] = [];
afterEach(() => {
  for (const r of open.splice(0)) r.unmount();
});

async function start(extension: Partial<Extension>, options: AppOptions = {}) {
  let shell: ShellContext | undefined;
  const r = await renderApp({
    ...options,
    extensions: [
      {
        id: "zz-single-line",
        ...extension,
        activate: (ctx) => {
          shell = ctx;
          return () => {};
        },
      },
    ],
  });
  open.push(r);
  if (!shell) throw new Error("no shell");
  return { r, ctx: shell };
}

const rowsOf = (r: RenderedApp) => plain(r).split("\n");

const HOST_ERROR =
  'Ada did not compact: 400 {\n  "error": {\r\n    "message": "prompt is too long"\n  }\n}';

class Raw extends ViewBase {
  private readonly drawn: (width: number) => string[];

  constructor(ctx: ShellContext, drawn: (width: number) => string[]) {
    super(ctx.tui);
    this.drawn = drawn;
  }

  override render(width: number): string[] {
    return this.drawn(width);
  }
}

describe("a notice with line breaks", () => {
  it("is drawn on the status line, its beginning first, and writes no line break", async () => {
    const { r, ctx } = await start({}, { columns: 90, rows: 14 });
    const mark = r.terminal.written.length;
    ctx.notify(HOST_ERROR, "warning");
    await flush();
    const rows = rowsOf(r);
    expect(rows).toHaveLength(14);
    expect(rows.find((row) => row.includes("Ada did not"))).toContain(
      'Ada did not compact: 400 { "error": { "message": "prompt is too long" } }',
    );
    expect(r.terminal.written.slice(mark)).toContain("prompt is too long");
    expect(r.terminal.written.slice(mark)).not.toMatch(/[\r\n]/);
  });

  it("is one line on the footer of a screen without the tab bar", () => {
    const styles = createStyles(() => DEFAULT_CONFIG.theme, {});
    const line = footerLine(
      styles,
      {
        notice: { id: 1, text: "Failed: [\n  {\n", tone: "error" },
        quitHint: undefined,
      },
      80,
    );
    expect(stripVTControlCharacters(line)).toBe("  Failed: [ {");
  });
});

describe("tab names with line breaks", () => {
  it("keeps the tab bar on one line, for a tab and for a pinned tab", async () => {
    const { r } = await start(
      {
        views: [
          {
            kind: "zz",
            create: (_tab, ctx) => new Raw(ctx, () => ["BODY"]),
            title: () => constant("Release\nnotes"),
            qualifiers: () => constant([]),
          },
        ],
        pinnedTabs: [
          {
            id: "zz",
            label: () => constant("Two\nrows"),
            onSelect: () => {},
          },
        ],
      },
      {
        state: { tabs: [{ kind: "zz", id: "t" }], activeTab: 0 },
        columns: 90,
        rows: 14,
      },
    );
    const mark = r.terminal.written.length;
    r.resize(91, 14);
    await flush();
    const bar = rowsOf(r).at(-1);
    expect(bar).toContain("1:Release notes");
    expect(bar).toContain("Two rows");
    expect(r.terminal.written.slice(mark)).not.toMatch(/[\r\n]/);
  });
});

describe("a view that hands over a line with a line break", () => {
  async function layerDrawing(drawn: (width: number) => string[]) {
    const { r, ctx } = await start({}, { columns: 40, rows: 12 });
    const mark = r.terminal.written.length;
    ctx.openLayer((): View => new Raw(ctx, drawn));
    await flush();
    return { r, written: () => r.terminal.written.slice(mark) };
  }

  it("is written as one line", async () => {
    const { r, written } = await layerDrawing(() => [
      "first\nsecond\r\nthird\rfourth\vfifth\fsixth",
    ]);
    expect(plain(r)).toContain("first second third fourth fifth sixth");
    expect(written()).toContain("first second");
    expect(written()).not.toMatch(/[\r\n\v\f]/);
    expect(rowsOf(r)).toHaveLength(12);
  });

  it("is written as one line when the break is a next line control", async () => {
    const { r, written } = await layerDrawing(() => ["first\u0085second"]);
    expect(plain(r)).toContain("first second");
    expect(written()).not.toContain("\u0085");
  });

  it("is still cut at the width of the screen", async () => {
    const { r } = await layerDrawing((width) => [
      `${"a".repeat(width - 1)}\nZ`,
    ]);
    for (const row of rowsOf(r))
      expect(visibleWidth(row)).toBeLessThanOrEqual(40);
    expect(plain(r)).not.toContain("Z");
  });
});
