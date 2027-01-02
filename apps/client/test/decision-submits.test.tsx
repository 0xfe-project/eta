import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const REFUSED = "refused by host";

const start = async (view: string) => {
  const app = await open("./fixtures/decision-submits.tsx", {
    platform: "macos",
    width: 1440,
    height: 900,
    locale: "en-US",
  });
  await app.press(`label:show ${view}`);
  return app;
};

const line = (app: App, prefix: string) =>
  app.texts().find((text) => text.startsWith(prefix)) ?? "";

const calls = (app: App, op: string) =>
  line(app, "calls:")
    .split(" ")
    .filter((entry) => entry === op).length;

const argsOf = (app: App, op: string) =>
  line(app, "sent:")
    .slice("sent: ".length)
    .split(" ;; ")
    .filter((entry) => entry.startsWith(`${op} `))
    .map((entry) => JSON.parse(entry.slice(op.length + 1)));

const sent = async (app: App, op: string, count: number) => {
  await app.waitUntil(() => calls(app, op) === count);
  expect(calls(app, op)).toBe(count);
};

const happened = async (app: App, event: string) => {
  await app.waitUntil(() => line(app, "events:").includes(event));
  expect(line(app, "events:")).toContain(event);
};

const resolve = (app: App) => app.keyboard.press("f8");
const refuse = (app: App) => app.keyboard.press("f9");

const banner = async (app: App) => {
  await app.waitUntil(() => line(app, "banner:").includes(REFUSED));
  expect(line(app, "toasts:")).toBe("toasts: ");
};

/** A press that may find the control already disabled or gone, never one that lands elsewhere. */
const pressAgain = (app: App, selector: string) =>
  app.press(selector).catch((error: { code?: string }) => {
    if (
      error.code !== "ERR_NSH_TEST_DISABLED" &&
      error.code !== "ERR_NSH_TEST_NOT_FOUND"
    )
      throw error;
  });

const enabled = async (app: App, selector: string) => {
  await app.waitUntil(() => app.accessibility(selector)?.disabled !== true);
};

const busyNow = async (app: App, selector: string) => {
  await app.waitUntil(() => app.accessibility(selector)?.busy === true);
};

const disabled = async (app: App, selector: string) => {
  await app.waitUntil(() => app.accessibility(selector)?.disabled === true);
};

const once = async (
  app: App,
  selector: string,
  op: string,
  args: unknown,
  others: string[] = [],
) => {
  await app.waitFor(selector);
  await app.press(selector);
  await pressAgain(app, selector);
  for (const other of others) await pressAgain(app, other);
  await sent(app, op, 1);
  expect(argsOf(app, op)).toEqual([args]);
  for (const other of others) await disabled(app, other);
  await refuse(app);
  await banner(app);
  await app.press(selector);
  await sent(app, op, 2);
  expect(line(app, "banner:")).toBe("banner: ");
  await resolve(app);
};

const draftMessage = { conversationId: "group", messageId: "draft-1" };
const routineMessage = {
  conversationId: "group",
  messageId: "routine-draft-1",
};
const decided = (decision: string) => ({ operationId: "op1", decision });
const skipped = { id: "q1", response: { kind: "none" } };
const picked = {
  id: "q1",
  response: { kind: "selection", selections: ["Left"] },
};

test("inbox question: one answer at a time across answer and skip, then the draft answer clears", async () => {
  const app = await start("inbox-question");
  await app.waitFor("id:next-inbox-opt-Left");
  await app.press("id:next-inbox-opt-Left");
  await once(app, "id:next-inbox-submit-answer", "inbox.answer", picked, [
    "id:next-inbox-skip-question",
  ]);
  await app.waitUntil(() => app.value("id:next-inbox-reply-input") === "");
  await app.type("id:next-inbox-reply-input", "Up");
  await app.press("id:next-inbox-skip-question");
  await sent(app, "inbox.answer", 3);
  await resolve(app);
  await app.waitUntil(() => app.value("id:next-inbox-reply-input") === "");
  await app.waitUntil(
    () =>
      app.accessibility("id:next-inbox-submit-answer")?.disabled === true &&
      app.accessibility("id:next-inbox-skip-question")?.disabled !== true,
  );
  await app.press("id:next-inbox-skip-question");
  await sent(app, "inbox.answer", 4);
  expect(argsOf(app, "inbox.answer")[3]).toEqual(skipped);
});

