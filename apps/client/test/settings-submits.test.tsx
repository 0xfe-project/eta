import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const start = async (view: string) => {
  const app = await open("./fixtures/settings-submits.tsx", {
    platform: "macos",
    width: 1280,
    height: 1400,
    locale: "en-US",
  });
  await app.press(`label:show ${view}`);
  return app;
};

const line = (app: App, prefix: string) =>
  app.texts().find((text) => text.startsWith(prefix)) ?? "";

const calls = (app: App) =>
  line(app, "calls: ").slice("calls: ".length).split(" ; ").filter(Boolean);

const sent = async (app: App, count: number) => {
  await app.waitUntil(() => calls(app).length === count);
  expect(calls(app).length).toBe(count);
};

const quiet = (app: App) => {
  expect(line(app, "banner: ")).toBe("banner: ");
  expect(line(app, "toasts: ")).toBe("toasts: ");
};

const banner = async (app: App) => {
  await app.waitUntil(() => line(app, "banner: ") !== "banner: ");
  expect(line(app, "banner: ")).toContain("Host said no");
  expect(line(app, "toasts: ")).toBe("toasts: ");
};

const inline = async (app: App, text: string) => {
  await app.waitUntil(() => app.texts().includes(text));
  quiet(app);
};

const press = (app: App, target: string) => app.press(target).catch(() => {});

const react = "label:Review finished tasks";
const captain = "label:Let Captain review and accept tasks";

for (const view of ["tasks-legacy", "tasks-next"]) {
  test(`${view}: every setting shares one save, a refusal shows in the banner and can be retried`, async () => {
    const app = await start(view);
    await app.press(react);
    await press(app, react);
    await press(app, captain);
    await sent(app, 1);
    expect(calls(app)).toEqual(['tasks.setSettings{"reactToResults":true}']);
    await app.press("label:refuse");
    await banner(app);

    await app.press(captain);
    await sent(app, 2);
    expect(calls(app)[1]).toBe('tasks.setSettings{"captainAcceptance":true}');
    await app.waitFor("text:banner: ");
    await app.press("label:resolve");
  });

  test(`${view}: a number typed while a save runs is dropped, and a partial timeout is sent`, async () => {
    const app = await start(view);
    const wake = "label:Maximum automatic wake-ups";
    await app.press("label:Handle unanswered drafts automatically");
    await sent(app, 1);
    await app.clear(wake);
    await app.type(wake, "25");
    await app.keyboard.press("enter");
    await app.waitUntil(() => app.value(wake) === "10");
    await sent(app, 1);
    await app.press("label:resolve");
    await app.clear(wake);
    await app.type(wake, "30");
    await app.keyboard.press("enter");
    await sent(app, 2);
    expect(calls(app)).toEqual([
      'tasks.setSettings{"draftTimeout":{"enabled":true}}',
      'tasks.setSettings{"maxAutoWakeLimit":30}',
    ]);
  });
}

for (const view of ["tasks-legacy", "tasks-next"]) {
  test(`${view}: leaving a field clears the minutes refusal and keeps the wake-limit one`, async () => {
    const app = await start(view);
    const minutes = "label:Wait before handling";
    const wake = "label:Maximum automatic wake-ups";
    const badMinutes = "Enter a whole number of minutes from 1 to 1440.";
    const badWake = "Enter a whole number of wake-ups from 10 to 100.";
    await app.clear(minutes);
    await app.type(minutes, "0");
    await app.keyboard.press("enter");
    await app.waitFor(`text:${badMinutes}`);
    await app.keyboard.press("tab");
    await app.keyboard.press("tab");
    await app.waitUntil(() => !app.texts().includes(badMinutes));
    await app.clear(wake);
    await app.type(wake, "9");
    await app.keyboard.press("enter");
    await app.waitFor(`text:${badWake}`);
    await app.keyboard.press("tab");
    await app.keyboard.press("tab");
    await app.waitUntil(() => app.value(wake) === "10");
    expect(app.texts()).toContain(badWake);
    expect(calls(app)).toEqual([]);
  });
}

const loopback = {
  "network-legacy": "label:Allow local services (localhost)",
  "network-next": "label:Allow local services (localhost)",
};
const add = "label:Add";
const entry = "label:Allowed addresses";
const key = "label:API key";
const save = "label:Save key";

for (const [view, portText, remove] of [
  ["network-legacy", "Not a valid port (1–65535)", "label:Remove 10.0.0.0/8"],
  ["network-next", "not a valid port (1–65535)", "label:Remove"],
] as const) {
  test(`${view}: one private network change at a time, the refusal inline, the draft kept until it lands`, async () => {
    const app = await start(view);
    await app.type(entry, "10.1.0.0/16");
    await app.press(add);
    await press(app, add);
    await press(app, loopback[view]);
    await press(app, remove);
    await sent(app, 1);
    expect(calls(app)).toEqual([
      'providers.setPrivateNetwork{"revision":"rev-1","allow":["10.0.0.0/8","10.1.0.0/16"],"loopback":false}',
    ]);
    await app.press("label:refuse");
    await inline(app, portText);
    expect(app.value(entry)).toBe("10.1.0.0/16");

    await app.press(add);
    await sent(app, 2);
    await app.waitUntil(() => !app.texts().includes(portText));
    await app.press("label:resolve");
    await app.waitUntil(() => app.value(entry) === "");
    quiet(app);

    await app.press(loopback[view]);
    await sent(app, 3);
    expect(calls(app)[2]).toBe(
      'providers.setPrivateNetwork{"revision":"rev-1","allow":["10.0.0.0/8"],"loopback":true}',
    );
    await app.press("label:refuse");
    await inline(app, portText);
    await app.type(entry, "x");
    await app.waitUntil(() => !app.texts().includes(portText));
  });

  test(`${view}: web search has its own lock and inline refusal, the key stays until saved`, async () => {
    const app = await start(view);
    await app.type(key, " secret ");
    await app.press(save);
    await press(app, save);
    await sent(app, 1);
    expect(calls(app)).toEqual([
      'providers.setWebSearch{"revision":"rev-1","mode":"provider","provider":"brave","apiKey":"secret"}',
    ]);
    await app.press(loopback[view]);
    await sent(app, 2);
    await app.press("label:refuse");
    await inline(app, "Host said no");
    expect(app.value(key)).toBe(" secret ");
    await app.press("label:resolve");

    await app.press(save);
    await sent(app, 3);
    await app.waitUntil(() => !app.texts().includes("Host said no"));
    await app.press("label:resolve");
    await app.waitUntil(() => app.value(key) === "");
    quiet(app);
  });
}

