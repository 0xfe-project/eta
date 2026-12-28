import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const FAILED = "That didn't go through";
const RELEASED = "Ada stopped. Next reply starts a new process";
const NOT_RUNNING = "No active process for Ada.";

const start = async (view: string) => {
  const app = await open("./fixtures/conversation-submits.tsx", {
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

const events = (app: App) => line(app, "events:");

const sent = async (app: App, op: string, count: number) => {
  await app.waitUntil(() => calls(app, op) === count);
  expect(calls(app, op)).toBe(count);
};

const happened = async (app: App, event: string) => {
  await app.waitUntil(() => events(app).includes(event));
  expect(events(app)).toContain(event);
};

const resolve = (app: App) => app.keyboard.press("f8");
const answerNo = (app: App) => app.keyboard.press("f7");
const refuse = (app: App) => app.keyboard.press("f9");

const banner = async (app: App) => {
  await app.waitUntil(() => line(app, "banner:") !== "banner: ");
  expect(line(app, "toasts:")).toBe("toasts: ");
};

const inline = async (app: App, text: string) => {
  await app.waitUntil(() => app.texts().some((shown) => shown.includes(text)));
  expect(line(app, "banner:")).toBe("banner: ");
  expect(line(app, "toasts:")).toBe("toasts: ");
};

const pressAgain = (app: App, selector: string) =>
  app.press(selector).catch(() => {});

const disabled = (app: App, selector: string) =>
  app.accessibility(selector)?.disabled === true;

test("legacy invite: one at a time, a refusal shows in the banner, then it closes on success", async () => {
  const app = await start("l-invite");
  await app.press("label:Cy");
  await app.press("label:Invite 1");
  await pressAgain(app, "label:Invite 1");
  await sent(app, "conversations.invite", 1);
  expect(argsOf(app, "conversations.invite")).toEqual([
    { conversationId: "group", agentIds: ["cy"] },
  ]);
  await refuse(app);
  await banner(app);
  expect(events(app)).not.toContain("closed");

  await app.press("label:Invite 1");
  await sent(app, "conversations.invite", 2);
  await resolve(app);
  await happened(app, "l-invite:closed");
});

test("legacy remove: a refusal stays in the dialog and it can be pressed again", async () => {
  const app = await start("l-remove");
  await app.press("label:Remove member");
  await pressAgain(app, "label:Remove member");
  await sent(app, "conversations.remove", 1);
  expect(argsOf(app, "conversations.remove")).toEqual([
    { conversationId: "group", agentId: "ada" },
  ]);
  await refuse(app);
  await inline(app, FAILED);

  await app.press("label:Remove member");
  await sent(app, "conversations.remove", 2);
  await resolve(app);
  await happened(app, "l-remove:closed");
});

test("legacy member menu: compaction and restart block each other and report their outcomes", async () => {
  const app = await start("l-list");
  const menu = () => app.press("label:Actions for Ada");
  await menu();
  await app.press("label:Compact context");
  await sent(app, "sessions.compact", 1);
  expect(argsOf(app, "sessions.compact")).toEqual([{ session: "s-ada" }]);
  expect(line(app, "timeouts:")).toBe("timeouts: 600000");
  await menu();
  expect(disabled(app, "label:Compacting…")).toBe(true);
  expect(disabled(app, "label:Restart agent process")).toBe(true);
  await app.keyboard.press("escape");
  await refuse(app);
  await app.waitUntil(() =>
    line(app, "toasts:").includes("Could not compact Ada's context"),
  );
  expect(line(app, "banner:")).toBe("banner: ");

  await menu();
  await app.press("label:Compact context");
  await sent(app, "sessions.compact", 2);
  await resolve(app);
  await app.waitUntil(() =>
    line(app, "toasts:").includes("Compacted Ada's context"),
  );

  await menu();
  await app.press("label:Restart agent process");
  await sent(app, "conversations.releaseSession", 1);
  expect(argsOf(app, "conversations.releaseSession")).toEqual([
    { conversationId: "group", agentId: "ada", sessionId: "s-ada" },
  ]);
  await menu();
  expect(disabled(app, "label:Restart agent process")).toBe(true);
  expect(disabled(app, "label:Compact context")).toBe(true);
  await app.keyboard.press("escape");
  await refuse(app);
  await app.waitUntil(() => line(app, "banner:") !== "banner: ");

  await menu();
  await app.press("label:Restart agent process");
  await sent(app, "conversations.releaseSession", 2);
  await resolve(app);
  await app.waitUntil(() => line(app, "toasts:").includes(RELEASED));
  expect(line(app, "toasts:")).toContain(RELEASED);
  expect(line(app, "tones:").endsWith("green")).toBe(true);
  expect(line(app, "banner:")).toBe("banner: ");

  await menu();
  await app.press("label:Restart agent process");
  await sent(app, "conversations.releaseSession", 3);
  await answerNo(app);
  await app.waitUntil(() => line(app, "toasts:").includes(NOT_RUNNING));
  expect(line(app, "toasts:")).toContain(NOT_RUNNING);
  expect(line(app, "tones:").endsWith("blue")).toBe(true);
});

test("legacy member menu: a restart greys only the member being restarted", async () => {
  const app = await start("l-pair");
  await app.press("label:Actions for Ada");
  await app.press("label:Restart agent process");
  await sent(app, "conversations.releaseSession", 1);
  await app.press("label:Actions for Bo");
  expect(disabled(app, "label:Compact context")).toBe(false);
});

test("next member cards: each stop goes out, without waiting for the other", async () => {
  const app = await start("n-working");
  for (const [member, count] of [
    ["ada", 1],
    ["bo", 2],
  ] as const) {
    await app.press(`id:next-member-menu-${member}`);
    await app.press(`id:next-member-action-stop-${member}`);
    await sent(app, "conversations.stop", count);
  }
  expect(argsOf(app, "conversations.stop")).toEqual([
    { conversationId: "group" },
    { conversationId: "group" },
  ]);
});

test("legacy member menu: make steward sends the member and reports a refusal in the banner", async () => {
  const app = await start("l-list");
  await app.press("label:Actions for Ada");
  await app.press("label:Make steward");
  await sent(app, "conversations.setSteward", 1);
  expect(argsOf(app, "conversations.setSteward")).toEqual([
    { conversationId: "group", agentId: "ada" },
  ]);
  await refuse(app);
  await banner(app);
});

for (const [view, field, save] of [
  ["l-rename", "label:Group name", "label:Save"],
  ["n-rename", "id:next-rename-group-input", "id:next-rename-group-save"],
] as const) {
  test(`${view}: one rename at a time, a refusal shows in the dialog and it can be saved again`, async () => {
    const app = await start(view);
    await app.clear(field);
    await app.type(field, "Ship");
    await app.press(save);
    await pressAgain(app, save);
    await sent(app, "conversations.update", 1);
    expect(argsOf(app, "conversations.update")).toEqual([
      { conversationId: "group", name: "Ship" },
    ]);
    await refuse(app);
    await inline(app, FAILED);

    await app.press(save);
    await sent(app, "conversations.update", 2);
    await resolve(app);
    await happened(app, `${view}:closed`);
  });
}

for (const [view, confirm] of [
  ["l-archive", "label:Archive"],
  ["n-archive", "id:next-archive-group-confirm"],
] as const) {
  test(`${view}: a group with a reply running waits for the host, one archive at a time`, async () => {
    const app = await start(view);
    await app.press(confirm);
    await pressAgain(app, confirm);
    await sent(app, "conversations.update", 1);
    expect(argsOf(app, "conversations.update")).toEqual([
      { conversationId: "group", archived: true },
    ]);
    expect(line(app, "row:")).toBe("row: false");
    await refuse(app);
    await banner(app);
    expect(events(app)).not.toContain("archived");

    await app.press(confirm);
    await sent(app, "conversations.update", 2);
    await resolve(app);
    await happened(app, "archived:group");
    await happened(app, `${view}:closed`);
  });
}

for (const [view, confirm] of [
  ["l-reset", "label:Clear context"],
  ["n-reset", "id:next-reset-context-confirm"],
] as const) {
  test(`${view}: one reset at a time, a refusal shows in the banner and it closes on success`, async () => {
    const app = await start(view);
    await app.press(confirm);
    await pressAgain(app, confirm);
    await sent(app, "conversations.resetContext", 1);
    expect(argsOf(app, "conversations.resetContext")).toEqual([
      { conversationId: "group" },
    ]);
    await refuse(app);
    await banner(app);

    await app.press(confirm);
    await sent(app, "conversations.resetContext", 2);
    await resolve(app);
    await happened(app, `${view}:closed`);
  });
}

for (const view of ["l-held", "n-held"] as const) {
  const pull = "label:Pull back into the box: earlier";
  const drop = "label:Delete this one: earlier";
  test(`${view}: one recall per message, the outcome is told in place`, async () => {
    const app = await start(view);
    await app.press(pull);
    await pressAgain(app, drop);
    await sent(app, "conversations.recall", 1);
    expect(argsOf(app, "conversations.recall")).toEqual([
      { conversationId: "group", messageId: "h1" },
    ]);
    await refuse(app);
    await inline(app, `Could not pull it back: ${FAILED}`);
    await happened(app, "settled");
    expect(events(app)).not.toContain("pulled");

    await app.press(drop);
    await sent(app, "conversations.recall", 2);
    await refuse(app);
    await inline(app, `Could not delete it: ${FAILED}`);

    await app.press(pull);
    await sent(app, "conversations.recall", 3);
    await answerNo(app);
    await app.waitUntil(() =>
      app.texts().some((shown) => shown.startsWith("Ada ")),
    );
    expect(events(app)).not.toContain("pulled");

    await app.press(pull);
    await sent(app, "conversations.recall", 4);
    await resolve(app);
    await happened(app, "pulled");
  });

  test(`${view}: two messages recall side by side and the last one asked for shows it`, async () => {
    const app = await start(view);
    const told = (words: string) =>
      app.texts().filter((shown) => shown.includes(words)).length;
    if (view === "n-held") await app.press("label:+1 more queued · Expand");
    await app.press(pull);
    expect(told("pulling back…")).toBe(1);
    await app.press("label:Delete this one: later");
    await sent(app, "conversations.recall", 2);
    expect(argsOf(app, "conversations.recall")[1]).toEqual({
      conversationId: "group",
      messageId: "h2",
    });
    expect(told("deleting…")).toBe(1);
    expect(told("pulling back…")).toBe(0);
  });

  test(`${view}: a notice goes at the next ask, and by itself after a while`, async () => {
    const app = await start(view);
    const told = () =>
      app.texts().some((shown) => shown.startsWith("Could not"));
    await app.press(pull);
    await refuse(app);
    await inline(app, `Could not pull it back: ${FAILED}`);
    await app.press(drop);
    await sent(app, "conversations.recall", 2);
    expect(told()).toBe(false);
    await refuse(app);
    await inline(app, `Could not delete it: ${FAILED}`);
    await app.waitUntil(() => !told(), { timeout: 9000 });
    expect(told()).toBe(false);
  });
}

for (const [view, design] of [
  ["l-watch", "legacy"],
  ["n-watch", "next"],
] as const) {
  const cancel = `id:${design}-reply-watch-stop-w1`;
  test(`${view}: one cancel per wait, a refusal shows in the banner`, async () => {
    const app = await start(view);
    await app.press(`id:${design}-reply-watches-trigger-r1`);
    await app.waitFor(cancel);
    await app.press(cancel);
    await pressAgain(app, cancel);
    await sent(app, "conversations.cancelWatch", 1);
    expect(argsOf(app, "conversations.cancelWatch")).toEqual([
      { conversationId: "group", watchId: "w1" },
    ]);
    expect(disabled(app, cancel)).toBe(true);
    await refuse(app);
    await banner(app);
    expect(disabled(app, cancel)).toBe(false);
    await app.press(cancel);
    await sent(app, "conversations.cancelWatch", 2);
  });
}

test("legacy stop reply: a refusal shows in the banner and the button comes back, success keeps it off", async () => {
  const app = await start("l-recipients");
  const stop = "label:Stop Ada";
  await app.press(stop);
  await pressAgain(app, stop);
  await sent(app, "conversations.stop", 1);
  await refuse(app);
  await banner(app);
  expect(disabled(app, stop)).toBe(false);
  await app.press(stop);
  await sent(app, "conversations.stop", 2);
  await resolve(app);
  await app.waitFor("text:banner: ");
  expect(disabled(app, stop)).toBe(true);
});

for (const view of ["l-bg", "n-inspect"] as const) {
  const stop = "label:Stop · dev server";
  test(`${view}: a stop stays asked when taken and comes back when refused`, async () => {
    const app = await start(view);
    await app.press(stop);
    await pressAgain(app, stop);
    await sent(app, "sessions.stopTask", 1);
    expect(argsOf(app, "sessions.stopTask")).toEqual([
      { session: "s-ada", taskId: "bg-1" },
    ]);
    await refuse(app);
    await banner(app);
    expect(disabled(app, stop)).toBe(false);
    await app.press(stop);
    await sent(app, "sessions.stopTask", 2);
    await answerNo(app);
    await app.waitUntil(() => !disabled(app, stop));
    await app.press(stop);
    await sent(app, "sessions.stopTask", 3);
    await resolve(app);
    await app.waitFor("text:banner: ");
    expect(disabled(app, stop)).toBe(true);
  });
}

async function previewWithBo(app: App) {
  await app.press("label:Bo");
  await app.press("id:group-preview");
}

for (const [view, choose, create] of [
  ["l-new", "label:Fresh", "id:legacy-new-conversation-create"],
  ["n-new", "id:next-place-/work/fresh", "id:next-new-conversation-create"],
] as const) {
  test(`${view}: project then conversation is one submit that stops where it fails`, async () => {
    const app = await start(view);
    await app.press(choose);
    await previewWithBo(app);
    await app.press(create);
    await pressAgain(app, create);
    await sent(app, "projects.create", 1);
    expect(argsOf(app, "projects.create")).toEqual([
      { machineId: "m1", path: "/work/fresh" },
    ]);
    await refuse(app);
    await inline(app, "Error");
    expect(calls(app, "conversations.create")).toBe(0);

    await app.press(create);
    await sent(app, "projects.create", 2);
    await resolve(app);
    await sent(app, "conversations.create", 1);
    expect(argsOf(app, "conversations.create")).toEqual([
      { projectId: "p-new", agentIds: ["bo"], stewardId: "bo", name: "Fresh" },
    ]);
    await pressAgain(app, create);
    await refuse(app);
    await inline(app, "Error");
    expect(calls(app, "conversations.create")).toBe(1);
    expect(events(app)).not.toContain("opened");

    await app.press(create);
    expect(calls(app, "projects.create")).toBe(2);
    await sent(app, "conversations.create", 2);
    await resolve(app);
    await happened(app, "opened:c-new");
  });
}

const inFlight = async (app: App, choose: string, create: string) => {
  await app.press(choose);
  await previewWithBo(app);
  await app.press(create);
  await sent(app, "projects.create", 1);
};

const created = async (app: App) => {
  await resolve(app);
  await sent(app, "conversations.create", 1);
  return argsOf(app, "conversations.create")[0];
};

const legacyNew = () =>
  ["label:Fresh", "id:legacy-new-conversation-create"] as const;
const nextNew = () =>
  ["id:next-place-/work/fresh", "id:next-new-conversation-create"] as const;

for (const [view, [choose, create], bo, cy] of [
  ["l-new", legacyNew(), "label:Bo", "label:Cy"],
  ["n-new", nextNew(), "id:next-agent-bo", "id:next-agent-cy"],
] as const) {
  test(`${view}: member filters preserve the selection and steward in create`, async () => {
    const app = await start(view);
    await app.press(choose);
    expect(app.enabled("id:group-preview")).toBe(false);
    await app.press(bo);
    await app.waitFor("text:Selected: 1");
    await app.type("label:Search agent names", "  cY  ");
    await app.waitUntil(() => !app.shows(bo));
    await app.press(cy);

    await app.waitFor("text:Selected: 2");
    await app.press("label:Clear filters");
    await app.waitFor(bo);
    await app.press("label:Filter by model");
    await app.press("label:north:shared");
    await app.waitUntil(() => !app.shows(cy));
    expect(app.shows("text:Selected: 2")).toBe(true);
    await app.press("id:group-selected");
    await app.waitFor(cy);
    await app.press("id:group-preview");
    await app.press("label:Steward");
    await app.press("label:Cy");
    await app.press(create);
    await sent(app, "projects.create", 1);
    expect(await created(app)).toEqual({
      projectId: "p-new",
      name: "Fresh",
      agentIds: ["bo", "cy"],
      stewardId: "cy",
    });
  });
}

for (const [view, dee, cy, confirm] of [
  ["l-invite", "label:Dee", "label:Cy", "label:Invite 2"],
  [
    "n-members",
    "id:next-invite-candidate-dee",
    "id:next-invite-candidate-cy",
    "id:next-invite-confirm-btn",
  ],
] as const) {
  test(`${view}: invite filters preserve hidden selections in the submitted IDs`, async () => {
    const app = await start(view);
    if (view === "n-members") await app.press("id:next-invite-member-btn");
    await app.press(dee);
    await app.type("label:Search agent names", "  cY  ");
    await app.waitUntil(() => !app.shows(dee));
    await app.press("label:Filter by model");
    await app.press("label:north:shared");
    await app.waitFor("text:No matching agents");
    await app.press("label:Filter by model");
    await app.press("label:south:shared");
    await app.press(cy);
    await app.waitFor("label:Invite 2");
    await app.press("label:Clear filters");
    await app.waitFor(dee);
    await app.type("label:Search agent names", "Ada");
    await app.waitFor("text:No matching agents");
    await app.press(confirm);
    await sent(app, "conversations.invite", 1);
    expect(argsOf(app, "conversations.invite")).toEqual([
      { conversationId: "group", agentIds: ["dee", "cy"] },
    ]);
  });
}

for (const [view, [choose, create]] of [
  ["l-new", legacyNew()],
  ["n-new", nextNew()],
] as const) {
  test(`${view} previews an edited group and submits the reviewed snapshot once`, async () => {
    const app = await start(view);
    await app.press(choose);
    await previewWithBo(app);
    await app.press("id:group-rename");
    await app.clear("id:group-rename-input");
    await app.type("id:group-rename-input", " Ship ");
    await app.submit("id:group-rename-input");
    await app.waitFor("text:Ship");
    expect(app.texts()).toContain("/work/fresh");
    await app.type("id:group-message", "@Cy hello");
    await app.press("id:group-edit-members");
    await app.press("label:Cy");
    await app.press("label:Bo");
    await app.press("id:group-preview");
    await app.waitFor("text:To Cy");
    expect(app.value("id:group-message")).toBe("@Cy hello");
    await app.press(create);
    await sent(app, "projects.create", 1);
    expect(calls(app, "conversations.send")).toBe(0);
    expect(app.enabled("label:Members")).toBe(false);
    expect(await created(app)).toEqual({
      projectId: "p-new",
      agentIds: ["cy"],
      stewardId: "cy",
      name: "Ship",
    });
    await resolve(app);
    await happened(app, "opened:c-new");
    await sent(app, "conversations.send", 1);
    expect(argsOf(app, "conversations.send")[0]).toMatchObject({
      conversationId: "c-new",
      text: "@Cy hello",
      mentions: ["cy"],
    });
    await refuse(app);
    expect(calls(app, "conversations.create")).toBe(1);
  });
}

for (const [view, [choose, create]] of [
  ["l-new", legacyNew()],
  ["n-new", nextNew()],
] as const) {
  test(`${view}: a folder the host already has as a project is not made again`, async () => {
    const app = await start(view);
    await app.keyboard.press("f6");
    await app.press(choose);
    await previewWithBo(app);
    await app.press(create);
    await sent(app, "conversations.create", 1);
    expect(argsOf(app, "conversations.create")[0].projectId).toBe("p-new");
    expect(calls(app, "projects.create")).toBe(0);
  });
}

test("l-new: trying again after the conversation failed reuses the project just made", async () => {
  const app = await start("l-new");
  await inFlight(app, ...legacyNew());
  await created(app);
  await app.keyboard.press("f5");
  await refuse(app);
  await inline(app, "Error");
  await app.press(legacyNew()[1]);
  await sent(app, "conversations.create", 2);
  expect(calls(app, "projects.create")).toBe(1);
});

for (const [view, nameInput, create] of [
  ["l-new", "id:legacy-newconv-name", legacyNew()[1]],
  ["n-new", "id:next-newconv-name", nextNew()[1]],
] as const) {
  test(`${
    view
  } managed folder shows live slug preview, creates once, and reuses the project on retry`, async () => {
    const app = await start(view);
    expect(app.shows(nameInput)).toBe(false);
    await app.press("id:group-new");
    expect(app.enabled("id:group-use-new")).toBe(false);
    await app.type(nameInput, "Q2 发布计划");
    await app.waitFor("text:~/.eta/group/q2-发布计划");
    await app.press("id:group-use-new");
    await previewWithBo(app);
    await app.press("id:group-change-place");
    expect(app.value(nameInput)).toBe("Q2 发布计划");
    await app.press("id:group-use-new");
    await app.waitFor("text:~/.eta/group/q2-发布计划");
    expect(calls(app, "projects.createManaged")).toBe(0);
    await app.press(create);
    await pressAgain(app, create);
    await sent(app, "projects.createManaged", 1);
    expect(calls(app, "projects.create")).toBe(0);
    expect(argsOf(app, "projects.createManaged")).toEqual([
      { machineId: "m1", name: "Q2 发布计划" },
    ]);

    await resolve(app);
    await sent(app, "conversations.create", 1);
    expect(argsOf(app, "conversations.create")).toEqual([
      {
        projectId: "p-managed",
        agentIds: ["bo"],
        stewardId: "bo",
        name: "Q2 发布计划",
      },
    ]);

    await refuse(app);
    await inline(app, "Error");
    await app.press(create);
    await sent(app, "conversations.create", 2);
    expect(calls(app, "projects.createManaged")).toBe(1);
    await resolve(app);
    await happened(app, "opened:c-new");
  });
}

for (const [view, button] of [
  ["l-chat", "label:Unarchive"],
  ["n-chat", "id:next-composer-blocked-action"],
] as const) {
  test(`${view}: unarchiving shows at once and rolls back with the banner when refused`, async () => {
    const app = await start(view);
    await app.waitFor("text:row: true");
    await app.press(button);
    await sent(app, "conversations.update", 1);
    expect(argsOf(app, "conversations.update")).toEqual([
      { conversationId: "group", archived: false },
    ]);
    await app.waitFor("text:row: false");
    await refuse(app);
    await app.waitFor("text:row: true");
    await banner(app);
  });
}

test("next members tab: invite, remove, restart, compaction and steward submit through the host", async () => {
  const app = await start("n-members");
  const menu = () => app.press("id:next-member-menu-ada");
  const release = "id:next-member-action-release-ada";
  const compact = "id:next-member-action-compact-ada";

  await app.press("id:next-invite-member-btn");
  await app.press("id:next-invite-candidate-cy");
  await app.press("id:next-invite-confirm-btn");
  await pressAgain(app, "id:next-invite-confirm-btn");
  await sent(app, "conversations.invite", 1);
  expect(argsOf(app, "conversations.invite")).toEqual([
    { conversationId: "group", agentIds: ["cy"] },
  ]);
  await refuse(app);
  await banner(app);
  await app.press("id:next-invite-confirm-btn");
  await sent(app, "conversations.invite", 2);
  await resolve(app);
  await app.waitUntil(() => app.count("id:next-invite-agents-modal") === 0);

  await menu();
  await app.press("id:next-member-action-steward-ada");
  await sent(app, "conversations.setSteward", 1);
  expect(argsOf(app, "conversations.setSteward")).toEqual([
    { conversationId: "group", agentId: "ada" },
  ]);
  await refuse(app);
  await banner(app);

  await menu();
  await app.press(release);
  await sent(app, "conversations.releaseSession", 1);
  expect(argsOf(app, "conversations.releaseSession")).toEqual([
    { conversationId: "group", agentId: "ada", sessionId: "s-ada" },
  ]);
  await menu();
  expect(disabled(app, release)).toBe(true);
  expect(disabled(app, compact)).toBe(true);
  await app.keyboard.press("escape");
  await refuse(app);
  await banner(app);

  await menu();
  await app.press(compact);
  await sent(app, "sessions.compact", 1);
  expect(argsOf(app, "sessions.compact")).toEqual([{ session: "s-ada" }]);
  expect(line(app, "timeouts:")).toBe("timeouts: 600000");
  await menu();
  expect(disabled(app, compact)).toBe(true);
  expect(disabled(app, release)).toBe(true);
  await app.keyboard.press("escape");
  await refuse(app);
  await banner(app);

  await menu();
  await app.press("id:next-member-action-remove-ada");
  await app.press("id:next-remove-member-confirm-btn");
  await pressAgain(app, "id:next-remove-member-confirm-btn");
  await sent(app, "conversations.remove", 1);
  expect(argsOf(app, "conversations.remove")).toEqual([
    { conversationId: "group", agentId: "ada" },
  ]);
  await refuse(app);
  await banner(app);
  await app.press("id:next-remove-member-confirm-btn");
  await sent(app, "conversations.remove", 2);
  await resolve(app);
  await app.waitUntil(() => app.count("id:next-remove-member-modal") === 0);
});

test("colorful new folder defers custom mkdir until submit and reuses it on retry", async () => {
  const app = await start("n-new");
  await app.press("id:group-new");
  await app.type("id:next-newconv-name", "Release");
  await app.press("label:Edit");
  await app.waitFor("text:Type its name");
  await app.type("id:next-newconv-search", "fresh");
  await app.submit("id:next-newconv-search");
  await previewWithBo(app);
  await app.waitFor("text:Release");
  expect(calls(app, "places.mkdir")).toBe(0);
  await app.press(nextNew()[1]);
  await sent(app, "places.mkdir", 1);
  expect(argsOf(app, "places.mkdir")[0]).toMatchObject({
    parent: "/work",
    name: "fresh",
  });
  await resolve(app);
  await sent(app, "projects.create", 1);
  await refuse(app);
  await inline(app, "Error");
  await app.press(nextNew()[1]);
  await sent(app, "projects.create", 2);
  expect(calls(app, "places.mkdir")).toBe(1);
});