test("inbox review: busy from the confirm dialog on, the row shows done at once and rolls back", async () => {
  const app = await start("inbox-review");
  await app.waitFor("id:next-inbox-mark-done");
  await app.press("id:next-inbox-mark-done");
  await pressAgain(app, "id:next-inbox-mark-done");
  await sent(app, "tasks.moveAnswer", 1);
  await disabled(app, "id:next-inbox-mark-done");
  await busyNow(app, "id:next-inbox-mark-done");
  await resolve(app);
  await app.waitFor("id:next-inbox-done-confirm-submit");
  await disabled(app, "id:next-inbox-mark-done");
  expect(calls(app, "tasks.update")).toBe(0);
  await app.keyboard.press("escape");
  await app.waitFor("id:next-inbox-done-confirm-submit", { state: "gone" });
  await enabled(app, "id:next-inbox-mark-done");
  expect(calls(app, "tasks.update")).toBe(0);

  await app.press("id:next-inbox-mark-done");
  await sent(app, "tasks.moveAnswer", 2);
  await resolve(app);
  await app.press("id:next-inbox-done-confirm-submit");
  await sent(app, "tasks.update", 1);
  expect(argsOf(app, "tasks.update")).toEqual([
    { taskId: "t1", status: "done" },
  ]);
  await app.waitUntil(() => line(app, "row:") === "row: done live");
  await disabled(app, "id:next-inbox-mark-done");
  await refuse(app);
  await banner(app);
  await app.waitUntil(() => line(app, "row:") === "row: in_review live");

  await app.press("id:next-inbox-mark-done");
  await sent(app, "tasks.moveAnswer", 3);
});

test("inbox blocked: a confirmed rerun is sent once and can be asked again after a refusal", async () => {
  const app = await start("inbox-blocked");
  await app.waitFor("id:next-inbox-rerun");
  await app.press("id:next-inbox-rerun");
  await app.press("id:next-inbox-rerun-confirm-submit");
  await sent(app, "tasks.rerun", 1);
  expect(argsOf(app, "tasks.rerun")).toEqual([{ taskId: "t2" }]);
  await disabled(app, "id:next-inbox-rerun");
  await pressAgain(app, "id:next-inbox-rerun");
  expect(app.shows("id:next-inbox-rerun-confirm-modal")).toBe(false);
  await refuse(app);
  await banner(app);
  await app.press("id:next-inbox-rerun");
  await app.press("id:next-inbox-rerun-confirm-submit");
  await sent(app, "tasks.rerun", 2);
});

test("inbox draft: confirm and discard block each other", async () => {
  const app = await start("inbox-draft");
  await once(
    app,
    "id:next-inbox-draft-confirm",
    "tasks.confirmDraft",
    {
      ...draftMessage,
      edits: { title: "Ship it", description: "Do the thing", status: "todo" },
    },
    ["id:next-inbox-draft-discard"],
  );
  await once(
    app,
    "id:next-inbox-draft-discard",
    "tasks.discardDraft",
    draftMessage,
    ["id:next-inbox-draft-confirm"],
  );
});

test("inbox routine draft: confirm and discard block each other", async () => {
  const app = await start("inbox-routine-draft");
  await once(
    app,
    "id:next-inbox-routine-draft-confirm",
    "routines.confirmDraft",
    routineMessage,
    ["id:next-inbox-routine-draft-discard"],
  );
  await once(
    app,
    "id:next-inbox-routine-draft-discard",
    "routines.discardDraft",
    routineMessage,
    ["id:next-inbox-routine-draft-confirm"],
  );
});

