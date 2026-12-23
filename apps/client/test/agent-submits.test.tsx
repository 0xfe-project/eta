import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const start = (screen: string) =>
  open("./fixtures/agent-submits.tsx", {
    reducedMotion: true,
    width: 1280,
    height: 1600,
    locale: "en-US",
    storage: { screen },
  });

/** A press that may find the control already disabled or gone, never one that lands elsewhere. */
const again = (app: App, target: string) =>
  app.press(target).catch((error: { code?: string }) => {
    if (
      error.code !== "ERR_NSH_TEST_DISABLED" &&
      error.code !== "ERR_NSH_TEST_NOT_FOUND"
    )
      throw error;
  });
const busy = (app: App, target: string) =>
  app.waitUntil(() => app.accessibility(target)?.busy === true);
const disabled = (app: App, target: string) =>
  app.waitUntil(() => app.accessibility(target)?.disabled === true);

const line = (app: App, prefix: string) =>
  app.texts().find((text) => text.startsWith(prefix)) ?? "";
const sent = (app: App, count: number) => app.waitFor(`text:calls:${count}`);
const call = (app: App, index: number) =>
  app.texts().find((text) => text.startsWith(`#${index} `)) ?? "";
const made = (app: App) => Number(line(app, "calls:").slice("calls:".length));
/** Gives a call that should not be sent the time to be sent. */
const still = async (app: App, count: number) => {
  await app.wait(200);
  expect(line(app, "calls:")).toBe(`calls:${count}`);
};
const shown = (app: App, text: string) =>
  app.waitUntil(() => app.texts().includes(text));
const gone = (app: App, text: string) =>
  app.waitUntil(() => !app.texts().includes(text));
const closed = (app: App, what: string) => app.waitFor(`text:closed:${what}`);
const untouched = (app: App) => {
  expect(line(app, "banner:")).toBe("banner:");
  expect(line(app, "toasts:")).toBe("toasts:");
};
const bannered = async (app: App) => {
  await app.waitFor("text:banner:refused by host");
  expect(line(app, "toasts:")).toBe("toasts:");
};

/** Presses twice and expects the one call `expected`, left unanswered. */
async function onceThenRetry(app: App, target: string, expected: string) {
  const before = made(app);
  await app.press(target);
  await again(app, target);
  await sent(app, before + 1);
  await still(app, before + 1);
  expect(call(app, before + 1)).toBe(`#${before + 1} ${expected}`);
}

test("editor save sends once, shows the refusal in the banner and closes on success", async () => {
  const app = await start("editor");
  await app.clear("label:Name >> nth=0");
  await app.type("label:Name >> nth=0", "Ada Two");
  const expected = 'agents.update {"agentId":"a-ada","name":"Ada Two"}';
  await onceThenRetry(app, "label:Save", expected);
  await again(app, "label:Delete");
  await still(app, 1);
  await app.host.send("fail");
  await bannered(app);
  await app.press("label:Save");
  await sent(app, 2);
  await gone(app, "banner:refused by host");
  expect(line(app, "closed:")).toBe("closed:");
  await app.host.send("ok");
  await closed(app, "closed");
});

test("the new agent editor creates once, shows the refusal in the banner and closes on success", async () => {
  const app = await start("new-editor");
  await app.type("label:Name", "Bo");
  await app.press("label:Model");
  await app.press("label:Model >> nth=1");
  await app.press("label:Next");
  await app.press("label:Next");
  await app.press("label:Create");
  await again(app, "label:Create");
  await sent(app, 1);
  await still(app, 1);
  expect(call(app, 1)).toContain('#1 agents.create {"name":"Bo"');
  await app.host.send("fail");
  await bannered(app);
  await app.press("label:Create");
  await sent(app, 2);
  await app.host.send("ok");
  await closed(app, "closed");
});

test("editor delete sends once, shows the refusal in the banner and closes on success", async () => {
  const app = await start("editor");
  await app.press("label:Delete");
  await onceThenRetry(
    app,
    "label:Delete >> nth=0",
    'agents.delete {"agentId":"a-ada"}',
  );
  await busy(app, "label:Save");
  await disabled(app, "label:Cancel >> nth=0");
  await app.host.send("fail");
  await bannered(app);
  await app.press("label:Delete >> nth=0");
  await sent(app, 2);
  await app.host.send("ok");
  await closed(app, "closed");
});

