import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-text-selection-policy.tsx";

interface ProbeRow {
  testID?: string;
  text: string;
  selectable: boolean;
  userSelect: "text" | "none";
}

function readProbe(app: Awaited<ReturnType<typeof open>>): ProbeRow[] {
  const raw = app.texts().find((t) => t.startsWith("probe:"));
  return raw ? (JSON.parse(raw.slice("probe:".length)) as ProbeRow[]) : [];
}

function readCounters(app: Awaited<ReturnType<typeof open>>) {
  const raw = app.texts().find((t) => t.startsWith("counters:"));
  return raw
    ? (JSON.parse(raw.slice("counters:".length)) as {
        fileMenuCount: number;
        outerCtxCount: number;
        setButtonClicks: number;
      })
    : { fileMenuCount: 0, outerCtxCount: 0, setButtonClicks: 0 };
}

function byText(rows: ProbeRow[], text: string) {
  return rows.find((r) => r.text === text);
}

function byId(rows: ProbeRow[], testID: string) {
  return rows.find((r) => r.testID === testID);
}

test("read-only content text defaults to selectable while chrome stays non-selectable across core surfaces", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 900,
    locale: "en-US",
    platform: "macos",
  });

  await app.waitUntil(() => Boolean(byText(readProbe(app), "Reject")));
  const rows = readProbe(app);

  // Settings & Diagnostics
  expect(byText(rows, "Settings Read-Only Section")?.userSelect).toBe("text");
  expect(byText(rows, "Settings Info Title")?.userSelect).toBe("text");
  expect(byText(rows, "Settings info description text")?.userSelect).toBe(
    "text",
  );
  expect(byText(rows, "Log summary row message text")?.userSelect).toBe("text");
  expect(byText(rows, "Run Check")?.userSelect).toBe("none");

  // Chrome controls: SegControl, NextSelect trigger, NextFileTreeRow
  expect(byText(rows, "BoardTab")?.userSelect).toBe("none");
  expect(byText(rows, "ListTab")?.userSelect).toBe("none");
  expect(byText(rows, "AlphaChoice")?.userSelect).toBe("none");
  expect(byText(rows, "README.md")?.userSelect).toBe("none");

  // Disclosure trigger vs body
  expect(byText(rows, "DisclosureTriggerLabel")?.userSelect).toBe("none");
  expect(byId(rows, "policy-disc-body")?.userSelect).toBe("text");

  // Plugin preview body
  expect(byText(rows, "PluginPreviewName")?.userSelect).toBe("text");
  expect(
    byText(rows, "Plugin preview description selectable")?.userSelect,
  ).toBe("text");

  // Automation PipelineSpine: step toggle button vs expanded preview/command/error
  expect(byText(rows, "Verify build output")?.userSelect).toBe("none");
  expect(byText(rows, "bun run typecheck")?.userSelect).toBe("text");
  expect(
    byText(rows, "Step preview text selectable for copy")?.userSelect,
  ).toBe("text");
  expect(byText(rows, "Diagnostic failure detail text")?.userSelect).toBe(
    "text",
  );

  // Decision / approval card (description renders via <NextMarkdown selectable />)
  expect(byText(rows, "Captain proposal")?.userSelect).toBe("text");
  expect(byText(rows, "task update")?.userSelect).toBe("text");
  expect(byText(rows, "Pending")?.userSelect).toBe("text");
  expect(byText(rows, "Approve")?.userSelect).toBe("none");
  expect(byText(rows, "Reject")?.userSelect).toBe("none");

  // Verify custom onContextMenu still fires on NextFileTreeRow and SetButton click works
  await app.press("id:policy-set-button");
  await app.rightClick("id:policy-file-row");
  expect(readCounters(app)).toEqual({
    fileMenuCount: 1,
    outerCtxCount: 0,
    setButtonClicks: 1,
  });

  // Verify expandable NextLogRow still expands cleanly and reveals selectable detail/JSON
  await app.press("id:next-diagnostics-log-row-42");
  await app.waitUntil(() =>
    Boolean(
      byText(readProbe(app), "Expanded diagnostic detail line for copying"),
    ),
  );
  expect(
    byText(readProbe(app), "Expanded diagnostic detail line for copying")
      ?.userSelect,
  ).toBe("text");

  // Verify NextSelect options stay non-selectable when opened
  await app.press("id:policy-select");
  await app.waitUntil(() => Boolean(byText(readProbe(app), "BetaChoice")));
  expect(byText(readProbe(app), "BetaChoice")?.userSelect).toBe("none");
  await app.press("text:BetaChoice");

  // Verify Popover opened from chrome trigger resets body back to selectable
  await app.press("id:policy-popover-trigger");
  await app.waitFor("id:policy-popover-body");
  expect(byId(readProbe(app), "policy-popover-trigger-text")?.userSelect).toBe(
    "none",
  );
  expect(byId(readProbe(app), "policy-popover-body")?.userSelect).toBe("text");
  await app.press("id:policy-popover-trigger");

  // Verify Next Modal opened from chrome resets title/body to selectable while footer stays none
  await app.press("id:policy-open-modal-btn");
  await app.waitFor("id:policy-modal");
  const modalRows = readProbe(app);
  expect(byText(modalRows, "ModalFromChromeTitle")?.userSelect).toBe("text");
  expect(byId(modalRows, "policy-modal-body")?.userSelect).toBe("text");
  expect(byId(modalRows, "policy-modal-footer-btn")?.userSelect).toBe("none");
  await app.press("id:policy-modal-footer-btn");
  await app.waitFor("id:policy-modal", { state: "gone" });

  // Task detail pane: title & #number selectable, Open action non-selectable
  await app.press("id:show-task");
  await app.waitUntil(() =>
    Boolean(byText(readProbe(app), "Selectable task headline")),
  );
  const taskRows = readProbe(app);
  expect(byText(taskRows, "Selectable task headline")?.userSelect).toBe("text");
  expect(byText(taskRows, "#1783")?.userSelect).toBe("text");
  expect(byText(taskRows, "Open")?.userSelect).toBe("none");

  // Inbox preview summary & choice option
  await app.press("id:show-inbox");
  await app.waitUntil(() =>
    Boolean(byText(readProbe(app), "Inbox preview summary text")),
  );
  const inboxRows = readProbe(app);
  expect(byText(inboxRows, "Inbox preview summary text")?.userSelect).toBe(
    "text",
  );
  expect(byText(inboxRows, "InboxOptionChoice")?.userSelect).toBe("none");

  // Minimalist primitives & Legacy Modal opened from ChromeText
  await app.press("id:show-legacy");
  await app.waitUntil(() =>
    Boolean(byId(readProbe(app), "legacy-content-label")),
  );
  const legacyRows = readProbe(app);
  expect(byId(legacyRows, "legacy-content-label")?.userSelect).toBe("text");
  expect(byText(legacyRows, "LegacyActionButton")?.userSelect).toBe("none");
  expect(byText(legacyRows, "LegacyTabOne")?.userSelect).toBe("none");
  expect(byText(legacyRows, "LegacyTabTwo")?.userSelect).toBe("none");

  await app.press("id:legacy-open-modal-btn");
  await app.waitFor("id:legacy-modal-body");
  expect(byId(readProbe(app), "legacy-modal-body")?.userSelect).toBe("text");
});
