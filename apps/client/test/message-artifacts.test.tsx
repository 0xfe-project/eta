import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/message-artifacts.tsx";

const stepCounts = (app: App, words: string) =>
  app.texts().filter((text) => text.toLowerCase() === words.toLowerCase())
    .length;

test("renders artifact cards and widgets for esmrun/esmrunandkeep without inflating step count", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 1200,
    locale: "en-US",
    clock: {},
  });

  // esmrun and esmrunandkeep replies render their ArtifactRow cards and open on press.
  expect(app.shows("label:Report · Version 2")).toBe(true);
  expect(app.shows("label:Module Output · Version 2")).toBe(true);
  await app.press("label:Report · Version 2");
  expect(app.shows("text:opened:a1@2")).toBe(true);
  await app.press("label:Module Output · Version 2");
  expect(app.shows("text:opened:a2@2")).toBe(true);
  await app.press("label:Move a2");
  expect(app.shows("label:Module Output · Version 2")).toBe(false);

  // Nested realm calls inside esmrun must not inflate the process step count (1 step each for the 3 esmrun replies).
  expect(stepCounts(app, "1 step")).toBe(3);
  expect(stepCounts(app, "2 steps")).toBe(0);
  expect(stepCounts(app, "3 steps")).toBe(0);

  // Nested show_widget inside esmrun renders below the reply.
  expect(app.shows("label:Sales chart")).toBe(true);
  await app.clock!.runFor(350);
  expect(app.shows("label:Drawing Sales chart…")).toBe(true);

  // Deleting an artifact from host.artifacts() flips its card to the deleted placeholder.
  await app.press("label:Delete a1");
  expect(app.shows("label:Report · Version 2")).toBe(false);
  expect(app.shows("text:This artifact was deleted")).toBe(true);
});

test("renders artifact cards below task_result summaries and deduplicates merged refs", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 1200,
    locale: "en-US",
  });

  // task_result message renders its ArtifactRow below the summary and invokes onArtifact on press.
  expect(app.shows("label:Task Spec · Version 2")).toBe(true);
  await app.press("label:Task Spec · Version 2");
  expect(app.shows("text:opened:a3@2")).toBe(true);
  // A task submission is a receipt for the exact version, even if its artifact has since advanced.
  await app.press("label:Open artifact “Task Spec · Version 1”");
  expect(app.shows("text:opened:a3@1")).toBe(true);

  // A message with matching refs in both esmrun details.calls and data.artifacts renders once.
  expect(app.count("label:Merged Report · Version 1")).toBe(1);

  // Deleting the task_result artifact switches it to the deleted placeholder.
  await app.press("label:Delete a3");
  expect(app.shows("label:Task Spec · Version 2")).toBe(false);
  expect(app.shows("text:This artifact was deleted")).toBe(true);
});