test("editor faces are each sent, also while one is still being saved", async () => {
  const app = await start("editor");
  await app.press("id:recent:1:s1");
  await app.press("id:recent:2:s0");
  await sent(app, 2);
  expect(call(app, 1)).toBe(
    '#1 agents.update {"agentId":"a-ada","avatarSeed":"s1"}',
  );
  expect(call(app, 2)).toBe(
    '#2 agents.update {"agentId":"a-ada","avatarSeed":"s0"}',
  );
});

test("colorful agent create sends once, writes the refusal in the dialog and closes on success", async () => {
  const app = await start("next-agents");
  await app.press("id:next-agents-new-btn");
  await app.type("id:next-agent-name-input", "Bo");
  await app.press("id:next-agent-model-select");
  await app.press("label:Model (Source)");
  await app.press("id:next-agent-modal-save");
  await again(app, "id:next-agent-modal-save");
  await sent(app, 1);
  await still(app, 1);
  expect(call(app, 1)).toContain('#1 agents.create {"name":"Bo"');
  await app.host.send("fail");
  await shown(app, "refused by host");
  untouched(app);
  await app.press("id:next-agent-modal-save");
  await sent(app, 2);
  await gone(app, "refused by host");
  await app.host.send("ok");
  await app.waitUntil(() => !app.shows("id:next-agent-modal"));
});

test("colorful: an agent on eta's own loop cannot be created before its model is chosen", async () => {
  const app = await start("next-agents");
  await app.press("id:next-agents-new-btn");
  await app.type("id:next-agent-name-input", "Bo");
  await again(app, "id:next-agent-modal-save");
  await still(app, 0);
  await app.press("id:next-agent-model-select");
  expect(app.shows("label:Model default >> nth=1")).toBe(false);
  await app.press("label:Model (Source)");
  await app.press("id:next-agent-modal-save");
  await sent(app, 1);
  expect(call(app, 1)).toContain('"model":"source:model"');
});

test("colorful: a subscription's model is sent under the gateway, with its own thinking levels", async () => {
  const app = await start("next-agents-more");
  await app.press("id:next-agents-new-btn");
  await app.type("id:next-agent-name-input", "Bo");
  await app.press("id:next-agent-model-select");
  await app.press("label:GPT-5 (Gateway)");
  await app.press("id:next-agent-thinking-select");
  expect(app.shows("label:medium")).toBe(false);
  await app.press("label:high");
  await app.press("id:next-agent-modal-save");
  await sent(app, 1);
  expect(call(app, 1)).toContain('"model":"llm:codex/gpt-5"');
  expect(call(app, 1)).toContain('"thinkingLevel":"high"');
});

test("colorful: a persona is one of the cards the host has", async () => {
  const app = await start("next-agents");
  await app.press("id:next-agents-new-btn");
  await app.type("id:next-agent-name-input", "Bo");
  await app.press("id:next-agent-model-select");
  await app.press("label:Model (Source)");
  await app.press("id:next-agent-persona-select");
  await app.press("label:Researcher");
  await app.press("id:next-agent-modal-save");
  await sent(app, 1);
  expect(call(app, 1)).toContain('"persona":"researcher"');
});

test("colorful: a plugin that still needs its key is set up, not chosen", async () => {
  const app = await start("next-agents-more");
  await app.press("id:next-agents-new-btn");
  await app.press("text:Plugins");
  await app.press("label:needs-key");
  await app.waitFor("id:next-agent-plugin-setup");
  expect(app.accessibility("label:needs-key")?.selected).toBe(false);
});

test("the new agent wizard asks for the model on the step that has it", async () => {
  const app = await start("new-editor");
  await app.type("label:Name", "Bo");
  await again(app, "label:Next");
  expect(app.shows("label:Model")).toBe(true);
  await app.press("label:Model");
  await app.press("label:Model >> nth=1");
  await app.press("label:Next");
  await app.waitUntil(() => !app.shows("label:Name"));
});