test("inbox proposal: approve and reject block each other", async () => {
  const app = await start("inbox-proposal");
  await once(
    app,
    "id:next-inbox-proposal-approve",
    "captain.decideOperation",
    decided("approve"),
    ["id:next-inbox-proposal-reject"],
  );
  await app.waitUntil(
    () => app.accessibility("id:next-inbox-proposal-reject")?.disabled !== true,
  );
  await app.press("id:next-inbox-proposal-reject");
  await sent(app, "captain.decideOperation", 3);
  expect(argsOf(app, "captain.decideOperation")[2]).toEqual(decided("reject"));
});

test("inbox routine report: seen is sent once", async () => {
  const app = await start("inbox-routine");
  await once(
    app,
    "id:next-inbox-routine-seen",
    "routines.seen",
    { routineId: "r1" },
    ["id:next-inbox-routine-seen"],
  );
});

test("next proposal card: one decision at a time", async () => {
  const app = await start("n-proposal");
  await once(
    app,
    "id:next-proposal-approve-op1",
    "captain.decideOperation",
    decided("approve"),
    ["id:next-proposal-reject-op1"],
  );
});

test("next question card: one answer at a time, cleared once taken", async () => {
  const app = await start("n-question");
  await app.press("label:Left");
  await once(app, "id:next-question-submit-q1", "inbox.answer", picked, [
    "id:next-question-skip-q1",
  ]);
  await disabled(app, "id:next-question-submit-q1");
  await app.type("id:next-question-input-q1", "Up");
  await app.press("id:next-question-skip-q1");
  await sent(app, "inbox.answer", 3);
  expect(argsOf(app, "inbox.answer")[2]).toEqual(skipped);
  await resolve(app);
  await app.waitUntil(() => app.value("id:next-question-input-q1") === "");
});

test("next draft modal: confirm and discard block each other, then it closes with the message", async () => {
  const app = await start("n-draft-modal");
  await once(
    app,
    "id:next-draft-modal-confirm",
    "tasks.confirmDraft",
    {
      ...draftMessage,
      edits: { title: "Ship it", description: "Do the thing", status: "todo" },
    },
    ["id:next-draft-modal-discard"],
  );
  await happened(app, "updated:draft-1 closed");
});

test("next draft modal: discard closes with the message, and a new revision frees the buttons", async () => {
  const app = await start("n-draft-modal");
  await app.press("id:next-draft-modal-discard");
  await sent(app, "tasks.discardDraft", 1);
  await disabled(app, "id:next-draft-modal-confirm");
  await app.keyboard.press("f6");
  await app.waitUntil(
    () => app.accessibility("id:next-draft-modal-discard")?.disabled !== true,
  );
  await app.press("id:next-draft-modal-discard");
  await sent(app, "tasks.discardDraft", 2);
  await refuse(app);
  await banner(app);
  await app.press("id:next-draft-modal-discard");
  await sent(app, "tasks.discardDraft", 3);
  await resolve(app);
  await happened(app, "updated:draft-1 closed");
});

test("next routine draft card: confirm and discard block each other and hand the message back", async () => {
  const app = await start("n-routine-card");
  await once(
    app,
    "id:next-routine-draft-confirm-btn",
    "routines.confirmDraft",
    routineMessage,
    ["id:next-routine-draft-discard-btn"],
  );
  await happened(app, "updated:routine-draft-1");
  await once(
    app,
    "id:next-routine-draft-discard-btn",
    "routines.discardDraft",
    routineMessage,
    ["id:next-routine-draft-confirm-btn"],
  );
});

for (const view of ["n-stream", "l-message-stop"]) {
  test(`${view}: move once per reply, retry after a refusal and keep Stop available`, async () => {
    const app = await start(view);
    const button = "label:Move to task";
    const op = "conversations.moveToTask";
    await app.press(button);
    await pressAgain(app, button);
    await disabled(app, "label:Moving…");
    expect(argsOf(app, op)).toEqual([
      { conversationId: "group", replyId: "reply-1" },
    ]);
    await refuse(app);
    await app.waitUntil(() => line(app, "toasts:").includes("Couldn’t move"));
    await app.press(button);
    await sent(app, op, 2);
    await resolve(app);
    await disabled(app, "label:Moving…");
    expect(app.enabled("label:Stop")).toBe(true);
    if (view === "n-stream") {
      await app.keyboard.press("f6");
      await app.waitFor(button);
      expect(app.enabled(button)).toBe(true);
    }
  });
}

