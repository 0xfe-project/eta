import { expect, open, test } from "nsh/test";

// The Pending page on a desktop and a tablet is a list beside the selected item. It opens at the
// oldest item (or the one a link names), the arrows move the selection, handling an item selects
// the next one, and once nothing is left the detail column says so.

const first = "Which colour for the button?";
const second = "Ship rc.9 to production?";
const proposal = "Daily CI check";
const task = "#769 Quick fix: background tasks";

async function start(width: number, storage: Record<string, string> = {}) {
  const app = await open("./fixtures/pending-board.tsx", {
    width,
    height: 800,
    locale: "en-US",
    platform: "web",
    storage,
  });
  await app.waitFor(`text:${first}`);
  return app;
}

const selected = (app: Awaited<ReturnType<typeof start>>, label: string) =>
  app.accessibility(`label:${label}`)?.selected === true;

for (const width of [1440, 1024])
  test(`at ${width}px the oldest item is selected and the arrows move the selection`, async () => {
    const app = await start(width);
    // The task in review was last touched 10 minutes ago, the first question asked 30 minutes ago.
    expect(selected(app, first)).toBe(true);
    expect(app.shows("text:Question from Ada")).toBe(true);
    await app.keyboard.press("down");
    expect(selected(app, second)).toBe(true);
    expect(selected(app, first)).toBe(false);
    await app.keyboard.press("down");
    expect(selected(app, proposal)).toBe(true);
    expect(app.shows("text:Proposal from Captain")).toBe(true);
    await app.keyboard.press("up");
    expect(selected(app, second)).toBe(true);
  });

test("answering a question with a number key and mod+enter selects the next item", async () => {
  const app = await start(1440);
  await app.keyboard.press("2");
  expect(app.accessibility("label:Blue")?.selected).toBe(true);
  await app.keyboard.press("mod+enter");
  await app.waitUntil(() => !app.shows(`label:${first}`));
  expect(selected(app, second)).toBe(true);
});

test("mod+enter sends an answer typed in the answer box", async () => {
  const app = await start(1440);
  await app.type("label:Your answer", "Green");
  await app.keyboard.press("mod+enter");
  await app.waitUntil(() => !app.shows(`label:${first}`));
  expect(selected(app, second)).toBe(true);
});

test("handling every item leaves the detail column saying it is all done", async () => {
  const app = await start(1440);
  await app.press("label:Red");
  await app.press("label:Send answer");
  await app.press("label:Now");
  await app.press("label:Send answer");
  expect(selected(app, proposal)).toBe(true);
  await app.press("label:Create");
  expect(selected(app, task)).toBe(true);
  // The bar's button opens the review dialog; its own button accepts the task.
  await app.press("label:Accept as done");
  await app.waitFor(
    "text:“Quick fix: background tasks” (#769) is marked as accepted.",
  );
  // The dialog is named as its button is: its button, inside it.
  await app.press(
    "label:Accept as done >> label:Accept as done >> label:Accept as done",
  );
  await app.waitFor("text:All caught up");
  expect(app.shows(`label:${task}`)).toBe(false);
});

test("a link to an item opens the page at it", async () => {
  const app = await start(1440, { focus: "task:t1" });
  expect(selected(app, task)).toBe(true);
});

test("task-origin questions show Task #number breadcrumb and open the task directly while chat-origin questions open the conversation", async () => {
  const app = await open("./fixtures/pending-board.tsx", {
    width: 1440,
    height: 800,
    locale: "en-US",
    platform: "web",
    storage: { mode: "task-question" },
  });
  await app.waitFor("text:Which branch should I cut?");
  expect(selected(app, "Which branch should I cut?")).toBe(true);
  expect(app.texts()).toContain("Ada · Task #1 · Design");
  expect(
    app.texts().some((t) => t.startsWith("Ada · Task #1 · Design ·")),
  ).toBe(true);
  expect(app.shows("label:Open task")).toBe(true);
  expect(app.shows("label:Open in conversation")).toBe(false);

  // Clicking Open task jumps directly to task #1
  await app.press("label:Open task");
  await app.waitFor("text:OPENED_TASK:t-cut");

  // Pressing Enter jumps directly to task #1
  await app.press("label:Open conversation");
  await app.waitFor("text:OPENED_CONV:group");
  await app.keyboard.press("enter");
  await app.waitFor("text:OPENED_TASK:t-cut");

  // Moving to a chat-origin question (without taskId) still shows Open in conversation
  await app.keyboard.press("down");
  expect(selected(app, first)).toBe(true);
  expect(app.shows("label:Open in conversation")).toBe(true);
  expect(app.shows("label:Open task")).toBe(false);
});