test("colorful agent save and face change keep their own locks", async () => {
  const app = await start("next-agents");
  await app.press("id:next-agent-edit-a-ada");
  await app.press("id:next-agent-avatar-history:s1");
  await app.press("id:next-agent-avatar-history:s0");
  await sent(app, 2);
  expect(call(app, 2)).toBe(
    '#2 agents.update {"agentId":"a-ada","avatarSeed":"s0"}',
  );
  await app.host.send("fail");
  await shown(app, "refused by host");
  untouched(app);
  await app.host.send("ok");
  await app.clear("id:next-agent-name-input");
  await app.type("id:next-agent-name-input", "Ada Two");
  await app.press("id:next-agent-modal-save");
  await sent(app, 3);
  expect(call(app, 3)).toBe(
    '#3 agents.update {"agentId":"a-ada","name":"Ada Two"}',
  );
  await gone(app, "refused by host");
  await again(app, "id:next-agent-avatar-history:s1");
  await again(app, "id:next-agent-modal-delete");
  await still(app, 3);
  await app.host.send("ok");
  await app.waitUntil(() => !app.shows("id:next-agent-modal"));
});

test("colorful agent delete sends once and writes the refusal in the list or the open dialog", async () => {
  const app = await start("next-agents");
  await app.press("id:next-agent-delete-a-ada");
  await onceThenRetry(
    app,
    "id:next-agent-delete-confirm-btn",
    'agents.delete {"agentId":"a-ada"}',
  );
  await disabled(app, "label:Cancel");
  await app.host.send("fail");
  await shown(app, "refused by host");
  untouched(app);
  await app.press("id:next-agent-delete-confirm-btn");
  await sent(app, 2);
  await gone(app, "refused by host");
  await app.host.send("ok");
  await app.waitUntil(() => !app.shows("id:next-agent-delete-confirm-modal"));

  await app.press("id:next-agent-edit-a-ada");
  await app.press("id:next-agent-modal-delete");
  await app.press("id:next-agent-delete-confirm-btn");
  await sent(app, 3);
  await app.host.send("fail");
  await shown(app, "refused by host");
  expect(app.shows("id:next-agent-modal")).toBe(true);
  await app.press("id:next-agent-delete-confirm-btn");
  await sent(app, 4);
  await app.host.send("ok");
  await app.waitUntil(() => !app.shows("id:next-agent-modal"));
});

test("a channel switch sends once, holds the other switches and writes the refusal in the row", async () => {
  const app = await start("channels");
  await onceThenRetry(
    app,
    "label:Enable Ops bot",
    'channels.setEnabled {"channelId":"c1","enabled":false}',
  );
  await again(app, "label:Enable Dev bot");
  await still(app, 1);
  await app.host.send("fail");
  await shown(app, "refused by host");
  untouched(app);
  await app.press("label:Enable Dev bot");
  await sent(app, 2);
  await gone(app, "refused by host");
  await app.host.send("ok");
  await app.press("label:Enable Ops bot");
  await sent(app, 3);
});

test("a channel delete sends once, writes the refusal in the question and closes on success", async () => {
  const app = await start("channels");
  await app.press("label:Ops bot");
  await app.press("label:Delete");
  await onceThenRetry(
    app,
    "label:Delete channel",
    'channels.remove {"channelId":"c1"}',
  );
  await app.host.send("fail");
  await shown(app, "refused by host");
  untouched(app);
  await app.press("label:Delete channel");
  await sent(app, 2);
  await gone(app, "refused by host");
  await app.host.send("fail");
  await shown(app, "refused by host");
  await app.press("label:Cancel");
  await app.press("label:Ops bot");
  await app.press("label:Delete");
  expect(app.texts()).not.toContain("refused by host");
  await app.press("label:Delete channel");
  await sent(app, 3);
  await app.host.send("ok");
  await app.waitUntil(() => !app.shows("label:Delete channel"));
});

test("adding a channel sends once, writes the refusal in the form and closes on success", async () => {
  const app = await start("channel-add");
  await app.type("label:Name", "Ops");
  await app.type("label:Bot token", "tg-token");
  await app.press("label:Add channel");
  await again(app, "label:Add channel");
  await sent(app, 1);
  await still(app, 1);
  expect(call(app, 1)).toContain("#1 channels.add {");
  await app.host.send("fail");
  await shown(app, "refused by host");
  untouched(app);
  await app.press("label:Add channel");
  await sent(app, 2);
  await gone(app, "refused by host");
  expect(line(app, "closed:")).toBe("closed:");
  await app.host.send("ok");
  await closed(app, "closed");
});