test("next transcript stop: stays asked once taken, pressable again after a refusal", async () => {
  const app = await start("n-stream");
  await once(app, "id:next-process-stop-btn", "conversations.stop", {
    conversationId: "group",
    messageId: "reply-1",
  });
  await disabled(app, "id:next-process-stop-btn");
  await app.keyboard.press("f6");
  await enabled(app, "id:next-process-stop-btn");
});

test("next transcript draft tiles: the pressed button spins, and the settled message is handed back", async () => {
  const app = await start("n-tiles");
  const confirm = "id:next-draft-confirm-btn >> nth=0";
  const discard = "id:next-draft-reject-btn >> nth=1";
  await app.press(confirm);
  await sent(app, "tasks.confirmDraft", 1);
  await busyNow(app, confirm);
  expect(app.accessibility("id:next-draft-reject-btn >> nth=0")?.busy).not.toBe(
    true,
  );
  await resolve(app);
  await happened(app, "updated:draft-1");

  await app.press(discard);
  await sent(app, "tasks.discardDraft", 1);
  await busyNow(app, discard);
  expect(
    app.accessibility("id:next-draft-confirm-btn >> nth=1")?.busy,
  ).not.toBe(true);
  await app.keyboard.press("f4");
  await happened(app, "updated:draft-1 updated:draft-2");
});

test("legacy question sheet: one answer at a time and done once it is taken", async () => {
  const app = await start("l-sheet-question");
  await app.press("label:Left");
  await once(app, "label:Send answer", "inbox.answer", picked, ["label:Skip"]);
  await happened(app, "done");
  await app.press("label:Skip");
  await sent(app, "inbox.answer", 3);
  expect(argsOf(app, "inbox.answer")[2]).toEqual(skipped);
});

test("legacy proposal sheet: one decision at a time and done once it is taken", async () => {
  const app = await start("l-sheet-proposal");
  await once(
    app,
    "label:Create",
    "captain.decideOperation",
    decided("approve"),
    ["label:Reject"],
  );
  await happened(app, "done");
});

test("legacy question card: the pressed choice answers and locks the others", async () => {
  const app = await start("l-question");
  await once(app, "label:Left", "inbox.answer", picked, [
    "label:Right",
    "label:Give up",
  ]);
  await app.waitUntil(
    () => app.accessibility("label:Right")?.disabled !== true,
  );
  await app.press("label:Give up");
  await sent(app, "inbox.answer", 3);
  expect(argsOf(app, "inbox.answer")[2]).toEqual(skipped);
  await disabled(app, "label:Left");
  expect(app.accessibility("label:Give up")?.disabled).not.toBe(true);
});

test("legacy multi question: send carries every choice and locks give up", async () => {
  const app = await start("l-question-multi");
  await app.press("label:Left");
  await app.press("label:Right");
  await once(
    app,
    "label:Send",
    "inbox.answer",
    {
      id: "q1",
      response: { kind: "selection", selections: ["Left", "Right"] },
    },
    ["label:Give up"],
  );
});

test("legacy proposal card: one decision at a time", async () => {
  const app = await start("l-proposal");
  await app.press("label:Create");
  await pressAgain(app, "label:Create");
  await pressAgain(app, "label:Reject");
  await sent(app, "captain.decideOperation", 1);
  expect(argsOf(app, "captain.decideOperation")).toEqual([decided("approve")]);
  await refuse(app);
  await banner(app);
  await app.press("label:Reject");
  await sent(app, "captain.decideOperation", 2);
});

test("legacy pending routine draft: confirm and discard block each other", async () => {
  const app = await start("l-board-routine-draft");
  await once(
    app,
    "label:Confirm & activate",
    "routines.confirmDraft",
    routineMessage,
    ["label:Discard"],
  );
  await once(app, "label:Discard", "routines.discardDraft", routineMessage, [
    "label:Confirm & activate",
  ]);
});