test("legacy auto-archive: one save at a time, a refusal shows in the banner", async () => {
  const app = await start("archive-legacy");
  const menu = "label:Auto-archive quiet period";
  await app.press(menu);
  await app.press("label:3 days");
  await sent(app, 1);
  await app.waitFor("text:Saving…");
  await app.press(menu);
  await press(app, "label:30 days");
  await sent(app, 1);
  expect(calls(app)).toEqual(['tasks.setSettings{"archiveAfterDays":3}']);
  await app.press("label:refuse");
  await banner(app);
  await app.press(menu);
  await app.press("label:30 days");
  await sent(app, 2);
});

test("next auto-archive: one save at a time, a refusal shows inline and clears on retry", async () => {
  const app = await start("archive-next");
  const menu = "label:Auto-archive quiet period";
  await app.press(menu);
  await app.press("label:3 days");
  await sent(app, 1);
  await app.press(menu);
  await press(app, "label:30 days");
  await sent(app, 1);
  expect(calls(app)).toEqual(['tasks.setSettings{"archiveAfterDays":3}']);
  await app.press("label:refuse");
  await inline(app, "Host said no");
  await app.press(menu);
  await app.press("label:30 days");
  await sent(app, 2);
  await app.waitUntil(() => !app.texts().includes("Host said no"));
});

test("next archived: a restore shows at once and a refusal brings the row back with its reason", async () => {
  const app = await start("archive-next");
  await app.press("id:next-restore-task-t-arch");
  await sent(app, 1);
  expect(calls(app)).toEqual(['tasks.unarchive{"taskId":"t-arch"}']);
  expect(app.shows("id:next-restore-task-t-arch")).toBe(false);
  expect(line(app, "rows: ")).toContain("task=restoring");
  await app.press("label:refuse");
  await inline(app, "Host said no");
  expect(app.shows("id:next-restore-task-t-arch")).toBe(true);
  expect(line(app, "rows: ")).toContain("task=archived");

  await app.press("label:Restore >> nth=1");
  await sent(app, 2);
  expect(calls(app)[1]).toBe(
    'conversations.update{"conversationId":"c-arch","archived":false}',
  );
  expect(app.texts()).not.toContain("Old chat");
  expect(line(app, "rows: ")).toContain("chat=restoring");
  await app.waitUntil(() => !app.texts().includes("Host said no"));
  await app.press("label:refuse");
  await inline(app, "Host said no");
  expect(app.texts()).toContain("Old chat");
  expect(line(app, "rows: ")).toContain("chat=archived");
});

test("next archived delete: confirms once, keeps the dialog and reason on refusal, closes on success", async () => {
  const app = await start("archive-next");
  const modal = "id:next-delete-archived-task-modal";
  const confirm = "id:next-delete-archived-task-confirm";
  await app.press("id:next-delete-archived-task-t-arch");
  await app.press(confirm);
  await press(app, confirm);
  await sent(app, 1);
  expect(calls(app)).toEqual(['tasks.delete{"taskId":"t-arch"}']);
  await app.waitFor("label:refuse");
  await app.press("label:refuse");
  await inline(app, "Host said no");
  expect(app.shows(modal)).toBe(true);
  await app.press(confirm);
  await sent(app, 2);
  await app.waitFor("label:resolve");
  await app.press("label:resolve");
  await app.waitUntil(() => !app.shows(modal));
});

test("legacy archived delete: confirms once and a refusal shows in the banner", async () => {
  const app = await start("archive-legacy");
  await app.press("label:#9 Archived cleanup");
  await app.press("label:Delete…");
  await app.press("label:Delete");
  await press(app, "label:Delete");
  await sent(app, 1);
  await app.waitFor("label:refuse");
  await app.press("label:refuse");
  await banner(app);
  await app.press("label:Delete");
  await sent(app, 2);
  await app.waitFor("label:resolve");
  await app.press("label:resolve");
  await app.waitUntil(() => !app.shows("label:Delete"));
});

test("legacy archived restore: a refusal toasts, and its retry works after leaving the page", async () => {
  const app = await start("archive-legacy");
  await app.press("label:Restore");
  await sent(app, 1);
  expect(line(app, "rows: ")).toContain("task=restoring");
  await app.press("label:show none");
  await app.press("label:refuse");
  await app.waitFor("text:Couldn’t save");
  expect(line(app, "banner: ")).toBe("banner: ");
  expect(app.texts()).toContain("Host said no");
  await app.press("id:toast >> label:Retry");
  await sent(app, 2);
  expect(calls(app)[1]).toBe('tasks.unarchive{"taskId":"t-arch"}');
  expect(line(app, "rows: ")).toContain("task=restoring");
});