test("saving a channel edit sends once, and nothing when nothing changed", async () => {
  const app = await start("channel-edit");
  await app.press("label:Save");
  await closed(app, "closed");
  await still(app, 0);
  await app.clear("label:Name");
  await app.type("label:Name", "Ops two");
  await onceThenRetry(
    app,
    "label:Save",
    'channels.update {"channelId":"c1","name":"Ops two"}',
  );
  await app.host.send("fail");
  await shown(app, "refused by host");
  untouched(app);
  await app.press("label:Save");
  await sent(app, 2);
  await app.host.send("ok");
  await closed(app, "closed,closed");
});

test("colorful channel switch and delete share one lock and write refusals under the list", async () => {
  const app = await start("next-channels");
  const toggle = "id:next-channel-toggle-c1";
  const remove = "id:next-channel-delete-c2";
  await onceThenRetry(
    app,
    toggle,
    'channels.setEnabled {"channelId":"c1","enabled":false}',
  );
  await again(app, remove);
  await still(app, 1);
  await app.host.send("fail");
  await shown(app, "refused by host");
  untouched(app);
  await app.press(remove);
  await sent(app, 2);
  await gone(app, "refused by host");
  expect(call(app, 2)).toBe('#2 channels.remove {"channelId":"c2"}');
  await again(app, toggle);
  await still(app, 2);
  await app.host.send("fail");
  await shown(app, "refused by host");
  untouched(app);
});

test("colorful channel dialog sends a save once and writes the refusal in it", async () => {
  const app = await start("next-channels");
  await app.press("id:next-channel-edit-c1");
  await app.press("id:next-channel-modal-save");
  await app.waitUntil(() => !app.shows("id:next-channel-modal"));
  await still(app, 0);

  await app.press("id:next-channels-add-btn");
  await app.type("id:next-channel-name-input", "New bot");
  await app.type("label:Bot Token", "tg-token");
  await app.press("id:next-channel-modal-save");
  await again(app, "id:next-channel-modal-save");
  await sent(app, 1);
  await still(app, 1);
  expect(call(app, 1)).toContain("#1 channels.add {");
  await app.host.send("fail");
  await shown(app, "refused by host");
  untouched(app);
  await app.press("id:next-channel-modal-save");
  await sent(app, 2);
  await gone(app, "refused by host");
  await app.host.send("ok");
  await app.waitUntil(() => !app.shows("id:next-channel-modal"));

  await app.press("id:next-channel-edit-c1");
  await app.clear("id:next-channel-name-input");
  await app.type("id:next-channel-name-input", "Ops two");
  await app.press("id:next-channel-modal-save");
  await sent(app, 3);
  expect(call(app, 3)).toBe(
    '#3 channels.update {"channelId":"c1","name":"Ops two"}',
  );
  await app.host.send("fail");
  await shown(app, "refused by host");
  await app.press("id:next-channel-modal-delete");
  await sent(app, 4);
  await app.host.send("fail");
  await shown(app, "refused by host");
  expect(app.shows("id:next-channel-modal")).toBe(true);
  await app.press("id:next-channel-modal-delete");
  await sent(app, 5);
  await app.host.send("ok");
  await app.waitUntil(() => !app.shows("id:next-channel-modal"));
});

const weixin = [
  {
    screen: "channel-add",
    open: async (app: App) => {
      await app.press("label:Platform");
      await app.press("label:WeChat");
    },
    scan: "label:Scan to connect",
    retry: "label:Try again",
  },
  {
    screen: "next-channels",
    open: async (app: App) => {
      await app.press("id:next-channels-add-btn");
      await app.press("label:Platform");
      await app.press("label:WeChat");
    },
    scan: "id:next-channel-scan-start",
    retry: "id:next-channel-scan-start",
  },
];

