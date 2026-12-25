import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-colorful-typography.tsx";
const longProse =
  "All three desktop platforms built cleanly after the macOS runner queue cleared, and zero SQLite migrations were added in this cycle so upgrading or downgrading remains lossless across every host while long lines wrap comfortably around sixty-eight characters in standard reading width without restricting wide mode.";

function expectClose(actual: number, expected: number, tolerance = 1) {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
}

test("Colorful Markdown uses adaptive leading, 3:1 heading rhythm, first/last edge reset, lists, and hairline blockquote", async () => {
  const app = await open(fixture, { width: 1280, height: 900 });
  await app.waitFor("id:style-summary");

  const summaryText = app
    .texts()
    .find((item) => item.startsWith('{"desktopRoot":'))!;
  const summary = JSON.parse(summaryText) as {
    desktopRoot: { fontSize: number; lineHeight: number };
    phoneRoot: { fontSize: number; lineHeight: number };
    smallRoot: { fontSize: number; lineHeight: number };
    h1: { fontSize: number; lineHeight: number; letterSpacing: number };
    h2: { fontSize: number; lineHeight: number; letterSpacing: number };
    h3: { fontSize: number; lineHeight: number; letterSpacing: number };
    listGap: number;
    blockquote: {
      borderLeftWidth: number;
      paddingVertical: number;
      paddingLeft: number;
    };
    classes: Record<string, string>;
  };

  expect(summary.desktopRoot).toEqual({ fontSize: 14, lineHeight: 22 });
  expect(summary.phoneRoot).toEqual({ fontSize: 14, lineHeight: 21 });
  expect(summary.smallRoot).toEqual({ fontSize: 12, lineHeight: 18 });
  expect(summary.h1.fontSize).toBe(18);
  expect(summary.h1.lineHeight).toBe(24);
  expectClose(summary.h1.letterSpacing, -0.36, 0.01);
  expect(summary.h2.fontSize).toBe(16);
  expect(summary.h2.lineHeight).toBe(21);
  expectClose(summary.h2.letterSpacing, -0.24, 0.01);
  expect(summary.h3.fontSize).toBe(14);
  expect(summary.h3.lineHeight).toBe(20);
  expectClose(summary.h3.letterSpacing, -0.14, 0.01);
  expect(summary.listGap).toBe(3);
  expect(summary.blockquote).toEqual({
    borderLeftWidth: 2,
    paddingVertical: 2,
    paddingLeft: 12,
  });
  expect(summary.classes).toEqual({
    paragraph: "mt-0 mb-2 last:mb-0",
    heading1: "mt-[10px] mb-1 first:mt-0",
    heading2: "mt-2 mb-1 first:mt-0",
    heading3: "mt-1 mb-0.5 first:mt-0",
    list: "mt-0 mb-2 last:mb-0",
    blockquote: "mt-0 mb-2 last:mb-0",
    codeBlock: "mt-0 mb-2 last:mb-0",
    table: "mt-0 mb-2 last:mb-0",
  });

  // Live desktop single-line Markdown leading: 14/22
  const singleLine = app.layout("id:single-line-md-wrap >> id:next-markdown")!;
  expectClose(singleLine.height, 22, 1);
  expect(app.spanStyle("text:Single line prose sample.").fontSize).toBe(14);
  expect(app.spanStyle("text:Single line prose sample.").lineHeight).toBe(22);

  // Live heading styles & tight tracking
  const h1Style = app.spanStyle("text:First Heading");
  expect(h1Style.fontSize).toBe(18);
  expect(h1Style.lineHeight).toBe(24);
  expectClose(h1Style.letterSpacing, -0.36, 0.02);

  const h2Style = app.spanStyle("text:Section Two");
  expect(h2Style.fontSize).toBe(16);
  expect(h2Style.lineHeight).toBe(21);
  expectClose(h2Style.letterSpacing, -0.24, 0.02);

  const h3Style = app.spanStyle("text:Sub-section");
  expect(h3Style.fontSize).toBe(14);
  expect(h3Style.lineHeight).toBe(20);
  expectClose(h3Style.letterSpacing, -0.14, 0.02);

  // Live 3:1 rhythm, first:mt-0, last:mb-0, list item gap, and blockquote spacing
  const root = app.layout("id:rich-md-wrap >> id:next-markdown")!;
  const h1 = app.layout("text:First Heading")!;
  const p1 = app.layout("text:Paragraph one short body line.")!;
  const p2 = app.layout("text:Paragraph two short body line.")!;
  const h2 = app.layout("text:Section Two")!;
  const item1 = app.layout("text:Item alpha")!;
  const item2 = app.layout("text:Item beta")!;
  const quote = app.layout("text:Quoted note line")!;
  const h3 = app.layout("text:Sub-section")!;
  const lastP = app.layout("text:Final paragraph line.")!;

  expectClose(h1.y - root.y, 0, 1);
  expectClose(p1.y - (h1.y + h1.height), 4, 1);
  expectClose(p2.y - (p1.y + p1.height), 8, 1);
  expectClose(h2.y - (p2.y + p2.height), 16, 1);
  expectClose(item1.y - (h2.y + h2.height), 4, 1);
  expectClose(item2.y - (item1.y + item1.height), 3, 1);
  expectClose(quote.y - (item2.y + item2.height), 10, 1);
  expectClose(h3.y - (quote.y + quote.height + 2), 12, 1);
  expectClose(lastP.y - (h3.y + h3.height), 2, 1);
  expectClose(root.y + root.height - (lastP.y + lastP.height), 0, 1);

  // Dividerless Settings proximity: 2px label->desc, 14px row->row, 0px divider
  const row1 = app.layout("id:set-row-1")!;
  const row2 = app.layout("id:set-row-2")!;
  const title1 = app.layout("text:Color mode")!;
  const desc1 = app.layout("text:Follow system, light, or dark appearance")!;
  const title2 = app.layout("text:Interface style")!;
  expectClose(row2.y - (row1.y + row1.height), 0, 1);
  expectClose(desc1.y - (title1.y + title1.height), 2, 1);
  expectClose(title2.y - (desc1.y + desc1.height), 14, 1);

  // Large title tight tracking (-0.02em)
  expectClose(app.spanStyle("text:Appearance").letterSpacing, -0.4, 0.02);
  expectClose(
    app.spanStyle("text:Large custom heading").letterSpacing,
    -0.36,
    0.02,
  );
});

