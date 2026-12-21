import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/legacy-chat-automations-presence.tsx";

test("Legacy Chat hides header pill (0px) when group has 0 routines and in Captain DM", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.waitFor("text:Quiet Room");
  expect(app.count("id:legacy-chat-routines-pill")).toBe(0);

  await app.host.send("mode-captain");
  await app.waitFor("text:Captain");
  expect(app.count("id:legacy-chat-routines-pill")).toBe(0);
});

test("Legacy Chat active header pill, inline routine_draft, Edit modal, routine_card, and clickable report row", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.host.send("mode-active");
  await app.waitFor("id:legacy-chat-routines-pill");
  expect(app.shows("id:legacy-chat-routines-running-dot")).toBe(true);

  await app.press("id:legacy-chat-routines-pill");
  await app.waitFor("id:legacy-chat-routines-popover");
  await app.press("id:legacy-chat-routine-open-r-run-1");
  await app.waitFor("text:openRoutine:r-run-1:");

  // Clickable routine_report row deep-links with runId
  await app.waitFor("id:legacy-routine-report-row");
  await app.press("id:legacy-routine-report-row");
  await app.waitFor("text:openRoutine:r-run-1:run-done-9");

  // Confirmed routine_card opens routine
  await app.waitFor("id:legacy-routine-card");
  await app.press("id:legacy-routine-card");
  await app.waitFor("text:openRoutine:r-run-1:");

  // Inline routine_draft renders dry-run spine and Edit opens prefilled RoutineEditor
  await app.waitFor("id:legacy-routine-draft-card");
  expect(app.shows("id:legacy-routine-draft-spine")).toBe(true);
  await app.press("label:Edit");
  await app.waitFor("id:legacy-routine-editor");
  await app.press("id:legacy-routine-editor >> label:Confirm & activate");
  await app.waitFor("text:call:routines.confirmDraft:msg-rd-1");
});