for (const at of weixin) {
  test(`${at.screen}: a WeChat scan is started once, says why it failed and can be started again`, async () => {
    const app = await start(at.screen);
    await at.open(app);
    await app.press(at.scan);
    await again(app, at.scan);
    await sent(app, 1);
    await still(app, 1);
    expect(call(app, 1)).toBe("#1 channels.weixinLoginStart {}");
    await app.host.send("fail");
    await shown(app, "refused by host");
    untouched(app);
    await app.press(at.retry);
    await sent(app, 2);
    await gone(app, "refused by host");
    await app.host.send("ok");
    await app.waitFor("label:WeChat login QR code");
    await app.press("label:Cancel scan");
    await sent(app, 3);
    expect(call(app, 3)).toBe(
      '#3 channels.weixinLoginCancel {"sessionId":"s1"}',
    );
  });
}

test("external detail asks what a removal deletes once, again on reopening, and drops a late answer", async () => {
  const app = await start("external-detail");
  await app.press("label:Remove");
  await sent(app, 1);
  expect(call(app, 1)).toBe(
    '#1 acp.deletePreview {"machineId":"m-studio","id":"fake"}',
  );
  await shown(app, "Checking dependent agents…");
  await again(app, "label:Remove >> nth=0");
  await still(app, 1);
  await app.host.send("fail");
  await shown(app, "refused by host");
  untouched(app);
  await again(app, "label:Remove >> nth=0");
  await still(app, 1);

  await app.press("label:Cancel");
  await app.press("label:Remove");
  await sent(app, 2);
  await gone(app, "refused by host");
  await app.press("label:Cancel");
  await app.press("label:Remove");
  await sent(app, 3);
  await app.host.send("fail");
  await app.wait(100);
  expect(app.texts()).not.toContain("refused by host");
  await app.host.send("ok");
  await app.waitFor("text:Cody of fake");
});

test("external detail test and removal send once each and write refusals in the banner", async () => {
  const app = await start("external-detail");
  const agent = '{"id":"fake","label":"Fake Agent","command":"fake-acp"';
  await app.press("label:Test");
  await again(app, "label:Test");
  await sent(app, 1);
  await still(app, 1);
  expect(call(app, 1)).toBe(
    `#1 acp.test {"machineId":"m-studio","agent":${agent},"args":[],"env":{}}}`,
  );
  await app.host.send("fail");
  await bannered(app);
  await app.press("label:Test");
  await sent(app, 2);
  await gone(app, "banner:refused by host");
  await app.host.send("ok");

  await app.press("label:Remove");
  await sent(app, 3);
  await app.host.send("ok");
  await app.waitFor("text:Cody of fake");
  await onceThenRetry(
    app,
    "label:Remove and delete agents",
    'acp.delete {"machineId":"m-studio","id":"fake","deleteAgents":true}',
  );
  await app.host.send("fail");
  await bannered(app);
  await app.press("label:Remove and delete agents");
  await sent(app, 5);
  expect(line(app, "closed:")).toBe("closed:");
  await app.host.send("ok");
  await closed(app, "closed");
});

test("external form test and save send once each with their own timeouts and keep refusals in the form", async () => {
  const app = await start("external-form");
  await app.type("label:Name", "Gemini");
  await app.type("label:Command", "gemini");
  await app.press("label:Test");
  await again(app, "label:Test");
  await sent(app, 1);
  await still(app, 1);
  expect(call(app, 1)).toContain('#1 acp.test {"machineId":"m-studio"');
  expect(call(app, 1)).toContain(" timeoutMs=60000");
  await app.press("label:Add");
  await again(app, "label:Add");
  await sent(app, 2);
  await still(app, 2);
  expect(call(app, 2)).toContain('#2 acp.save {"machineId":"m-studio"');
  expect(call(app, 2)).toContain(" timeoutMs=30000");
  await app.host.send("fail");
  await shown(app, "refused by host");
  await app.host.send("fail");
  await shown(app, "Not saved: refused by host");
  untouched(app);
  await app.press("label:Add");
  await sent(app, 3);
  await gone(app, "Not saved: refused by host");
  await app.host.send("ok");
  await closed(app, "saved");
});

