import { expect, open, test } from "nsh/test";

// Every task takes a comment, as on the web: what it then does is the host's (a task not running
// is woken to carry on, a running one reads it in the run that is going, a task not worked on any
// more or a parent only keeps it). A parent says over its box that its comment starts no run.
const fixture = "./fixtures/task-comment.tsx";

const surfaces = [
  ["panel", 1440],
  ["page", 1440],
  ["page", 1024],
  ["page", 390],
] as const;

const states = [
  "in_review",
  "done",
  "blocked",
  "backlog",
  "cancelled",
  "archived",
  "waiting",
  "running",
  "parent",
] as const;

const parentHint = "Discuss here; to change a step, say so on that subtask";

async function openOn(
  surface: string,
  width: number,
  state: string,
  host: "new" | "old" | "blind" = "new",
) {
  const app = await open(fixture, {
    width,
    height: 900,
    locale: "en-US",
    platform: "web",
    storage: { surface, state, host },
  });
  await app.waitFor("text:Build the login API");
  return app;
}

test("phone review opens above the reply box and outside the task scroll area", async () => {
  const app = await openOn("page", 390, "review");
  await app.press("id:task-view-changes");
  await app.waitFor("text:Workspace changes");
  const dialog = app.layout("id:task-changes-dialog")!;
  expect(dialog.y + dialog.height).toBe(900);
  expect(app.layout("id:task-changes-refresh")!.y).toBeGreaterThan(0);
});

for (const [surface, width] of surfaces)
  for (const state of states)
    test(`${surface} at ${width}px: a task that is ${state} takes a comment`, async () => {
      const app = await openOn(surface, width, state);
      const body = `A note on the ${state} task`;
      await app.type("label:Comment", body);
      await app.keyboard.press("enter");
      await app.waitUntil(() =>
        app.texts().includes(`Sent: tasks.comment t2 ${body}`),
      );
      // On its timeline, once.
      await app.waitFor(`text:${body}`);
      expect(app.texts().filter((text) => text === body)).toHaveLength(1);
      // The parent's line shows on a parent only.
      expect(app.texts().includes(parentHint)).toBe(state === "parent");
    });

for (const [surface, width] of surfaces)
  test(`${surface} at ${width}px: no parent's line while its executor's run is going`, async () => {
    // A run of the executor (one splitting the task) reads the comment.
    const app = await openOn(surface, width, "parent-splitting");
    await app.waitFor("label:Comment");
    expect(app.texts()).not.toContain(parentHint);
  });

test("the send button posts the comment too, on a task in review", async () => {
  const app = await openOn("page", 1440, "in_review");
  expect(app.enabled("label:Send comment")).toBe(false);
  await app.type("label:Comment", "One more case");
  expect(app.enabled("label:Send comment")).toBe(true);
  await app.press("label:Send comment");
  await app.waitUntil(() =>
    app.texts().includes("Sent: tasks.comment t2 One more case"),
  );
});

test("a comment is kept as the Markdown typed; ⇧⏎ is a new line, ⏎ is a list's own, ⏎ posts", async () => {
  const app = await openOn("page", 1440, "in_review");
  await app.type("label:Comment", "Checked on **all** sizes:");
  await app.keyboard.press("shift+enter");
  await app.type("label:Comment", "- desktop");
  // In a list ⏎ is a new item, and on an empty item it leaves the list: nothing is posted.
  await app.keyboard.press("enter");
  await app.type("label:Comment", "phone");
  await app.keyboard.press("enter");
  await app.keyboard.press("enter");
  await app.type("label:Comment", "Run `bun test` again");
  expect(app.texts().some((text) => text.includes("tasks.comment"))).toBe(
    false,
  );
  await app.keyboard.press("enter");
  await app.waitUntil(() =>
    app
      .texts()
      .includes(
        "Sent: tasks.comment t2 Checked on **all** sizes:\n\n- desktop\n- phone\n\nRun `bun test` again",
      ),
  );
});

test("the line under the box says what ⏎ and ⇧⏎ do", async () => {
  const app = await openOn("page", 1440, "in_review");
  await app.waitFor("text:⏎ send · ⇧⏎ new line");
});

