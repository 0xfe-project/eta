import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-chat-automations-presence.tsx";

test("Next Chat hides header pill (0px) when group has 0 routines and in Captain DM", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.waitFor("id:next-chat-header");
  expect(app.count("id:next-chat-routines-pill")).toBe(0);

  await app.host.send("mode-captain");
  await app.waitFor("id:next-chat-header");
  expect(app.count("id:next-chat-routines-pill")).toBe(0);
});

test("Next Chat active header pill opens popover with Toggle / Run now / Open and report row deep-links", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.host.send("mode-active");
  await app.waitFor("id:next-chat-routines-pill");
  expect(app.shows("id:next-chat-routines-running-dot")).toBe(true);

  await app.press("id:next-chat-routines-pill");
  await app.waitFor("id:next-chat-routines-popover");
  await app.press("id:next-chat-routine-toggle-r-run-1");
  await app.waitFor("text:call:routines.update:r-run-1");
  await app.press("id:next-chat-routine-open-r-run-1");
  await app.waitFor("text:openRoutine:r-run-1:");

  // Clickable routine_report row deep-links with runId
  await app.waitFor("id:next-routine-report-row");
  await app.press("id:next-routine-report-row");
  await app.waitFor("text:openRoutine:r-run-1:run-done-9");

  // Confirmed routine_card opens routine
  await app.waitFor("id:next-routine-card");
  await app.press("id:next-routine-card");
  await app.waitFor("text:openRoutine:r-run-1:");
});

test("Next Chat inline routine_draft renders dry-run spine and supports Edit modal + Confirm", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.host.send("mode-active");
  await app.waitFor("id:next-routine-draft-card");
  expect(app.shows("id:next-routine-draft-spine")).toBe(true);
  expect(app.texts()).toContain("Daily PR Audit");

  // Edit opens prefilled RuleConfigView modal -> Confirm & activate
  await app.press("id:next-routine-draft-edit-btn");
  await app.waitFor("id:next-routine-draft-modal");
  await app.waitFor("id:next-auto-config-view");
  await app.press("id:next-auto-save-btn");
  await app.waitFor("text:call:routines.confirmDraft:msg-rd-1");
  await app.waitUntil(() => !app.shows("id:next-routine-draft-card"));
});

test("Next Inbox surfaces routine_draft with dry-run spine and Discard action", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.host.send("mode-inbox");
  await app.waitFor("id:next-inbox-row-rd:msg-rd-1");
  await app.press("id:next-inbox-row-rd:msg-rd-1");
  await app.waitFor("id:next-inbox-routine-draft-controls");
  expect(app.shows("id:next-inbox-routine-draft-spine")).toBe(true);

  await app.press("id:next-inbox-routine-draft-discard");
  await app.waitFor("text:call:routines.discardDraft:msg-rd-1");
  await app.waitUntil(() => !app.shows("id:next-inbox-row-rd:msg-rd-1"));
});
