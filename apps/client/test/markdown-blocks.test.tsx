import type { RunBlock } from "@eta/client-contracts";
import { DOC_NODES } from "@eta/client-contracts/composer-doc";
import { TextView } from "nsh/base";
import { expect, open, test } from "nsh/test";
import {
  computeNicePlotDomain,
  computeStackedAreaSeries,
  ETA_MARKDOWN_EXTENSIONS,
  extractTabPanels,
  formatPlotValue,
  parseCardsSpec,
  parseFenceMeta,
  parsePlotSpec,
  parseStreamingJson,
  prepareDiffPatch,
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
  expect(parseFenceMeta(`title="foo\\`)).toEqual({
    title: "foo",
  });
  expect(parseFenceMeta(`{a=1} {b=2}`)).toEqual({
    a: 1,
    b: 2,
  });
});

test("parseStreamingJson uses partial-json while rejecting malformed JSON", () => {
  expect(parseStreamingJson("   ").status).toBe("empty");
  expect(parseStreamingJson(`[{"a":1}]`)).toEqual({
    status: "complete",
    value: [{ a: 1 }],
  });
  expect(
    parseStreamingJson(`[{"a":1},{"b":`, { completeObjectsInArray: true }),
  ).toEqual({
    status: "partial",
    value: [{ a: 1 }],
  });
  expect(
    parseStreamingJson(
      `{"x":["Mon","Tue"],"series":[{"name":"api","values":[10,2`,
      { completeObjectsInArray: false },
    ),
  ).toEqual({
    status: "partial",
    value: { x: ["Mon", "Tue"], series: [{ name: "api", values: [10, 2] }] },
  });
  expect(
    parseStreamingJson(`[1, 2,`, { completeObjectsInArray: true }),
  ).toEqual({
    status: "partial",
    value: [1, 2],
  });
  expect(
    parseStreamingJson(`[{"label":"P95","value":"120m`, {
      completeObjectsInArray: true,
    }).status,
  ).toBe("incomplete");
  expect(parseStreamingJson(`{foo: 1}`).status).toBe("error");
  expect(parseStreamingJson(`{"a":1} trailing`).status).toBe("error");
  expect(parseStreamingJson(`[1, 2,]`).status).toBe("error");
  expect(parseStreamingJson(`{"a": undefined}`).status).toBe("error");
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

  const xSeries = parsePlotSpec(
    `type="line"`,
    `{"x":["Mon","Tue"],"series":[{"name":"api","values":[10,20]}]}`,
  );
  expect(xSeries.status).toBe("ready");
  if (xSeries.status === "ready") {
    expect(xSeries.spec.rows.map((r) => r.label)).toEqual(["Mon", "Tue"]);
    expect(xSeries.spec.series.map((s) => s.key)).toEqual(["api"]);
  }

  const csv = parsePlotSpec(
    `type="line" unit="%"`,
    `day,api,worker\n"Mon, Q1",12,8\n"Tue ""Q2""",15,9`,
  );
  expect(csv.status).toBe("ready");
  if (csv.status === "ready") {
    expect(csv.spec.rows).toHaveLength(2);
    expect(csv.spec.rows[0]?.label).toBe("Mon, Q1");
    expect(csv.spec.rows[1]?.label).toBe('Tue "Q2"');
    expect(csv.spec.series.map((s) => s.key)).toEqual(["api", "worker"]);
  }

  const csvStreaming = parsePlotSpec(
    `type="line"`,
    `day,api,worker\nMon,12,8\nTue,15`,
  );
  expect(csvStreaming.status).toBe("ready");
  if (csvStreaming.status === "ready") {
    expect(csvStreaming.spec.incomplete).toBe(true);
    expect(csvStreaming.spec.rows).toHaveLength(1);
  }

  const ndjson = parsePlotSpec(
    `type="bar"`,
    `{"day":"Mon","api":10}\n{"day":"Tue","api":20}`,
  );
  expect(ndjson.status).toBe("ready");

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

  expect(computeNicePlotDomain(0, 0)).toEqual([0, 1]);
  expect(computeNicePlotDomain(0, 120)).toEqual([0, 160]);
  expect(computeNicePlotDomain(100, 100)).toEqual([0, 160]);
  const neg = computeNicePlotDomain(-20, 80);
  expect(neg[0]).toBeLessThan(-20);
  expect(neg[1]).toBeGreaterThan(80);
});

