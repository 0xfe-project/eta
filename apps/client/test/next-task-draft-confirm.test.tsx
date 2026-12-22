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

test("NextTaskDraftModal renders document-first Preview layout, toggles Edit mode, and confirms footer status", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    host: {},
  });

  await app.waitFor("id:next-att-tray");
  // Open 3rd draft in Preview mode via inspect button
  await app.press("id:next-draft-inspect-btn >> nth=2");
  await app.waitFor("id:next-task-draft-modal");
  await app.waitFor("id:next-draft-modal-preview");

  // Minimal top bar, no redundant instructional subtitle or noisy form labels
  expect(app.shows("id:next-draft-modal-topbar")).toBe(true);
  expect(app.shows("text:Edit the content, then confirm.")).toBe(false);
  expect(app.shows("id:next-draft-modal-title-heading")).toBe(true);
  expect(app.shows("id:next-draft-modal-title")).toBe(false);
  expect(app.shows("id:next-draft-modal-description")).toBe(false);

  // Full wrapping title -> quiet inline meta -> unboxed Markdown body
  expect(app.shows("id:next-draft-modal-meta")).toBe(true);
  expect(app.shows("id:next-draft-modal-meta >> text:Neon")).toBe(true);
  expect(app.shows("id:next-draft-modal-meta >> text:Git worktree")).toBe(true);
  expect(app.shows("id:next-draft-modal-meta >> text:origin/main")).toBe(true);

  const modalBox = app.layout("id:next-task-draft-modal")!;
  const titleBox = app.layout("id:next-draft-modal-title-heading")!;
  const metaBox = app.layout("id:next-draft-modal-meta")!;
  const previewBox = app.layout("id:next-draft-modal-preview")!;
  const discardBox = app.layout("id:next-draft-modal-discard")!;
  const statusBox = app.layout("id:next-draft-modal-status")!;
  const cancelBox = app.layout("id:next-draft-modal-cancel")!;
  const confirmBox = app.layout("id:next-draft-modal-confirm")!;

  // Multi-line wrapping heading (height > 1 line of 26px)
  expect(titleBox.height).toBeGreaterThan(26);
  // Top-to-bottom hierarchy: Title -> Meta -> Body -> Footer
  expect(titleBox.y).toBeLessThan(metaBox.y);
  expect(metaBox.y).toBeLessThan(previewBox.y);
  expect(previewBox.y).toBeLessThan(confirmBox.y);
  // Footer horizontal ordering on Desktop: Discard on left; [Status] Cancel Confirm on right
  expect(discardBox.x + discardBox.width).toBeLessThan(statusBox.x);
  expect(statusBox.x + statusBox.width).toBeLessThan(cancelBox.x);
  expect(cancelBox.x + cancelBox.width).toBeLessThan(confirmBox.x);
  // Zero horizontal overflow / clipping
  expect(discardBox.x).toBeGreaterThanOrEqual(modalBox.x);
  expect(confirmBox.x + confirmBox.width).toBeLessThanOrEqual(
    modalBox.x + modalBox.width,
  );
  // Editorial body takes 65%+ of modal height
  expect(previewBox.height / modalBox.height).toBeGreaterThanOrEqual(0.65);

  // Toggle to Edit mode -> title, branch, and description inputs appear
  await app.press("id:next-draft-modal-desc-mode >> label:Edit");
  await app.waitFor("id:next-draft-modal-title");
  await app.waitFor("id:next-draft-modal-branch");
  await app.waitFor("id:next-draft-modal-description");
  await app.type("id:next-draft-modal-title", " v2");
  await app.type("id:next-draft-modal-branch", "feat/modal-branch");

  // Toggle back to Preview -> updated title and branch are visible
  await app.press("id:next-draft-modal-desc-mode >> label:Preview");
  await app.waitFor("id:next-draft-modal-title-heading");
  expect(
    app.shows(
      "id:next-draft-modal-title-heading >> text:Redesign NextTaskDraftModal into document-first Linear-style review layout with full wrapping heading v2",
    ),
  ).toBe(true);
  expect(app.shows("id:next-draft-modal-meta >> text:feat/modal-branch")).toBe(
    true,
  );

  // Cancel closes modal without confirming
  await app.press("id:next-draft-modal-cancel");
  await app.waitFor("id:next-task-draft-modal", { state: "gone" });

  // Reopen, pick Backlog in footer SegControl, and confirm (branch reset on cancel/reopen)
  await app.press("id:next-draft-inspect-btn >> nth=2");
  await app.waitFor("id:next-task-draft-modal");
  await app.press("id:next-draft-modal-desc-mode >> label:Edit");
  await app.waitFor("id:next-draft-modal-branch");
  await app.type("id:next-draft-modal-branch", "feat/confirmed-branch");
  await app.press("id:next-draft-modal-status >> label:Backlog");
  await app.press("id:next-draft-modal-confirm");
  await app.waitFor("id:next-draft-modal-confirm-spinner");
  expect(
    app.shows(
      "text:edits:draft-modal:backlog:Redesign NextTaskDraftModal into document-first Linear-style review layout with full wrapping heading:feat/confirmed-branch",
    ),
  ).toBe(true);
  await app.host.send("resolve-confirm");
  await app.waitFor("id:next-task-draft-modal", { state: "gone" });
});

test("NextTaskDraftModal fits cleanly with zero clipped buttons on Tablet Dark and Phone Light", async () => {
  for (const vp of [
    { width: 840, height: 900, colorScheme: "dark" as const },
    { width: 390, height: 844, colorScheme: "light" as const },
  ]) {
    const app = await open(fixture, {
      width: vp.width,
      height: vp.height,
      locale: "en-US",
      colorScheme: vp.colorScheme,
      host: {},
    });

    await app.waitFor("id:next-att-tray");
    await app.press("id:next-draft-inspect-btn >> nth=2");
    await app.waitFor("id:next-task-draft-modal");
    await app.waitFor("id:next-draft-modal-preview");

    const modalBox = app.layout("id:next-task-draft-modal")!;
    expect(modalBox.x).toBeGreaterThanOrEqual(0);
    expect(modalBox.x + modalBox.width).toBeLessThanOrEqual(vp.width);
    expect(modalBox.y + modalBox.height).toBeLessThanOrEqual(vp.height);

    for (const id of [
      "next-draft-modal-discard",
      "next-draft-modal-status",
      "next-draft-modal-cancel",
      "next-draft-modal-confirm",
    ]) {
      const box = app.layout(`id:${id}`)!;
      expect(box.width).toBeGreaterThan(0);
      expect(box.height).toBeGreaterThan(0);
      expect(box.x).toBeGreaterThanOrEqual(modalBox.x);
      expect(box.x + box.width).toBeLessThanOrEqual(
        modalBox.x + modalBox.width + 1,
      );
      expect(box.y + box.height).toBeLessThanOrEqual(
        modalBox.y + modalBox.height + 1,
      );
    }
  }
});
