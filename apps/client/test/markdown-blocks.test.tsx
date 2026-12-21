import type { RunBlock } from "@eta/client-contracts";
import { DOC_NODES } from "@eta/client-contracts/composer-doc";
import { TextView } from "nsh/base";
import { expect, open, test } from "nsh/test";
import {
  buildDiffDisplayRows,
  classifyJsonInput,
  computeStackedAreaSeries,
  ETA_MARKDOWN_EXTENSIONS,
  extractTabPanels,
  formatPlotValue,
  parseCardsSpec,
  parseDiffSpec,
  parseFenceMeta,
  parsePlotSpec,
  resolveCardColumns,
} from "../src/shared/markdown-blocks";
import {
  lineEnds,
  neededExtensions,
  readsDirectly,
  standIn,
  viewDocument,
  viewSource,
} from "../src/shared/markdown-view";
import { selectedText } from "../src/shared/selected-text";
import { widgetFrom } from "../src/shared/widget/widget-core";

const fixture = "./fixtures/markdown-blocks.tsx";

test("parseFenceMeta parses JSX-style attributes, numbers, booleans, flags, and unclosed quotes", () => {
  expect(
    parseFenceMeta(
      `type="bar" title='Latency \\"P95\\"' columns=3 stacked collapsed={true} limit={10}`,
    ),
  ).toEqual({
    type: "bar",
    title: 'Latency "P95"',
    columns: 3,
    stacked: true,
    collapsed: true,
    limit: 10,
  });
  expect(parseFenceMeta(`{type="donut" unit="%" stacked}`)).toEqual({
    type: "donut",
    unit: "%",
    stacked: true,
  });
  expect(parseFenceMeta(`title="Streaming`)).toEqual({
    title: "Streaming",
  });
});

test("classifyJsonInput distinguishes empty, valid, incomplete, and malformed JSON", () => {
  expect(classifyJsonInput("   ")).toBe("empty");
  expect(classifyJsonInput(`[{"a":1}]`)).toBe("valid");
  expect(classifyJsonInput(`[{"a":1},{"b":`)).toBe("incomplete");
  expect(classifyJsonInput(`[{"label":"P95","value":"120m`)).toBe("incomplete");
  expect(classifyJsonInput(`{foo: 1}`)).toBe("malformed");
  expect(classifyJsonInput(`{"a":1} trailing`)).toBe("malformed");
  expect(classifyJsonInput(`{"a": undefined}`)).toBe("malformed");
});

test("parsePlotSpec handles bar/line/area/pie/donut, CSV/TSV, progressive streaming, and errors", () => {
  const rows = parsePlotSpec(
    `type="bar" title="Latency" unit="ms" stacked`,
    `[{"day":"Mon","api":120,"worker":45},{"day":"Tue","api":98,"worker":39}]`,
  );
  expect(rows.status).toBe("ready");
  if (rows.status === "ready") {
    expect(rows.spec.type).toBe("bar");
    expect(rows.spec.stacked).toBe(true);
    expect(rows.spec.unit).toBe("ms");
    expect(rows.spec.series.map((s) => s.key)).toEqual(["api", "worker"]);
    expect(rows.spec.rows).toHaveLength(2);
    const stacked = computeStackedAreaSeries(rows.spec.rows, ["api", "worker"]);
    expect(stacked.worker?.[0]).toEqual({
      label: "Mon",
      x: 0,
      y0: 120,
      y1: 165,
    });
  }

  const donut = parsePlotSpec(
    `type="doughnut"`,
    `{"labels":["API","Jobs"],"series":[{"name":"share","data":[60,40]}]}`,
  );
  expect(donut.status).toBe("ready");
  if (donut.status === "ready") {
    expect(donut.spec.type).toBe("donut");
    expect(donut.spec.rows.map((r) => r.label)).toEqual(["API", "Jobs"]);
  }

  const csv = parsePlotSpec(
    `type="line" unit="%"`,
    `day,api,worker\nMon,12,8\nTue,15,9`,
  );
  expect(csv.status).toBe("ready");
  if (csv.status === "ready") {
    expect(csv.spec.rows).toHaveLength(2);
    expect(csv.spec.series.map((s) => s.key)).toEqual(["api", "worker"]);
  }

  const tsv = parsePlotSpec(`type="area"`, `day\tapi\nMon\t10\nTue\t20`);
  expect(tsv.status).toBe("ready");

  const streaming = parsePlotSpec(`type="bar"`, `[{"day":"Mon","api":`);
  expect(streaming.status).toBe("streaming");

  const progressive = parsePlotSpec(
    `type="bar"`,
    `[{"day":"Mon","api":10},{"day":"Tue"`,
  );
  expect(progressive.status).toBe("ready");
  if (progressive.status === "ready") {
    expect(progressive.spec.incomplete).toBe(true);
    expect(progressive.spec.rows).toHaveLength(1);
  }

  const malformed = parsePlotSpec(`type="bar"`, `{bad: true}`);
  expect(malformed.status).toBe("error");
  expect(formatPlotValue(1200, "ms")).toBe("1,200 ms");
  expect(formatPlotValue(12.5, "%")).toBe("12.5%");
});