test("colorful external test blocks no save, and a save blocks a test", async () => {
  const app = await start("next-external");
  await app.press("id:next-acp-edit-fake");
  const test_ = "id:next-acp-modal-test";
  const save = "id:next-acp-modal-save";
  await app.press(test_);
  await again(app, test_);
  await sent(app, 1);
  await still(app, 1);
  expect(call(app, 1)).toContain(" timeoutMs=60000");
  await app.press(save);
  await again(app, save);
  await sent(app, 2);
  await still(app, 2);
  expect(call(app, 2)).toContain('"previousId":"fake"} timeoutMs=30000');
  await app.host.send("fail");
  await shown(app, "refused by host");
  await again(app, test_);
  await still(app, 2);
  await app.host.send("fail");
  untouched(app);
  await app.press(test_);
  await sent(app, 3);
  await gone(app, "refused by host");
  await app.host.send("ok");
  await app.waitFor("text:Connected · Fake");
  const succeeded = app.spanStyle("text:Connected · Fake")?.color;
  await app.press(test_);
  await sent(app, 4);
  await app.host.send("unwell");
  await app.waitFor("text:Fake Agent: error");
  expect(app.spanStyle("text:Fake Agent: error")?.color).not.toBe(succeeded);
  await app.press(save);
  await sent(app, 5);
  await app.host.send("ok");
  await app.waitUntil(() => !app.shows("id:next-acp-modal"));
});

test("colorful external removal waits for the preview, sends once and writes refusals in the question", async () => {
  const app = await start("next-external");
  const confirm = "id:next-acp-remove-confirm-btn";
  await app.press("id:next-acp-delete-fake");
  await sent(app, 1);
  expect(call(app, 1)).toBe(
    '#1 acp.deletePreview {"machineId":"m-studio","id":"fake"}',
  );
  await again(app, confirm);
  await still(app, 1);
  await app.host.send("fail");
  await shown(app, "refused by host");
  untouched(app);
  await again(app, confirm);
  await still(app, 1);

  await app.press("label:Cancel");
  await app.press("id:next-acp-delete-fake");
  await sent(app, 2);
  await gone(app, "refused by host");
  await app.press("label:Cancel");
  await app.press("id:next-acp-delete-other");
  await sent(app, 3);
  await app.host.send("ok");
  await app.wait(100);
  expect(app.texts()).not.toContain("Cody of fake");
  await app.host.send("ok");
  await app.waitFor("text:Cody of other");

  await onceThenRetry(
    app,
    confirm,
    'acp.delete {"machineId":"m-studio","id":"other","deleteAgents":true}',
  );
  await busy(app, confirm);
  await disabled(app, "label:Cancel");
  await app.host.send("fail");
  await shown(app, "refused by host");
  untouched(app);
  await app.press(confirm);
  await sent(app, 5);
  await gone(app, "refused by host");
  await app.host.send("ok");
  await app.waitUntil(() => !app.shows("id:next-acp-remove-confirm-modal"));
});

const runtimeRows = [
  {
    screen: "runtimes",
    claude: "label:Claude Code, Available",
    codex: "label:Codex, Available",
  },
  {
    screen: "next-runtimes",
    claude: "text:Claude Code",
    codex: "text:Codex",
  },
];

for (const at of runtimeRows) {
  test(`${at.screen}: a runtime's account is asked once for as long as the screen is up`, async () => {
    const app = await start(at.screen);
    await app.press(at.claude);
    await sent(app, 1);
    expect(call(app, 1)).toBe(
      '#1 agents.runtimeAccount {"runtime":"claude"} timeoutMs=70000',
    );
    await app.press(at.claude);
    await app.press(at.claude);
    await still(app, 1);
    await app.press(at.codex);
    await sent(app, 2);
    await app.host.send("fail");
    await shown(app, "refused by host");
    untouched(app);
    await app.host.send("ok");
    await app.wait(100);
    await app.press(at.claude);
    await app.press(at.claude);
    await still(app, 2);
    expect(app.texts()).toContain("refused by host");
    expect(app.texts().some((text) => text.includes("codex@example.com"))).toBe(
      true,
    );
  });
}

