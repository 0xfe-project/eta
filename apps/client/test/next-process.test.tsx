import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-process.tsx";

test("NextProcessWindow renders live steps, collapse/expand, brief vs detailed modes, and full process modal", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1100,
    height: 820,
    locale: "en-US",
  });

  // 1. Live process window shows step count, running/done/failed indicators, and intermediate text
  expect(app.shows("id:next-process-window")).toBe(true);
  expect(app.texts()).toContain("Process · 5 steps");
  expect(app.texts()).toContain("Reading the config first.");
  expect(app.shows("id:next-step-check")).toBe(true);
  expect(app.shows("id:next-step-failed")).toBe(true);
  expect(app.shows("id:next-step-spinner")).toBe(true);

  // Standard mode: thinking starts folded
  expect(app.texts()).not.toContain("Checking config.json for keys.");

  // Expand thinking block in live window
  await app.press("label:Thinking");
  await app.waitFor("text:Checking config.json for keys.");

  // Expand tool output in live window
  await app.press("text:read · config.json");
  await app.waitFor('text:{"ok":true}');

  // 2. Collapse & expand live process window
  await app.press("id:next-process-window >> label:Thinking process");
  expect(app.texts()).not.toContain("Reading the config first.");
  await app.press("id:next-process-window >> label:Thinking process");
  await app.waitFor("text:Reading the config first.");

  // 3. Switch to detailed mode
  await app.press("id:mode-detailed");

  // 4. Switch to brief mode: live window shows only intermediate text + tally, no tool rows
  await app.press("id:mode-brief");
  expect(app.shows("id:next-step-spinner")).toBe(false);
  expect(app.texts()).toContain("Reading the config first.");
  expect(app.texts()).not.toContain("read · config.json");

  // Switch back to standard
  await app.press("id:mode-standard");
  await app.waitFor("id:next-step-spinner");

  // 5. View more opens full Process Detail Modal for live reply
  await app.press("id:next-process-view-more");
  await app.waitFor("id:next-process-modal");
  expect(app.texts()).toContain("Ada process");
  expect(app.shows("id:next-process-timing")).toBe(true);
  await app.press("label:Close");
  await new Promise((r) => setTimeout(r, 250));
  expect(app.shows("id:next-process-modal")).toBe(false);

  // 6. Completed process strip opens full Process Detail Modal with expandable tool args & output
  await app.press("id:next-process-strip >> nth=0");
  await app.waitFor("id:next-process-modal");
  const collapsedBox = app.layout("id:next-process-modal")!;
  expect(collapsedBox.width).toBe(960);
  expect(collapsedBox.height).toBe(772);
  expect(app.texts()).toContain("Ada process");
  expect(app.texts()).toContain("read_file");
  expect(app.texts()).toContain("bash");

  // Trajectory steps render in a single continuous hairline-divided container with zero vertical gap
  expect(app.shows("id:next-process-steps")).toBe(true);
  const stepThinking = app.layout("id:next-modal-step-thinking")!;
  const stepTool1 = app.layout("id:next-modal-step-done-tool-1")!;
  const stepTool2 = app.layout("id:next-modal-step-done-tool-2")!;
  const stepAnswer = app.layout("id:next-modal-step-answer")!;
  expect(stepTool1.y - (stepThinking.y + stepThinking.height)).toBe(0);
  expect(stepTool2.y - (stepTool1.y + stepTool1.height)).toBe(0);
  expect(stepAnswer.y - (stepTool2.y + stepTool2.height)).toBe(0);
  const tool1Header = app.layout("id:next-modal-tool-done-tool-1")!;
  const tool2Header = app.layout("id:next-modal-tool-done-tool-2")!;
  expect(tool2Header.y - (tool1Header.y + tool1Header.height)).toBe(1);

  // Expand tool args + output in modal
  await app.press("id:next-modal-tool-done-tool-1");
  await app.waitFor("text:export function NextMessageStream() {}");

  // Expand thinking in modal
  await app.press("id:next-modal-thinking-thinking");
  await app.waitFor("text:Looked at config.json.");

  const expandedThinking = app.layout("id:next-modal-step-thinking")!;
  const expandedTool1 = app.layout("id:next-modal-step-done-tool-1")!;
  const expandedTool2 = app.layout("id:next-modal-step-done-tool-2")!;
  const expandedAnswer = app.layout("id:next-modal-step-answer")!;
  expect(expandedTool1.y - (expandedThinking.y + expandedThinking.height)).toBe(
    0,
  );
  expect(expandedTool2.y - (expandedTool1.y + expandedTool1.height)).toBe(0);
  expect(expandedAnswer.y - (expandedTool2.y + expandedTool2.height)).toBe(0);

  const expandedBox = app.layout("id:next-process-modal")!;
  expect(expandedBox.width).toBe(960);
  expect(expandedBox.height).toBe(772);

  await app.press("label:Close");
});

test("NextProcessModal maintains fixed desktop RunPanel dimensions across 1-step, 20-step, and expanded states", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  // 1-step completed process modal
  await app.press("id:next-process-strip >> nth=1");
  await app.waitFor("id:next-process-modal");
  await app.waitFor("id:next-modal-tool-short-tool-1");
  const shortBox = app.layout("id:next-process-modal")!;
  expect(shortBox.width).toBe(960);
  expect(shortBox.height).toBe(700);

  await app.press("id:next-modal-tool-short-tool-1");
  await app.waitFor("text:# eta");
  const shortExpandedBox = app.layout("id:next-process-modal")!;
  expect(shortExpandedBox.width).toBe(960);
  expect(shortExpandedBox.height).toBe(700);

  await app.press("label:Close");
  await new Promise((r) => setTimeout(r, 250));
  expect(app.shows("id:next-process-modal")).toBe(false);

  // 20-step completed process modal
  await app.press("id:next-process-strip >> nth=2");
  await app.waitFor("id:next-process-modal");
  await app.waitFor("id:next-modal-tool-long-tool-1");
  const longBox = app.layout("id:next-process-modal")!;
  expect(longBox.width).toBe(960);
  expect(longBox.height).toBe(700);
  const longStep1 = app.layout("id:next-modal-step-long-tool-1")!;
  const longStep2 = app.layout("id:next-modal-step-long-tool-2")!;
  expect(longStep2.y - (longStep1.y + longStep1.height)).toBe(0);

  await app.press("id:next-modal-tool-long-tool-1");
  await app.waitFor("text:export const step1 = 1;");
  const longExpandedBox = app.layout("id:next-process-modal")!;
  expect(longExpandedBox.width).toBe(960);
  expect(longExpandedBox.height).toBe(700);

  await app.press("label:Close");
});