test("parseDiffSpec parses unified diffs, hunkless diffs, context folding, and fallbacks", () => {
  const unified = parseDiffSpec(
    `collapsed`,
    [
      "--- a/src/demo.ts",
      "+++ b/src/demo.ts",
      "@@ -10,4 +10,5 @@ export function run()",
      " const a = 1;",
      " const b = 2;",
      "-const old = true;",
      "+const next = true;",
      "+const extra = 3;",
    ].join("\n"),
  );
  expect(unified.status).toBe("ready");
  if (unified.status === "ready") {
    expect(unified.spec.path).toBe("src/demo.ts");
    expect(unified.spec.collapsed).toBe(true);
    expect(unified.spec.additions).toBe(2);
    expect(unified.spec.deletions).toBe(1);
    expect(unified.spec.contextCount).toBe(2);
    const folded = buildDiffDisplayRows(unified.spec.lines, true);
    expect(folded.some((r) => r.kind === "collapsed" && r.count === 2)).toBe(
      true,
    );
  }

  const headerOnly = parseDiffSpec(undefined, "--- a/src/a.ts\n+++ b/src/a.ts");
  expect(headerOnly.status).toBe("fallback");
  if (headerOnly.status === "fallback")
    expect(headerOnly.incomplete).toBe(true);

  const plain = parseDiffSpec(`path="notes.txt"`, "just some plain text");
  expect(plain.status).toBe("fallback");
  if (plain.status === "fallback") {
    expect(plain.incomplete).toBe(false);
    expect(plain.path).toBe("notes.txt");
  }
});

test("parseCardsSpec handles metrics/cards JSON, streaming progress, errors, and responsive columns", () => {
  const ready = parseCardsSpec(
    `columns=3 title="KPIs"`,
    `[{"label":"Latency","value":"142 ms","delta":"-18%","tone":"good","prompt":"Inspect latency"}]`,
  );
  expect(ready.status).toBe("ready");
  if (ready.status === "ready") {
    expect(ready.spec.title).toBe("KPIs");
    expect(ready.spec.items[0]?.tone).toBe("positive");
    expect(ready.spec.items[0]?.prompt).toBe("Inspect latency");
  }

  const streaming = parseCardsSpec(
    `title="KPIs"`,
    `[{"label":"Latency","value":"142 ms","tone":"positive"},{"label":"Err`,
  );
  expect(streaming.status).toBe("ready");
  if (streaming.status === "ready") {
    expect(streaming.spec.incomplete).toBe(true);
    expect(streaming.spec.items).toHaveLength(1);
  }

  expect(parseCardsSpec(undefined, `[{"label":"Latency"`).status).toBe(
    "streaming",
  );
  expect(parseCardsSpec(undefined, `{invalid: 1}`).status).toBe("error");
  expect(resolveCardColumns(3, 3, true)).toBe(1);
  expect(resolveCardColumns(undefined, 2, false)).toBe(2);
  expect(resolveCardColumns(3, 3, false)).toBe(3);
});

test("neededExtensions, readsDirectly, markLineEnds, and selectedText support custom blocks and :::tabs", () => {
  expect(neededExtensions(ETA_MARKDOWN_EXTENSIONS, [], "Plain prose")).toEqual(
    [],
  );
  const matched = neededExtensions(
    ETA_MARKDOWN_EXTENSIONS,
    [],
    "```plot\n[]\n```\n:::tabs\n:::tab[A]\nhi\n:::\n:::",
  );
  expect(matched.map((e) => e.name)).toEqual(["etaPlot", "etaTabs", "etaTab"]);

  const md = [
    "Intro with @Ada.",
    "",
    "```metrics",
    `[{"label":"Pass","value":"100%","delta":"+2%"}]`,
    "```",
    "",
    ":::tabs",
    ":::tab[Overview]",
    "Nested note for @Ada.",
    ":::",
    ":::",
  ].join("\n");
  const { markdown, stands } = viewSource({
    text: md,
    mentions: [{ id: "ada", label: "Ada" }],
  });
  expect(readsDirectly(markdown, stands)).toBe(false);
  const doc = viewDocument(
    TextView.parse(markdown, { html: false }, [
      lineEnds,
      standIn(DOC_NODES.mention),
      ...ETA_MARKDOWN_EXTENSIONS,
    ]),
    stands,
  );
  const tabsNode = doc.blocks.find(
    (b) => b.type === "custom" && b.name === "etaTabs",
  );
  expect(tabsNode?.type).toBe("custom");
  if (tabsNode?.type === "custom") {
    const panels = extractTabPanels(tabsNode.children);
    expect(panels).toHaveLength(1);
    expect(panels[0]?.label).toBe("Overview");
  }
  const quoted = selectedText("Intro with . Nested note for", doc);
  expect(quoted).toContain("Pass: 100% (+2%)");
  expect(quoted).toContain("@Ada");
  expect(quoted).not.toContain('[{"label"');
});

