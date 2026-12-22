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

test("next edit modal: one save at a time, a refusal shows in the banner", async () => {
  const app = await start("edit");
  await app.press("id:next-task-edit-save");
  expect(await app.enabled("id:next-task-edit-save")).toBe(false);
  await app.submit("id:next-task-edit-title");
  await sent(app, "tasks.update", 1);
  expect(line(app, "events:")).toBe("events: ");
  expect(app.shows("id:next-task-edit-modal")).toBe(true);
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
    await app.press("label:Retry");
    await sent(app, "tasks.archive", 2);
  });
}