test("legacy pending review: a comment and accepting share one lock", async () => {
  const app = await start("l-board-review");
  await app.type("label:Feedback", "Again");
  await app.press("label:Send back");
  await pressAgain(app, "label:Send back");
  await sent(app, "tasks.comment", 1);
  expect(argsOf(app, "tasks.comment")[0]).toMatchObject({
    taskId: "t1",
    body: "Again",
  });
  await app.press("label:Accept as done");
  await pressAgain(app, "label:Accept as done >> nth=2");
  expect(calls(app, "tasks.moveAnswer")).toBe(0);
  await refuse(app);
  await banner(app);

  await app.press("label:Accept as done >> nth=2");
  await sent(app, "tasks.moveAnswer", 1);
  await resolve(app);
  await sent(app, "tasks.update", 1);
  expect(argsOf(app, "tasks.update")).toEqual([
    { taskId: "t1", status: "done" },
  ]);
  expect(line(app, "row:")).toBe("row: in_review live");
  await resolve(app);
  await app.waitFor("text:“Fix the build” (#7) is marked as accepted.", {
    state: "gone",
  });
  await app.press("label:Send back");
  await sent(app, "tasks.comment", 2);
  await resolve(app);
  await app.waitUntil(
    () => app.accessibility("label:Send back")?.disabled === true,
  );
});

test("legacy pending review: refusing the move question frees the comment", async () => {
  const app = await start("l-board-review");
  await app.type("label:Feedback", "Again");
  await app.press("label:Accept as done");
  await app.press("label:Accept as done >> nth=2");
  await sent(app, "tasks.moveAnswer", 1);
  await app.keyboard.press("f1");
  await app.waitFor("text:Move and stop");
  await app.keyboard.press("escape");
  await app.waitFor("text:Move and stop", { state: "gone" });
  await app.keyboard.press("escape");
  await app.press("label:Send back");
  await sent(app, "tasks.comment", 1);
  expect(calls(app, "tasks.update")).toBe(0);
});

test("legacy pending report: seen is sent once", async () => {
  const app = await start("l-board-report");
  await once(app, "label:Mark as seen", "routines.seen", { routineId: "r1" });
});

test("legacy transcript draft: discard is sent once", async () => {
  const app = await start("l-message-draft");
  await once(app, "label:Discard", "tasks.discardDraft", draftMessage);
});

test("legacy transcript routine draft: confirm and discard block each other", async () => {
  const app = await start("l-message-routine");
  await once(
    app,
    "label:Confirm & activate",
    "routines.confirmDraft",
    routineMessage,
    ["label:Discard"],
  );
  await once(app, "label:Discard", "routines.discardDraft", routineMessage, [
    "label:Confirm & activate",
  ]);
});

test("legacy transcript stop: stays asked once taken, pressable again after a refusal", async () => {
  const app = await start("l-message-stop");
  await once(app, "label:Stop", "conversations.stop", {
    conversationId: "group",
    messageId: "reply-1",
  });
});

test("legacy draft form: one confirmation at a time, a refusal stays in the form", async () => {
  const app = await start("l-draft-detail");
  await app.press("label:Confirm and start");
  await pressAgain(app, "label:Confirm and start");
  await sent(app, "tasks.confirmDraft", 1);
  await refuse(app);
  await app.waitUntil(() => app.texts().some((text) => text.includes(REFUSED)));
  expect(line(app, "banner:")).toBe("banner: ");
  expect(line(app, "toasts:")).toBe("toasts: ");
  await app.press("label:Confirm and start");
  await sent(app, "tasks.confirmDraft", 2);
  expect(app.texts().filter((text) => text.includes(REFUSED))).toEqual([]);
  await resolve(app);
  await happened(app, "closed");
  expect(line(app, "toasts:")).not.toBe("toasts: ");
});

test("legacy task panel: unarchiving shows at once, rolls back with the banner when refused", async () => {
  const app = await start("l-panel");
  await app.waitFor("label:Task actions");
  await app.press("label:Task actions");
  await app.press("label:Unarchive");
  await sent(app, "tasks.unarchive", 1);
  expect(argsOf(app, "tasks.unarchive")).toEqual([{ taskId: "t1" }]);
  await app.press("label:Task actions");
  expect(app.shows("label:Unarchive")).toBe(false);
  await app.keyboard.press("escape");
  await refuse(app);
  await banner(app);
  await app.press("label:Task actions");
  await app.waitFor("label:Unarchive");
});