test("widgetFrom renders both show_html and historical show_widget blocks", () => {
  const showHtml: RunBlock = {
    type: "tool",
    id: "t-html",
    name: "show_html",
    status: "completed",
    input: undefined,
    details: { title: "Diagram", widget_code: "<svg></svg>" },
  };
  const legacy: RunBlock = {
    type: "tool",
    id: "t-legacy",
    name: "show_widget",
    status: "completed",
    input: undefined,
    details: { title: "Old chart", widget_code: "<div>ok</div>" },
  };
  const running: RunBlock = {
    type: "tool",
    id: "t-run",
    name: "show_html",
    status: "running",
    input: { title: "Live", widget_code: "<div>stream" },
  };
  expect(widgetFrom(showHtml)).toEqual({
    id: "t-html",
    title: "Diagram",
    code: "<svg></svg>",
    streaming: false,
  });
  expect(widgetFrom(legacy)?.title).toBe("Old chart");
  expect(widgetFrom(running)?.streaming).toBe(true);
});

test("Next UI and Legacy UI render plot, diff, metrics, :::tabs with parity and onDraft", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 1280,
    height: 1600,
    locale: "en-US",
  });

  // Both Next and Legacy mount native plot, diff, metrics, and tabs blocks.
  expect(app.shows("id:next-cards-block")).toBe(true);
  expect(app.shows("id:legacy-cards-block")).toBe(true);
  expect(app.shows("id:next-plot-block")).toBe(true);
  expect(app.shows("id:legacy-plot-block")).toBe(true);
  expect(app.shows("id:next-diff-block")).toBe(true);
  expect(app.shows("id:legacy-diff-block")).toBe(true);
  expect(app.shows("id:next-tabs-block")).toBe(true);
  expect(app.shows("id:legacy-tabs-block")).toBe(true);

  // Metrics card prompt button invokes onDraft.
  await app.press("id:next-card-prompt-btn >> nth=0");
  expect(
    app.shows(
      "text:drafted:Break down the P95 latency improvement by endpoint",
    ),
  ).toBe(true);

  // Toggle Diff context collapse -> collapsed unchanged lines rows appear, toggle expands back.
  await app.press("id:next-diff-context-toggle");
  await app.waitUntil(() => app.count("id:next-diff-collapsed-row") === 2);
  await app.press("id:next-diff-context-toggle");
  await app.waitUntil(() => app.count("id:next-diff-collapsed-row") === 0);

  // Toggle Plot series visibility pill on Next plot.
  await app.press("id:next-plot-series-api >> nth=0");
  expect(app.shows("id:next-plot-series-api >> nth=0")).toBe(true);

  // Legacy Diff context toggle and Card prompt button work identically.
  await app.press("id:legacy-diff-context-toggle");
  await app.waitFor("id:legacy-diff-collapsed-row");
  await app.press("id:legacy-card-prompt-btn >> nth=0");
  expect(
    app.shows(
      "text:drafted:Break down the P95 latency improvement by endpoint",
    ),
  ).toBe(true);

  // Switching to Tab 2 ("Chart") renders nested plot inside :::tabs in Next UI.
  await app.press("id:next-tabs-control >> label:Chart");
  await app.waitFor("text:Nested Trend");

  // Streaming auto-close preserves selected tab while more tokens arrive in both Next and Legacy.
  await app.press("id:fixture-mode-stream");
  await app.waitFor("id:next-tabs-block");
  await app.press("id:next-tabs-control >> label:Details");
  await app.press("id:legacy-tab-1");
  await app.waitFor("text:First detail line.");

  await app.press("id:fixture-stream-append");
  await app.waitFor(
    "text:First detail line.\nSecond detail line streamed later.",
  );
  await app.waitFor("text:Trailing prose streamed after tabs.");
  await app.waitFor("text:Streaming Metrics");

  // Unclosed plot/diff fences show calm streaming placeholder / fallback cleanly.
  await app.press("id:fixture-mode-unclosed-plot");
  await app.waitFor("id:next-plot-streaming");
  await app.waitFor("id:legacy-plot-streaming");
  await app.press("id:fixture-mode-unclosed-diff");
  await app.waitFor("id:next-diff-fallback");
  await app.waitFor("id:legacy-diff-fallback");
});
