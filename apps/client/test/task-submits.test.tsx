import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const start = async (view: string) => {
  const app = await open("./fixtures/task-submits.tsx", {
    platform: "macos",
    width: 1280,
    height: 900,
    locale: "en-US",
  });
  await app.press(`label:show ${view}`);
  await app.waitFor("label:refuse");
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

const row = (app: App) => line(app, "row:").slice("row: ".length);

const becomes = async (app: App, expected: string) => {
  await app.waitUntil(() => row(app).startsWith(expected));
  expect(row(app).startsWith(expected)).toBe(true);
};

const sent = async (app: App, op: string, count: number) => {
  await app.waitUntil(() => calls(app, op) === count);
  expect(calls(app, op)).toBe(count);
};

const banner = async (app: App) => {
  await app.waitUntil(() => line(app, "banner:") !== "banner: ");
  expect(line(app, "toasts:")).toBe("toasts: ");
};

for (const [view, press] of [
  ["new-legacy", "label:Create"],
  ["new-next", "id:next-create-submit"],
] as const) {
  test(`${view}: one create at a time, a refusal shows in the banner and can be retried`, async () => {
    const app = await start(view);
    await app.press(press);
    await app.press(press).catch(() => {});
    await sent(app, "tasks.create", 1);
    await app.press("label:refuse");
    await banner(app);

    await app.press(press);
    await sent(app, "tasks.create", 2);
    await app.press("label:resolve");
    await app.waitFor("text:banner: ");
    await app.waitUntil(() => line(app, "events:").includes(":made"));
  });
}

test("legacy detail: one lock spans the task's operations", async () => {
  const app = await start("detail-legacy");
  await app.press("label:Must be done >> nth=0");
  await sent(app, "tasks.addDependency", 1);
  await app.press("label:Remove prerequisite #2");
  await app.press("label:refuse");
  await banner(app);
  expect(calls(app, "tasks.removeDependency")).toBe(0);

  await app.press("label:Remove prerequisite #2");
  await app.press("label:Remove prerequisite #3");
  await sent(app, "tasks.removeDependency", 1);
  await app.press("label:resolve");
  await app.press("label:Remove prerequisite #3");
  await sent(app, "tasks.removeDependency", 2);
});

test("legacy detail: waiting for another task adds it, then lifts the cancelled ones one by one, under the page's lock", async () => {
  const app = await start("stuck");
  await app.press("label:Wait for another task…");
  await app.press("label:#4 Another");
  await sent(app, "tasks.addDependency", 1);
  expect(argsOf(app, "tasks.addDependency")).toEqual([
    { taskId: "t1", dependsOn: "t4" },
  ]);
  expect(calls(app, "tasks.removeDependency")).toBe(0);
  await app.keyboard.press("f8");
  await sent(app, "tasks.removeDependency", 1);
  await app.keyboard.press("f9");
  await banner(app);
  expect(calls(app, "tasks.removeDependency")).toBe(1);
  expect(argsOf(app, "tasks.removeDependency")).toEqual([
    { taskId: "t1", dependsOn: "t2" },
  ]);
  expect(app.shows("label:#4 Another")).toBe(true);

  await app.press("label:#4 Another");
  await app.keyboard.press("f8");
  await app.keyboard.press("f8");
  await app.keyboard.press("f8");
  await app.waitUntil(() => !app.shows("label:#4 Another"));
  expect(argsOf(app, "tasks.removeDependency").slice(1)).toEqual([
    { taskId: "t1", dependsOn: "t2" },
    { taskId: "t1", dependsOn: "t3" },
  ]);
});

test("legacy detail: starting now in flight holds back the rail's own removal", async () => {
  const app = await start("stuck");
  await app.press("label:Don’t wait, start now");
  await sent(app, "tasks.removeDependency", 1);
  await app.press("label:Remove prerequisite #3");
  await app.press("label:resolve");
  await sent(app, "tasks.removeDependency", 2);
  expect(argsOf(app, "tasks.removeDependency")).toEqual([
    { taskId: "t1", dependsOn: "t2" },
    { taskId: "t1", dependsOn: "t3" },
  ]);
});

test("legacy detail: stopping and archiving waits for the host and holds the page's other buttons", async () => {
  const app = await start("running");
  await app.press("label:Task actions");
  await app.press("label:Archive");
  await app.press("role:button >> text:Stop and archive");
  await sent(app, "tasks.archive", 1);
  expect(argsOf(app, "tasks.archive")).toEqual([
    { taskId: "t1", stopRuns: true },
  ]);
  expect(row(app).split("|")[2]).toBe("listed");
  await app.keyboard.press("escape");
  await app.press("label:Remove prerequisite #2");
  expect(calls(app, "tasks.removeDependency")).toBe(0);
  await app.press("label:resolve");
  await app.waitUntil(() => !app.shows("label:Task actions"));
});

test("legacy board: a move asks first, sends nothing when refused, and lands at once when confirmed", async () => {
  const app = await start("board-legacy");
  const drag = async () => {
    const card = app.layout("label:Submit task")!;
    const column = app.layout("label:In progress")!;
    await app.drag("label:Submit task", {
      x: column.x + column.width / 2 - (card.x + card.width / 2),
      y: column.y + 80 - (card.y + card.height / 2),
    });
  };
  await drag();
  await app.waitFor("label:Cancel");
  await app.press("label:Cancel");
  await app.waitUntil(() => !app.shows("label:Cancel"));
  expect(calls(app, "tasks.update")).toBe(0);

  await drag();
  await app.waitFor("label:Cancel");
  await app.press("label:Move");
  await sent(app, "tasks.update", 1);
  expect(argsOf(app, "tasks.update")).toEqual([
    { taskId: "t1", status: "in_progress", start: true },
  ]);
  await becomes(app, "in_progress|");
});

test("next board: a dragged card moves only once the host says so", async () => {
  const app = await start("board-next");
  await app.press("id:next-tasks-display-btn");
  await app.press("id:next-display-view-board");
  await app.press("id:next-tasks-display-btn");
  await app.waitFor("id:next-tasks-board");
  const card =
    app.layout("id:next-board-card-task-t1") ??
    app.layout("id:next-board-card-t1")!;
  const column = app.layout("id:next-board-col-in_progress")!;
  await app.drag("id:next-board-card-t1", {
    x: column.x + column.width / 2 - (card.x + card.width / 2),
    y: column.y + column.height / 2 - (card.y + card.height / 2),
  });
  await sent(app, "tasks.update", 1);
  expect(row(app).startsWith("todo|")).toBe(true);
});

test("legacy tasks saves its view and list grouping across reload", async () => {
  const opts = {
    platform: "macos",
    width: 1280,
    height: 900,
    locale: "en-US",
  } as const;
  const app = await open("./fixtures/task-submits.tsx", opts);
  await app.press("label:show board-legacy");
  await app.waitFor("label:refuse");
  await app.waitFor("label:In progress");

  await app.press("label:List");
  await app.waitFor("text:Group: Part of");
  await app.press("label:Group tasks by");
  await app.waitFor("label:Status");
  await app.press("label:Status");
  await app.waitFor("text:Group: Status");
  await app.waitUntil(() => Boolean(app.storage()["eta.tasks.display.v1"]));
  expect(JSON.parse(app.storage()["eta.tasks.display.v1"]!)).toMatchObject({
    view: "list",
    groupBy: "status",
  });

  const saved = app.storage();
  app.dispose();

  const reopened = await open("./fixtures/task-submits.tsx", {
    ...opts,
    storage: saved,
  });
  await reopened.press("label:show board-legacy");
  await reopened.waitFor("label:refuse");
  await reopened.waitFor("text:Group: Status");
  expect(reopened.shows("label:In progress")).toBe(false);
  reopened.dispose();
});

test("next detail: status and title show at once, the description when the host has it", async () => {
  const app = await start("detail-next");
  await app.press("id:next-modal-status-btn");
  await app.press("id:next-modal-status-in_progress");
  await sent(app, "tasks.update", 1);
  await becomes(app, "in_progress|");
  await app.press("label:resolve");

  await app.press("id:next-modal-edit-title-btn");
  await app.clear("id:next-modal-title-input");
  await app.type("id:next-modal-title-input", "Renamed");
  await app.press("id:next-modal-title-save");
  await sent(app, "tasks.update", 2);
  await app.waitUntil(() => row(app).split("|")[1] === "Renamed");
  await app.press("label:resolve");

  await app.press("id:next-modal-edit-desc-btn");
  await app.clear("id:next-modal-desc-input");
  await app.type("id:next-modal-desc-input", "Rewritten");
  await app.press("id:next-modal-desc-save");
  await sent(app, "tasks.update", 3);
  expect(row(app).split("|")[3]).toBe("Body");
});

test("next pane: a status shows at once", async () => {
  const app = await start("pane-next");
  await app.press("id:next-task-detail-status-btn");
  await app.press("id:next-pane-status-in_progress");
  await sent(app, "tasks.update", 1);
  await becomes(app, "in_progress|");
});

test("next detail: rerun asks and then reruns", async () => {
  const app = await start("detail-next");
  await app.press("id:next-modal-rerun");
  await app.press("id:next-task-run-confirm-submit");
  await sent(app, "tasks.rerun", 1);
  expect(argsOf(app, "tasks.rerun")).toEqual([{ taskId: "t1" }]);
});

test("next detail: stopping and archiving takes the row out at once", async () => {
  const app = await start("running-next");
  await app.press("id:next-modal-archive");
  await app.press("id:next-modal-archive-confirm-btn");
  await sent(app, "tasks.archive", 1);
  expect(argsOf(app, "tasks.archive")).toEqual([
    { taskId: "t1", stopRuns: true },
  ]);
  await app.waitUntil(() => row(app).split("|")[2] === "archived");
});

test("next plan: a dragged wait points the right way, and a second press keeps the dialog open", async () => {
  const app = await start("plan");
  const from = app.layout("id:next-plan-handle-t2")!;
  const to = app.layout("id:next-plan-node-t3")!;
  await app.drag("id:next-plan-handle-t2", {
    x: to.x + to.width / 2 - (from.x + from.width / 2),
    y: to.y + to.height / 2 - (from.y + from.height / 2),
  });
  await sent(app, "tasks.addDependency", 1);
  expect(argsOf(app, "tasks.addDependency")).toEqual([
    { taskId: "t3", dependsOn: "t2" },
  ]);
  await app.press("label:resolve");

  await app.press("id:next-plan-handle-t2");
  await app.press("id:next-plan-dep-candidate-t3");
  await app.press("id:next-plan-dep-candidate-t3");
  await sent(app, "tasks.addDependency", 2);
  expect(app.shows("id:next-plan-add-dep-modal")).toBe(true);
  await app.keyboard.press("f8");
  await app.waitUntil(() => !app.shows("id:next-plan-add-dep-modal"));
});

test("next edit modal: one save at a time, a refusal shows in the banner", async () => {
  const app = await start("edit");
  await app.clear("id:next-task-edit-title");
  await app.type("id:next-task-edit-title", "Renamed");
  await app.press("id:next-task-edit-save");
  expect(await app.enabled("id:next-task-edit-save")).toBe(false);
  await app.submit("id:next-task-edit-title");
  await sent(app, "tasks.update", 1);
  expect(line(app, "events:")).toBe("events: ");
  expect(app.shows("id:next-task-edit-modal")).toBe(true);
  expect(row(app).split("|")[1]).toBe("Submit task");
  await app.press("label:refuse");
  await banner(app);
  await app.waitFor("text:events: saved");

  await app.press("label:show edit");
  await app.waitFor("label:refuse");
  await app.press("id:next-task-edit-save");
  await sent(app, "tasks.update", 2);
});

test("next delete modal: one delete at a time, and a refused one stays open to retry", async () => {
  const app = await start("delete");
  await app.press("id:next-task-confirm-delete");
  await app.press("id:next-task-confirm-delete");
  await sent(app, "tasks.delete", 1);
  await app.press("label:refuse");
  await banner(app);
  expect(line(app, "events:")).toBe("events: ");

  await app.press("id:next-task-confirm-delete");
  await sent(app, "tasks.delete", 2);
  await app.press("label:resolve");
  await app.waitFor("text:events: deleted");
  expect(app.shows("id:next-task-delete-modal")).toBe(false);
});

test("next return modal: a comment then the move as one submit, the failed step said in the dialog", async () => {
  const app = await start("return");
  await app.type("id:next-task-return-input", "Redo it");
  await app.press("id:next-task-return-submit");
  expect(await app.enabled("id:next-task-return-submit")).toBe(false);
  await sent(app, "tasks.comment", 1);
  await app.press("label:resolve");
  await sent(app, "tasks.update", 1);
  await app.press("label:refuse");
  await app.waitFor("text:refused update");
  expect(line(app, "banner:")).toBe("banner: ");
  expect(line(app, "toasts:")).toBe("toasts: ");
  expect(app.shows("id:next-task-return-modal")).toBe(true);

  await app.press("id:next-task-return-submit");
  await sent(app, "tasks.comment", 2);
  expect(app.shows("text:refused update")).toBe(false);
});

test("next stop: each run stops on its own and only once while in flight", async () => {
  const app = await start("runs");
  await app.press("id:next-task-live-stop-r1");
  expect(await app.enabled("id:next-task-live-stop-r1")).toBe(false);
  await sent(app, "tasks.interrupt", 1);
  await app.press("id:next-task-live-stop-r2");
  await sent(app, "tasks.interrupt", 2);
  await app.press("label:refuse");
  await banner(app);
  await app.press("id:next-task-live-stop-r1");
  await sent(app, "tasks.interrupt", 3);
});

const closed = {
  "detail-legacy": "label:Task actions",
  "detail-next": "id:next-modal-archive",
};

const archive = {
  "detail-legacy": async (app: App) => {
    await app.press("label:Task actions");
    await app.press("label:Archive");
    await app.press("role:button >> text:Archive");
  },
  "detail-next": async (app: App) => {
    await app.press("id:next-modal-archive");
    await app.press("id:next-modal-archive-confirm-btn");
  },
};

for (const view of ["detail-legacy", "detail-next"] as const) {
  test(`${view}: an archive can be undone after the detail closed`, async () => {
    const app = await start(view);
    await archive[view](app);
    await sent(app, "tasks.archive", 1);
    await app.waitUntil(() => row(app).split("|")[2] === "archived");
    expect(app.shows(closed[view])).toBe(false);
    await app.waitFor("label:Undo");
    await app.press("label:Undo");
    expect(calls(app, "tasks.unarchive")).toBe(0);
    await app.press("label:resolve");
    await sent(app, "tasks.unarchive", 1);
    await app.press("label:refuse");
    await app.waitFor("text:banner: ");
    expect(line(app, "toasts:")).not.toContain("refused");
  });

  test(`${view}: a refused archive offers Retry after the detail closed`, async () => {
    const app = await start(view);
    await archive[view](app);
    await sent(app, "tasks.archive", 1);
    await app.press("label:refuse");
    await app.waitFor("text:Could not archive the task");
    expect(line(app, "banner:")).toBe("banner: ");
    expect(app.shows(closed[view])).toBe(false);
    await app.waitUntil(() => row(app).split("|")[2] === "listed");
    await app.press("label:Undo");
    await app.press("label:Retry");
    await sent(app, "tasks.archive", 2);
    expect(calls(app, "tasks.unarchive")).toBe(0);
  });
}