test("prepareDiffPatch normalizes single/multi-file patches, streaming hunks, hunkless snippets, and fallbacks", () => {
  const unified = prepareDiffPatch(
    `collapsed layout="split"`,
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
  expect(unified.path).toBe("src/demo.ts");
  expect(unified.collapsed).toBe(true);
  expect(unified.layout).toBe("split");
  expect(unified.hasFileHeaders).toBe(true);
  expect(unified.fileCount).toBe(1);
  expect(unified.patch).toContain("@@ -10,3 +10,4 @@ export function run()");
  expect(unified.files).toHaveLength(1);
  expect(unified.files[0]?.oldValue).toBeUndefined();
  expect(unified.files[0]?.clipLeadingEmptySeparator).toBe(false);
  expect(unified.files[0]?.added).toBe(2);
  expect(unified.files[0]?.deleted).toBe(1);

  const lineOneClean = prepareDiffPatch(
    `path="src/app.ts"`,
    [
      "--- a/src/app.ts",
      "+++ b/src/app.ts",
      "@@ -1,4 +1,4 @@",
      " const a = 1;",
      '-const mode = "legacy";',
      '+const mode = "native";',
      " export { a, mode };",
    ].join("\n"),
  );
  expect(lineOneClean.files).toHaveLength(1);
  expect(lineOneClean.files[0]?.oldValue).toBe(
    'const a = 1;\nconst mode = "legacy";\nexport { a, mode };\n',
  );
  expect(lineOneClean.files[0]?.newValue).toBe(
    'const a = 1;\nconst mode = "native";\nexport { a, mode };\n',
  );
  expect(lineOneClean.files[0]?.clipLeadingEmptySeparator).toBe(false);

  const offsetNoSuffix = prepareDiffPatch(
    `path="src/offset.ts"`,
    [
      "@@ -10,2 +10,3 @@",
      " const a = 1;",
      "+const b = 2;",
      " export { a };",
      "@@ -40,1 +41,2 @@",
      " const c = 3;",
      "+const d = 4;",
    ].join("\n"),
  );
  expect(offsetNoSuffix.files[0]?.oldValue).toBeUndefined();
  expect(offsetNoSuffix.files[0]?.clipLeadingEmptySeparator).toBe(true);
  expect(offsetNoSuffix.files[0]?.patch).toContain(
    "@@ -40,1 +41,2 @@ @@ -40,1 +41,2 @@",
  );

  const multiFile = prepareDiffPatch(
    undefined,
    [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,1 +1,1 @@",
      "-const a = 1;",
      "+const a = 2;",
      "diff --git a/src/b.ts b/src/b.ts",
      "--- a/src/b.ts",
      "+++ b/src/b.ts",
      "@@ -1,1 +1,1 @@",
      "-const b = 1;",
      "+const b = 2;",
    ].join("\n"),
  );
  expect(multiFile.fileCount).toBe(2);
  expect(multiFile.hasFileHeaders).toBe(true);
  expect(multiFile.patch).toBeDefined();
  expect(multiFile.files).toHaveLength(2);
  expect(multiFile.files.map((f) => f.path)).toEqual(["src/a.ts", "src/b.ts"]);
  expect(multiFile.files[0]?.oldValue).toBe("const a = 1;\n");
  expect(multiFile.files[1]?.newValue).toBe("const b = 2;\n");

  const streamingHunk = prepareDiffPatch(
    `path="src/stream.ts"`,
    "@@ -1,5 +1,6 @@\n const a = 1;\n+const b = 2;",
  );
  expect(streamingHunk.patch).toContain("--- a/src/stream.ts");
  expect(streamingHunk.patch).toContain("@@ -1,1 +1,2 @@");
  expect(streamingHunk.files[0]?.oldValue).toBe("const a = 1;\n");
  expect(streamingHunk.files[0]?.newValue).toBe("const a = 1;\nconst b = 2;\n");

  const hunkless = prepareDiffPatch(
    `path="src/snippet.ts"`,
    "-const oldVal = 1;\n+const newVal = 2;",
  );
  expect(hunkless.patch).toContain("--- a/src/snippet.ts");
  expect(hunkless.patch).toContain("@@ -1,1 +1,1 @@");
  expect(hunkless.files[0]?.oldValue).toBe("const oldVal = 1;\n");
  expect(hunkless.files[0]?.newValue).toBe("const newVal = 2;\n");

  const headerOnly = prepareDiffPatch(
    undefined,
    "--- a/src/a.ts\n+++ b/src/a.ts",
  );
  expect(headerOnly.patch).toBeUndefined();
  expect(headerOnly.files).toEqual([]);
  expect(headerOnly.path).toBe("src/a.ts");

  const plain = prepareDiffPatch(`path="notes.txt"`, "just some plain text");
  expect(plain.patch).toBeUndefined();
  expect(plain.files).toEqual([]);
  expect(plain.path).toBe("notes.txt");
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

test("Antigravity cards need a completed Eta gateway result, not the input preview", () => {
  const input = {
    ServerName: "eta",
    ToolName: "show_html",
    Arguments: '{"widget_code":"<button…',
  };
  const details = { title: "Choose", widget_code: "<button>Choose</button>" };
  const block: RunBlock = {
    type: "tool",
    id: "gateway",
    name: "call_mcp_tool",
    status: "completed",
    input,
    details,
  };
  expect(widgetFrom(block)?.code).toBe(details.widget_code);
  expect(widgetFrom({ ...block, name: "mcp_eta_show_html" })?.code).toBe(
    details.widget_code,
  );
  expect(widgetFrom({ ...block, details: undefined })).toBeUndefined();
  expect(widgetFrom({ ...block, status: "failed" })).toBeUndefined();
  expect(
    widgetFrom({
      ...block,
      status: "running",
      input: { ...input, ...details },
    }),
  ).toBeUndefined();
  expect(
    widgetFrom({ ...block, input: { ...input, ServerName: "other" } }),
  ).toBeUndefined();
  expect(
    widgetFrom({ ...block, input: { ...input, ToolName: "other" } }),
  ).toBeUndefined();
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

  // Both Next and Legacy mount native plot, DiffView, metrics, and tabs blocks.
  expect(app.shows("id:next-cards-block")).toBe(true);
  expect(app.shows("id:legacy-cards-block")).toBe(true);
  expect(app.shows("id:next-plot-block")).toBe(true);
  expect(app.shows("id:legacy-plot-block")).toBe(true);
  expect(app.shows("id:next-diff-block")).toBe(true);
  expect(app.shows("id:legacy-diff-block")).toBe(true);
  expect(app.shows("id:next-diff-view")).toBe(true);
  expect(app.shows("id:legacy-diff-view")).toBe(true);
  expect(app.shows("id:next-tabs-block")).toBe(true);
  expect(app.shows("id:legacy-tabs-block")).toBe(true);

  // Native DiffView reports +2 / −1 stats via onStatsChange.
  await app.waitFor("text:+2");
  await app.waitFor("text:−1");

  // Metrics card prompt button invokes onDraft.
  await app.press("id:next-card-prompt-btn >> nth=0");
  expect(
    app.shows(
      "text:drafted:Break down the P95 latency improvement by endpoint",
    ),
  ).toBe(true);

  // Toggle Diff layout (Unified -> Split -> Unified) and collapse/expand body on Next.
  await app.press("id:next-diff-layout-toggle");
  await app.waitFor("id:next-diff-layout-toggle >> text:Unified");
  await app.press("id:next-diff-layout-toggle");
  await app.waitFor("id:next-diff-layout-toggle >> text:Split");
  await app.press("id:next-diff-collapse-toggle");
  await app.waitUntil(() => !app.shows("id:next-diff-body"));
  await app.press("id:next-diff-collapse-toggle");
  await app.waitFor("id:next-diff-body");

  // Toggle Plot series visibility pill on Next plot.
  await app.press("id:next-plot-series-api >> nth=0");
  expect(app.shows("id:next-plot-series-api >> nth=0")).toBe(true);

  // Legacy Diff collapse toggle and Card prompt button work identically.
  await app.press("id:legacy-diff-collapse-toggle");
  await app.waitUntil(() => !app.shows("id:legacy-diff-body"));
  await app.press("id:legacy-diff-collapse-toggle");
  await app.waitFor("id:legacy-diff-body");
  await app.press("id:legacy-card-prompt-btn >> nth=0");
  expect(
    app.shows(
      "text:drafted:Break down the P95 latency improvement by endpoint",
    ),
  ).toBe(true);

  // Switching across :::tabs compositions renders diff, plot, metrics, and table cleanly in both Next and Legacy.
  await app.press("id:next-tabs-control >> label:Diff");
  await app.waitFor("text:apps/client/src/nested.ts");
  await app.press("id:next-tabs-control >> label:Chart");
  await app.waitFor("text:Nested Trend");
  await app.press("id:next-tabs-control >> label:Metrics");
  await app.waitFor("text:Nested KPI");
  await app.press("id:next-tabs-control >> label:Table");
  await app.waitFor("text:Worker");

  await app.press("id:legacy-tab-1");
  await app.waitFor("text:apps/client/src/nested.ts");
  await app.press("id:legacy-tab-3");
  await app.waitFor("text:Nested KPI");

  // Multi-file diff renders separate native DiffView instances for each file.
  await app.press("id:fixture-mode-multi-diff");
  await app.waitFor("id:next-diff-view-1");
  expect(app.shows("id:next-diff-view")).toBe(true);
  expect(app.shows("id:next-diff-view-1")).toBe(true);
  expect(app.shows("id:legacy-diff-view")).toBe(true);
  expect(app.shows("id:legacy-diff-view-1")).toBe(true);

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