test("legacy artifact preview: asks for the shown version, retries after a refusal", async () => {
  const app = await start("l-artifact");
  await sent(app, "artifacts.preview", 1);
  expect(argsOf(app, "artifacts.preview")).toEqual([
    { artifactId: "art-1", version: 2 },
  ]);
  await refuse(app);
  await app.waitUntil(() => app.texts().some((text) => text.includes(REFUSED)));
  expect(line(app, "banner:")).toBe("banner: ");
  expect(line(app, "toasts:")).toBe("toasts: ");
  await app.press("label:Retry");
  await sent(app, "artifacts.preview", 2);
  await resolve(app);
  await app.waitUntil(
    () => !app.texts().some((text) => text.includes(REFUSED)),
  );
});

test("legacy artifact preview: another version asks for that version", async () => {
  const app = await start("l-artifact");
  await sent(app, "artifacts.preview", 1);
  await resolve(app);
  await app.press("text:Version 2 (latest)");
  await app.press("text:Version 1");
  await sent(app, "artifacts.preview", 2);
  expect(argsOf(app, "artifacts.preview")[1]).toEqual({
    artifactId: "art-1",
    version: 1,
  });
});

test("legacy artifact sharing: one share and one unshare at a time", async () => {
  const app = await start("l-artifact");
  await sent(app, "artifacts.preview", 1);
  await resolve(app);
  await app.press("label:Share publicly");
  const confirm = "label:Share publicly >> nth=1";
  await app.press(confirm);
  await pressAgain(app, confirm);
  await sent(app, "artifacts.share", 1);
  expect(argsOf(app, "artifacts.share")).toEqual([
    { artifactId: "art-1", version: 2 },
  ]);
  await refuse(app);
  await banner(app);
  await app.press(confirm);
  await sent(app, "artifacts.share", 2);
  await resolve(app);
  await app.waitFor(confirm, { state: "gone" });
});

test("legacy artifact unsharing: sent once, pressable again after a refusal", async () => {
  const app = await start("l-shared");
  await sent(app, "artifacts.preview", 1);
  await resolve(app);
  await once(
    app,
    "label:Unshare",
    "artifacts.unshare",
    { artifactId: "art-2", version: 1 },
    ["label:Unshare"],
  );
});

test("legacy workspace: Captain that did not open can be asked again", async () => {
  const app = await start("l-workspace");
  await sent(app, "captain.direct", 1);
  expect(argsOf(app, "captain.direct")).toEqual([{}]);
  await app.press("label:Captain");
  expect(calls(app, "captain.direct")).toBe(1);
  await refuse(app);
  await app.waitFor("label:Retry");
  expect(line(app, "banner:")).toBe("banner: ");
  expect(line(app, "toasts:")).toBe("toasts: ");
  await app.press("label:Retry");
  await sent(app, "captain.direct", 2);
  await resolve(app);
  await app.press("label:Captain");
  await app.waitUntil(() =>
    app.texts().some((text) => text.includes("Message Captain")),
  );
});

test("next background task stop: stays asked once taken, pressable again after a refusal", async () => {
  const app = await start("n-background");
  await once(app, "id:next-task-bg-stop-bg-1", "sessions.stopTask", {
    session: "s-ada",
    taskId: "bg-1",
  });
  await app.waitUntil(() => app.texts().includes("Stopping…"));
});

test("next question card: handed another question, it is free while the last answer is out", async () => {
  const app = await start("n-question");
  await app.press("id:next-question-skip-q1");
  await sent(app, "inbox.answer", 1);
  await app.keyboard.press("f6");
  await app.waitFor("id:next-question-skip-q2");
  await app.press("id:next-question-skip-q2");
  await sent(app, "inbox.answer", 2);
});

test("legacy artifact preview: a new host address asks again", async () => {
  const app = await start("l-artifact");
  await sent(app, "artifacts.preview", 1);
  await resolve(app);
  await app.keyboard.press("f5");
  await sent(app, "artifacts.preview", 2);
});
