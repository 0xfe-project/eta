import { expect, open, test } from "nsh/test";
import { AttachmentTileRefProbe } from "../src/next/pages/chat/message-stream";

const fixture = "./fixtures/next-task-draft-confirm.tsx";

test("task_draft confirm shows busy spinner, transitions in-place on exact same ViewRef before host.tasks(), shifts 0px, and opens task immediately", async () => {
  expect(typeof AttachmentTileRefProbe).toBe("function");

  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    host: {},
  });

  await app.waitFor("id:next-att-tray");
  expect(app.count("id:next-att-tray")).toBe(3);
  expect(app.count("id:next-att-tile-draft")).toBe(3);
  expect(app.shows("text:card:draft-confirm:m=1,u=0,same=true")).toBe(true);

  const trayBefore = app.layout("id:next-att-tray >> nth=0");
  const cardBefore = app.layout("id:next-att-tile-draft >> nth=0");
  const footerBefore = app.layout("id:next-att-tile-footer >> nth=0");
  const confirmBtnBefore = app.layout("id:next-draft-confirm-btn >> nth=0");
  expect(cardBefore?.height).toBe(102);
  expect(footerBefore?.height).toBe(24);

  // Trigger confirmDraft and hold it in flight
  await app.press("id:next-draft-confirm-btn >> nth=0");
  await app.waitFor("text:inflight:confirm:draft-confirm");
  await app.waitFor("id:next-draft-confirm-spinner");

  expect(app.shows("id:next-draft-confirm-spinner")).toBe(true);
  expect(app.accessibility("id:next-draft-confirm-btn >> nth=0")).toMatchObject(
    {
      busy: true,
      disabled: true,
    },
  );
  expect(app.accessibility("id:next-draft-reject-btn >> nth=0")).toMatchObject({
    busy: false,
    disabled: true,
  });
  expect(app.accessibility("id:next-draft-edit-btn >> nth=0")).toMatchObject({
    disabled: true,
  });
  expect(app.accessibility("id:next-draft-inspect-btn >> nth=0")).toMatchObject(
    {
      disabled: true,
    },
  );
  expect(
    app.viewStyle("id:next-draft-reject-btn >> nth=0")?.opacity,
  ).toBeGreaterThan(0.4);
  expect(
    app.viewStyle("id:next-draft-reject-btn >> nth=0")?.opacity,
  ).toBeLessThan(0.5);
  expect(
    app.viewStyle("id:next-draft-edit-btn >> nth=0")?.opacity,
  ).toBeGreaterThan(0.4);
  expect(
    app.viewStyle("id:next-draft-edit-btn >> nth=0")?.opacity,
  ).toBeLessThan(0.5);
  expect(app.viewStyle("id:next-draft-confirm-btn >> nth=0")?.opacity).toBe(1);

  // Zero height/position jump while spinner is visible
  const confirmBtnBusy = app.layout("id:next-draft-confirm-btn >> nth=0");
  const confirmSpinnerLayout = app.layout("id:next-draft-confirm-spinner");
  const footerBusy = app.layout("id:next-att-tile-footer >> nth=0");
  const cardBusy = app.layout("id:next-att-tile-draft >> nth=0");
  expect(confirmBtnBusy?.height).toBe(confirmBtnBefore?.height);
  expect(confirmSpinnerLayout?.width).toBe(10);
  expect(confirmSpinnerLayout?.height).toBe(10);
  expect(confirmSpinnerLayout!.height).toBeLessThan(confirmBtnBusy!.height);
  expect(footerBusy).toEqual(footerBefore);
  expect(cardBusy).toEqual(cardBefore);

  // Resolve confirmDraft BEFORE conversations.<id> or host.tasks() catches up
  await app.host.send("resolve-confirm");
  await app.waitFor("id:next-att-tile-task");

  // Card transitions in-place on the exact same ViewRef, zero flicker back to Pending, 0px geometry shift
  expect(app.shows("id:next-draft-confirm-spinner")).toBe(false);
  expect(app.count("id:next-att-tray")).toBe(3);
  expect(app.count("id:next-att-tile-task")).toBe(1);
  expect(app.count("id:next-att-tile-draft")).toBe(2);
  expect(app.shows("text:#901")).toBe(true);
  expect(app.shows("text:To do")).toBe(true);
  expect(app.shows("text:Gold")).toBe(true);
  expect(app.shows("text:card:draft-confirm:m=1,u=0,same=true")).toBe(true);
  expect(app.layout("id:next-att-tray >> nth=0")).toEqual(trayBefore);
  expect(app.layout("id:next-att-tile-task")).toEqual(cardBefore);
  expect(app.layout("id:next-att-tile-footer >> nth=0")).toEqual(footerBefore);

  // Push conversations.<id> update STILL BEFORE host.tasks() contains task-901
  await app.host.send("push-conv-confirm");
  expect(app.count("id:next-att-tray")).toBe(3);
  expect(app.count("id:next-att-tile-task")).toBe(1);
  expect(app.shows("text:#901")).toBe(true);
  expect(app.shows("text:To do")).toBe(true);
  expect(app.shows("text:card:draft-confirm:m=1,u=0,same=true")).toBe(true);

  // Clicking confirmed card opens the created task immediately before host.tasks() catches up
  await app.press("id:next-att-tile-task");
  await app.waitFor("text:opened:task-901");
  expect(app.shows("text:opened:task-901")).toBe(true);

  // When host.tasks() catches up with status in_progress, card updates live on same ViewRef
  await app.host.send("push-task-confirm");
  await app.waitFor("text:In progress");
  expect(app.shows("text:In progress")).toBe(true);
  expect(app.shows("id:next-docked-task-detail")).toBe(true);
  expect(app.shows("text:card:draft-confirm:m=1,u=0,same=true")).toBe(true);
});

