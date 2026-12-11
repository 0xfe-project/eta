import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-process.tsx";

test("NextProcessWindow renders live steps, collapse/expand, brief vs detailed modes, and full process modal", async () => {
  const app = await open(fixture, {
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
  await app.press("id:next-process-strip");
  await app.waitFor("id:next-process-modal");
  expect(app.texts()).toContain("Ada process");
  expect(app.texts()).toContain("read_file");
  expect(app.texts()).toContain("bash");

  // Expand tool args + output in modal
  await app.press("id:next-modal-tool-done-tool-1");
  await app.waitFor("text:export function NextMessageStream() {}");

  // Expand thinking in modal
  await app.press("id:next-modal-thinking-thinking");
  await app.waitFor("text:Looked at config.json.");

  await app.press("label:Close");
});