for (const [surface, width] of surfaces)
  test(`${surface} at ${width}px: @ offers the task's agents first and the comment mentions the one picked`, async () => {
    const app = await openOn(surface, width, "in_review");
    // Ada runs the task; Lin is on the host (listed first there) but not in the task. ⏎ takes
    // the list's first row.
    await app.type("label:Comment", "@");
    await app.waitFor("label:Mention Lin");
    await app.keyboard.press("enter");
    await app.type("label:Comment", "please look");
    await app.press("label:Send comment");
    await app.waitUntil(() =>
      app
        .texts()
        .includes("Sent: tasks.comment t2 @Ada please look mentions=ada"),
    );
  });

// Files go with a comment as they go with a chat message: a pasted picture is a block in the box
// that uploads at once, the comment carries it, and its timeline shows it as the chat shows one.
for (const [surface, width] of surfaces)
  test(`${surface} at ${width}px: a pasted picture goes with the comment and shows on its timeline`, async () => {
    const app = await openOn(surface, width, "in_review");
    await app.type("label:Comment", "what is on this?");
    await app.paste("label:Comment", { files: ["assets/onboard.jpg"] });
    await app.waitFor("text:onboard.jpg");
    await app.waitUntil(() => app.enabled("label:Send comment"));
    await app.press("label:Send comment");
    await app.waitUntil(() =>
      app
        .texts()
        .includes("Sent: tasks.comment t2 what is on this? files=onboard.jpg"),
    );
    // The box is empty again, and the comment on the timeline has the picture.
    await app.waitUntil(() => !app.enabled("label:Send comment"));
    await app.waitFor("text:what is on this?");
    expect(app.count("label:Files of the comment")).toBe(1);
  });

test("a picture alone is a comment", async () => {
  const app = await openOn("page", 1440, "in_review");
  expect(app.shows("label:Attach files")).toBe(true);
  await app.paste("label:Comment", { files: ["assets/onboard.jpg"] });
  await app.waitFor("text:onboard.jpg");
  await app.waitUntil(() => app.enabled("label:Send comment"));
  await app.press("label:Send comment");
  await app.waitUntil(() =>
    app.texts().includes("Sent: tasks.comment t2  files=onboard.jpg"),
  );
});

test("a host that takes no files with a comment offers no ＋ and takes no pasted file", async () => {
  const app = await openOn("page", 1440, "in_review", "old");
  await app.waitFor("label:Comment");
  expect(app.shows("label:Attach files")).toBe(false);
  await app.paste("label:Comment", { files: ["assets/onboard.jpg"] });
  await app.type("label:Comment", "words only");
  await app.press("label:Send comment");
  await app.waitUntil(() =>
    app.texts().includes("Sent: tasks.comment t2 words only"),
  );
  expect(app.shows("text:onboard.jpg")).toBe(false);
});

test("a comment says so when its pictures reached the executor only as files", async () => {
  const app = await openOn("page", 1440, "in_review", "blind");
  await app.paste("label:Comment", { files: ["assets/onboard.jpg"] });
  await app.waitFor("text:onboard.jpg");
  await app.waitUntil(() => app.enabled("label:Send comment"));
  await app.press("label:Send comment");
  await app.waitFor(
    "text:Ada got the pictures as files only: the model doesn't take images.",
  );
});

// A comment goes at once: the box empties as it is sent, and the timeline shows it once at every
// moment, both while it is on its way and once the host's row (which comes before its answer,
// with the comment's client id) has taken its place.
async function openAnswering(answer: string, width = 1440) {
  const app = await open(fixture, {
    width,
    height: 900,
    locale: "en-US",
    platform: "web",
    storage: { surface: "page", state: "in_review", answer },
  });
  await app.waitFor("text:Build the login API");
  return app;
}

const shownOnce = (app: Awaited<ReturnType<typeof open>>, body: string) =>
  app.texts().filter((text) => text === body).length;

/** Whether the box is empty: its placeholder shows (`app.value` does not read the editor). */
const boxEmpty = (app: Awaited<ReturnType<typeof open>>) =>
  app.texts().some((text) => text.includes("Comment, @ an agent in this task"));

/** Whether the send button says it is busy (a comment on its way). */
const busy = (app: Awaited<ReturnType<typeof open>>) =>
  String(app.accessibility("label:Send comment")?.busy) === "true";