test("Colorful Markdown renders 14/21 prose leading on phone width (< 600px)", async () => {
  const app = await open(fixture, { width: 390, height: 844 });
  await app.waitFor("id:single-line-md-wrap");

  const singleLine = app.layout("id:single-line-md-wrap >> id:next-markdown")!;
  expectClose(singleLine.height, 21, 1);
  expect(app.spanStyle("text:Single line prose sample.").fontSize).toBe(14);
  expect(app.spanStyle("text:Single line prose sample.").lineHeight).toBe(21);
});

test("Standard chat width caps prose around 68ch (680px) without regressing Wide mode", async () => {
  const app = await open(fixture, { width: 1800, height: 900 });
  await app.waitFor("id:mode-chat");
  await app.press("id:mode-chat");
  await app.waitFor("id:next-chat-stream-col");
  await app.waitFor("id:next-reply-answer");

  const colStandard = app.layout("id:next-chat-stream-col >> nth=0")!;
  expect(colStandard.width).toBe(1040);
  const proseStandard = app.layout(`text:${longProse}`)!;
  expect(proseStandard.width).toBeLessThanOrEqual(680);

  await app.press("id:set-width-wide");
  await app.waitUntil(
    () => (app.layout("id:next-chat-stream-col >> nth=0")?.width ?? 0) > 1040,
  );
  const proseWide = app.layout(`text:${longProse}`)!;
  expect(proseWide.width).toBeGreaterThan(1040);
});