for (const { screen, entry } of [
  { screen: "templates", entry: "id:template:" },
  { screen: "next-templates", entry: "id:next-template:" },
]) {
  test(`${screen}: importing makes one agent and reports it once`, async () => {
    const app = await start(screen);
    await app.press("label:Import");
    await again(app, "label:Import");
    await sent(app, 1);
    await still(app, 1);
    expect(call(app, 1)).toContain('#1 agents.create {"name":"Triage"');
    expect(call(app, 1)).toContain('"avatarSeed":"');
    await app.host.send("fail");
    await shown(app, "refused by host");
    untouched(app);
    await app.press(`${entry}bookkeeper`);
    await gone(app, "refused by host");
    await app.press(`${entry}triage`);
    await app.press("label:Import");
    await sent(app, 2);
    await gone(app, "refused by host");
    await app.host.send("ok");
    await closed(app, "created");
  });
}

test("onboarding installs one agent after another, stops at a refusal and resumes where it was", async () => {
  const app = await start("onboard");
  const engineer =
    'agents.create {"name":"Engineer","persona":"engineer","model":"source:model"}';
  const researcher =
    'agents.create {"name":"Researcher","persona":"researcher","model":"source:model"}';
  await onceThenRetry(app, "label:Install agents", engineer);
  await app.waitUntil(() => app.count("text:Installing…") === 2);
  await app.host.send("ok");
  await sent(app, 2);
  expect(call(app, 2)).toBe(`#2 ${researcher}`);
  await app.host.send("fail");
  await shown(app, "Install failed: refused by host");
  untouched(app);
  await app.press("label:Retry install");
  await sent(app, 3);
  await gone(app, "Install failed: refused by host");
  expect(call(app, 3)).toBe(`#3 ${researcher}`);
  await app.host.send("ok");
  await app.waitFor("text:Your agents are ready.");
});

test("external form lets a draft be tested again once the machine was chosen anew", async () => {
  const app = await start("external-form");
  await app.type("label:Name", "Gemini");
  await app.type("label:Command", "gemini");
  await app.press("label:Test");
  await sent(app, 1);
  await app.press("label:Machine");
  await app.press("label:studio (primary)");
  await app.press("label:Test");
  await sent(app, 2);
});

test("leaving a WeChat scan cancels it", async () => {
  const app = await start("next-channels");
  await app.press("id:next-channels-add-btn");
  await app.press("label:Platform");
  await app.press("label:WeChat");
  await app.press("id:next-channel-scan-start");
  await sent(app, 1);
  await app.host.send("ok");
  await app.waitFor("label:WeChat login QR code");
  await app.host.send("hide");
  await sent(app, 2);
  expect(call(app, 2)).toBe('#2 channels.weixinLoginCancel {"sessionId":"s1"}');
});

const removals = [
  {
    screen: "external-detail",
    remove: "label:Remove",
    confirm: "label:Remove >> nth=0",
    cascade: "label:Remove and delete agents",
  },
  {
    screen: "next-external",
    remove: "id:next-acp-delete-fake",
    confirm: "id:next-acp-remove-confirm-btn",
    cascade: "id:next-acp-remove-confirm-btn",
  },
];

for (const at of removals) {
  test(`${at.screen}: a host without the removal preview is asked to remove straight away`, async () => {
    const app = await start(at.screen);
    await app.host.send("no-preview");
    await app.press(at.remove);
    await app.press(at.confirm);
    await sent(app, 1);
    expect(call(app, 1)).toBe(
      '#1 acp.delete {"machineId":"m-studio","id":"fake"}',
    );
  });

  test(`${at.screen}: an open removal question keeps its preview when the host stops offering it`, async () => {
    const app = await start(at.screen);
    await app.press(at.remove);
    await sent(app, 1);
    await app.host.send("no-preview");
    await still(app, 1);
    expect(app.texts()).toContain("Checking dependent agents…");
    await again(app, at.confirm);
    await still(app, 1);
    await app.host.send("ok");
    await app.waitFor("text:Cody of fake");
    await app.host.send("no-preview");
    await still(app, 1);
    expect(app.texts()).toContain("Cody of fake");
    await app.press(at.cascade);
    await sent(app, 2);
    expect(call(app, 2)).toBe(
      '#2 acp.delete {"machineId":"m-studio","id":"fake","deleteAgents":true}',
    );
  });
}