for (const [surface, width] of surfaces)
  test(`${surface} at ${width}px: a comment the host shows before it answers is on the timeline once, and the box is empty at once`, async () => {
    const app = await open(fixture, {
      width,
      height: 900,
      locale: "en-US",
      platform: "web",
      storage: { surface, state: "in_review", answer: "hold" },
    });
    await app.waitFor("text:Build the login API");
    await app.type("label:Comment", "Looks right to me");
    await app.keyboard.press("enter");
    // Sent: the host's row is there and its answer is not.
    await app.waitUntil(() =>
      app.texts().includes("Sent: tasks.comment t2 Looks right to me"),
    );
    expect(shownOnce(app, "Looks right to me")).toBe(1);
    expect(boxEmpty(app)).toBe(true);
    expect(busy(app)).toBe(true);
    await app.press("label:Answer");
    await app.waitUntil(() => !busy(app));
    expect(shownOnce(app, "Looks right to me")).toBe(1);
    expect(boxEmpty(app)).toBe(true);
  });

test("a comment the host never answers is on the timeline once; the button is busy and takes no second one", async () => {
  const app = await openAnswering("hang");
  await app.type("label:Comment", "Still there?");
  await app.press("label:Send comment");
  await app.waitUntil(() =>
    app.texts().includes("Sent: tasks.comment t2 Still there?"),
  );
  expect(shownOnce(app, "Still there?")).toBe(1);
  expect(boxEmpty(app)).toBe(true);
  expect(busy(app)).toBe(true);
  // Words typed meanwhile wait: neither ⏎ nor the button sends them while the first is on its way.
  await app.type("label:Comment", "And another");
  await app.keyboard.press("enter");
  await app.press("label:Send comment");
  expect(app.texts().filter((text) => text.startsWith("Ids: "))).toHaveLength(
    1,
  );
  expect(
    app
      .texts()
      .find((text) => text.startsWith("Ids: "))!
      .split(", "),
  ).toHaveLength(1);
  // The new words stay in the box, the first comment on the timeline, each once.
  expect(boxEmpty(app)).toBe(false);
  expect(shownOnce(app, "And another")).toBe(1);
  expect(shownOnce(app, "Still there?")).toBe(1);
});

test("a refused comment comes back to the box with its picture; Retry posts it again under the same id, once", async () => {
  const app = await openAnswering("fail");
  await app.type("label:Comment", "what is on this?");
  await app.paste("label:Comment", { files: ["assets/onboard.jpg"] });
  await app.waitFor("text:onboard.jpg");
  await app.waitUntil(() => app.enabled("label:Send comment"));
  await app.press("label:Send comment");
  // On the timeline, with its picture, and out of the box.
  expect(boxEmpty(app)).toBe(true);
  expect(shownOnce(app, "what is on this?")).toBe(1);
  expect(app.count("label:Files of the comment")).toBe(1);
  await app.press("label:Answer");
  // Refused: off the timeline, back in the box with its file, and the toast says so.
  await app.waitFor("text:Host rejected");
  // The words are the box's now (the picture inline after them); the timeline has neither.
  expect(boxEmpty(app)).toBe(false);
  expect(shownOnce(app, "what is on this?")).toBe(0);
  expect(
    app.texts().filter((text) => text.startsWith("what is on this?")),
  ).toHaveLength(1);
  expect(app.count("label:Files of the comment")).toBe(0);
  expect(app.shows("text:onboard.jpg")).toBe(true);
  await app.press("label:Retry");
  await app.waitUntil(() => app.count("label:Files of the comment") === 1);
  expect(shownOnce(app, "what is on this?")).toBe(1);
  expect(boxEmpty(app)).toBe(true);
  const ids = app
    .texts()
    .find((text) => text.startsWith("Ids: "))!
    .slice("Ids: ".length)
    .split(", ");
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(ids[1]);
});

test("a refused comment goes above what was written since, which stays", async () => {
  const app = await openAnswering("fail");
  await app.type("label:Comment", "First thought");
  await app.press("label:Send comment");
  await app.type("label:Comment", "Second thought");
  await app.press("label:Answer");
  await app.waitFor("text:Host rejected");
  // Both in the box (the timeline has neither), the refused one first.
  const texts = app.texts();
  expect(shownOnce(app, "First thought")).toBe(1);
  expect(shownOnce(app, "Second thought")).toBe(1);
  expect(texts.indexOf("First thought")).toBeLessThan(
    texts.indexOf("Second thought"),
  );
  expect(texts.indexOf("Activity")).toBeLessThan(
    texts.indexOf("First thought"),
  );
  expect(boxEmpty(app)).toBe(false);
});
