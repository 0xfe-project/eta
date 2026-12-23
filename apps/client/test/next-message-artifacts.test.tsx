import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-message-artifacts.tsx";

test("NextMessageStream renders artifact cards for direct, esmrun, data.artifacts, and historical call_mcp_tool without duplicates or active leakage", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 3600,
    locale: "en-US",
  });

  // All 6 finished artifact cards render; active (working/queued/stopping) replies render none.
  expect(app.count("id:next-att-tile-artifact")).toBe(6);
  expect(app.shows("label:Report")).toBe(true);
  expect(app.shows("label:Module Output")).toBe(true);
  expect(app.shows("label:Task Spec")).toBe(true);
  expect(app.count("label:Merged Report")).toBe(1);
  expect(app.shows("label:Direct Site")).toBe(true);
  expect(app.shows("label:Legacy Gateway Site")).toBe(true);
  expect(app.shows("text:Queued")).toBe(true);
  expect(app.shows("text:Stopping…")).toBe(true);
  expect(app.shows("label:Hidden Active")).toBe(false);

  // Nested realm calls inside esmrun/esmrunandkeep do not inflate the step count
  // (1 step each for 3 esmrun + 1 direct + 1 historical = 5 finished; active uses "Process · 1 step").
  const oneSteps = app
    .texts()
    .filter((value) => value.toLowerCase() === "1 step").length;
  expect(oneSteps).toBe(5);

  // Pressing artifact cards passes the artifact and resolved version to onOpenArtifact.
  await app.press("label:Report");
  expect(app.shows("text:opened:a1@1")).toBe(true);
  await app.press("label:Legacy Gateway Site");
  expect(app.shows("text:opened:a6@1")).toBe(true);
  await app.press("label:Module Output");
  expect(app.shows("text:opened:a2@2")).toBe(true);
});