test("task_draft discard shows busy spinner and transitions in-place on exact same ViewRef", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    host: {},
  });

  await app.waitFor("id:next-att-tray");
  const cardBefore = app.layout("id:next-att-tile-draft >> nth=1");
  const footerBefore = app.layout("id:next-att-tile-footer >> nth=1");
  const rejectBtnBefore = app.layout("id:next-draft-reject-btn >> nth=1");

  // Trigger discardDraft on draft-discard and hold it in flight
  await app.press("id:next-draft-reject-btn >> nth=1");
  await app.waitFor("text:inflight:discard:draft-discard");
  await app.waitFor("id:next-draft-reject-spinner");

  expect(app.shows("id:next-draft-reject-spinner")).toBe(true);
  expect(app.accessibility("id:next-draft-reject-btn >> nth=1")).toMatchObject({
    busy: true,
    disabled: true,
  });
  expect(app.accessibility("id:next-draft-confirm-btn >> nth=1")).toMatchObject(
    {
      busy: false,
      disabled: true,
    },
  );
  expect(
    app.viewStyle("id:next-draft-confirm-btn >> nth=1")?.opacity,
  ).toBeGreaterThan(0.4);
  expect(
    app.viewStyle("id:next-draft-confirm-btn >> nth=1")?.opacity,
  ).toBeLessThan(0.5);
  expect(app.viewStyle("id:next-draft-reject-btn >> nth=1")?.opacity).toBe(1);
  const rejectBtnBusy = app.layout("id:next-draft-reject-btn >> nth=1");
  const rejectSpinnerLayout = app.layout("id:next-draft-reject-spinner");
  expect(rejectBtnBusy?.height).toBe(rejectBtnBefore?.height);
  expect(rejectSpinnerLayout?.width).toBe(10);
  expect(rejectSpinnerLayout?.height).toBe(10);
  expect(rejectSpinnerLayout!.height).toBeLessThan(rejectBtnBusy!.height);

  // Resolve discardDraft -> transitions in-place to Discarded on same ViewRef with 0px shift
  await app.host.send("resolve-discard");
  await app.waitFor("text:Discarded");

  expect(app.shows("id:next-draft-reject-spinner")).toBe(false);
  expect(app.shows("text:Discarded")).toBe(true);
  expect(app.shows("text:card:draft-discard:m=1,u=0,same=true")).toBe(true);
  expect(app.layout("id:next-att-tile-draft >> nth=1")).toEqual(cardBefore);
  expect(app.layout("id:next-att-tile-footer >> nth=1")).toEqual(footerBefore);
});

test("NextTaskDraftModal and NextInboxPreview show busy spinners on active Confirm/Discard buttons", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    host: {},
  });

  // Open Edit modal on draft-modal (3rd draft) and hold confirm in flight
  await app.press("id:next-draft-edit-btn >> nth=2");
  await app.waitFor("id:next-task-draft-modal");
  await app.press("id:next-draft-modal-confirm");
  await app.waitFor("id:next-draft-modal-confirm-spinner");

  expect(app.shows("id:next-draft-modal-confirm-spinner")).toBe(true);
  expect(app.layout("id:next-draft-modal-confirm-spinner")).toMatchObject({
    width: 12,
    height: 12,
  });
  expect(app.accessibility("id:next-draft-modal-confirm")).toMatchObject({
    busy: true,
    disabled: true,
  });
  expect(app.accessibility("id:next-draft-modal-discard")).toMatchObject({
    busy: false,
    disabled: true,
  });
  await app.host.send("resolve-confirm");
  await app.waitFor("id:next-task-draft-modal", { state: "gone" });

  // Open Edit modal on draft-discard and hold discard in flight
  await app.press("id:next-draft-edit-btn >> nth=1");
  await app.waitFor("id:next-task-draft-modal");
  await app.press("id:next-draft-modal-discard");
  await app.waitFor("id:next-draft-modal-discard-spinner");

  expect(app.shows("id:next-draft-modal-discard-spinner")).toBe(true);
  expect(app.accessibility("id:next-draft-modal-discard")).toMatchObject({
    busy: true,
    disabled: true,
  });
  await app.host.send("resolve-discard");
  await app.waitFor("id:next-task-draft-modal", { state: "gone" });

  // Switch to NextInboxPreview and test Confirm & Discard spinners
  await app.host.send("set-view", "inbox");
  await app.waitFor("id:next-inbox-draft-controls");

  await app.press("id:next-inbox-draft-confirm");
  await app.waitFor("id:next-inbox-draft-confirm-spinner");
  expect(app.layout("id:next-inbox-draft-confirm-spinner")).toMatchObject({
    width: 12,
    height: 12,
  });
  expect(app.accessibility("id:next-inbox-draft-confirm")).toMatchObject({
    busy: true,
    disabled: true,
  });
  await app.host.send("resolve-confirm");
  await app.waitFor("id:next-inbox-draft-confirm-spinner", { state: "gone" });

  await app.press("id:next-inbox-draft-discard");
  await app.waitFor("id:next-inbox-draft-discard-spinner");
  expect(app.accessibility("id:next-inbox-draft-discard")).toMatchObject({
    busy: true,
    disabled: true,
  });
  await app.host.send("resolve-discard");
  await app.waitFor("id:next-inbox-draft-discard-spinner", { state: "gone" });
});
