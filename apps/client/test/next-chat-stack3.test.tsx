import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-chat-stack3.tsx";

test("Stack 3 zh-CN: history pagination, copy/retry, channel badge, show_widget, and MemberInspectModal Context/Stop localization", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
    platform: "macos",
  });

  await app.waitFor("id:next-user-bubble-m-6");
  await app.waitFor("id:next-failed-reply-m-7");
  await app.waitFor("id:next-channel-message-m-8");
  await app.waitFor("id:next-widget-card-tool-w1");

  // 3. Verify failed message diagnostics + raw details toggle + Retry
  expect(app.texts()).not.toContain(
    "HTTP 429 Too Many Requests: rate limit exceeded",
  );
  await app.press("id:next-failed-raw-toggle-m-7");
  await app.waitFor("id:next-failed-raw-m-7");
  expect(app.texts()).toContain(
    "HTTP 429 Too Many Requests: rate limit exceeded",
  );
  await app.press("id:next-retry-btn-m-7");
  await app.waitFor(
    "text:conversations.send:neon:Check release readiness and render widget.",
  );

  // 4. Verify external channel message text and inline show_widget card
  expect(app.texts()).toContain("All staging smoke checks passed!");

  // 3. Upward history pagination via header button (conversations.history with beforeSeq)
  await app.waitFor("id:next-load-earlier-btn");
  await app.press("id:next-load-earlier-btn");
  await app.waitFor("text:Historical older message #1");
  expect(app.texts()).toContain("Historical older reply #2");

  // 4. MemberInspectModal: zh-CN localized labels (no hardcoded English metric labels), Background Stop, Expand Tool, Context tab
  await app.press("id:next-member-inspect-neon");
  await app.waitFor("id:next-member-inspect-modal");
  const box = app.layout("id:next-member-inspect-modal")!;
  expect(box.width).toBe(960);
  expect(box.height).toBe(700);
  expect(app.texts()).not.toContain("Input / Output");
  expect(app.texts()).not.toContain("Cache");
  expect(app.texts()).toContain("输入 / 输出");
  expect(app.texts()).toContain("缓存");

  // Stop running background task
  await app.waitFor("id:next-bg-stop-bg-1");
  await app.press("id:next-bg-stop-bg-1");
  await app.waitFor("text:sessions.stopTask:bg-1");
  await app.waitFor("id:next-bg-stop-bg-1", { state: "gone" });

  // Expand tool call input/output
  await app.press("id:next-inspect-tool-tc-1");
  await app.waitFor("text:输入");
  expect(app.texts()).toContain('{"name":"@eta/client"}');

  // Switch to Context tab and toggle + copy prompt block
  await app.press("id:next-inspect-tabs >> label:上下文");
  await app.waitFor("id:next-inspect-prompt-section");
  await app.press("id:next-context-toggle-prompt:identity");
  await app.waitFor("text:You are Neon in the eta repository.");
  await app.press("id:next-context-copy-prompt:identity");
  await app.press("label:Close");
  await app.waitFor("id:next-member-inspect-modal", { state: "gone" });

  // Verify zh-CN New Conversation shows Repositories/Recent without 已有项目
  await app.press("id:next-sidebar-new-group-btn");
  await app.waitFor("id:next-new-conversation-modal");
  await app.waitFor("id:next-place-/Users/demo/Developer/local-repo");
  expect(app.texts()).toContain("本机仓库");
  expect(app.texts()).not.toContain("已有项目");
  expect(app.shows("id:next-project-proj-eta")).toBe(false);
  await app.press("label:目标机器");
  await app.press("label:Linux GPU Box");
  await app.waitFor("id:next-project-proj-gpu");
  expect(app.texts()).toContain("最近使用");
  expect(app.texts()).not.toContain("已有项目");
  await app.press("id:next-new-conversation-cancel");
  await app.waitFor("id:next-new-conversation-modal", { state: "gone" });
});

test("the phone new-conversation sheet is drawn 78% tall and rests on the bottom edge", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
    platform: "ios",
    clock: {},
  });
  await app.press("id:next-phone-chat-new-btn");
  await app.waitFor("id:next-new-conversation-modal");
  await app.clock!.runFor(400);
  const handle = app.layout("id:next-bottom-sheet-handle");
  const panel = app.layout("id:next-bottom-sheet-panel");
  expect((handle?.height ?? 0) + (panel?.height ?? 0)).toBe(658);
  expect((panel?.y ?? 0) + (panel?.height ?? 0)).toBe(844);
});

test("the phone new-conversation sheet stays open and cancels a clone when it is closed mid-clone", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
    platform: "ios",
  });
  await app.press("id:next-phone-chat-new-btn");
  await app.waitFor("id:next-new-conversation-modal");
  await app.press("label:Target machine");
  await app.press("label:Linux GPU Box");
  await app.waitFor("id:next-project-proj-gpu");
  await app.press("id:group-clone");
  await app.type(
    "id:next-newconv-search",
    "https://github.com/0xfe-project/agent-kit.git",
  );
  await app.waitFor("id:group-clone-path");
  expect(app.value("id:group-clone-path")).toBe("~/Developer/agent-kit");
  await app.clear("id:group-clone-path");
  await app.type("id:group-clone-path", "relative");
  expect(app.enabled("id:group-start-clone")).toBe(false);
  await app.clear("id:group-clone-path");
  await app.type("id:group-clone-path", "~/code/other");
  await app.press("id:group-start-clone");
  await app.waitFor("text:destination:~/code/other");
  await app.waitFor("id:next-newconv-clone-progress");
  await app.press("label:Close >> nth=0", { position: { x: 5, y: 5 } });
  await app.waitFor("text:places.cancelClone:clone-1");
  expect(app.shows("id:next-new-conversation-modal")).toBe(true);
});

test("the phone new-conversation sheet cannot be closed while it is creating", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
    platform: "ios",
  });
  await app.press("id:next-phone-chat-new-btn");
  await app.waitFor("id:next-new-conversation-modal");
  await app.press("label:Target machine");
  await app.press("label:Linux GPU Box");
  await app.waitFor("id:next-project-proj-gpu");
  await app.press("id:next-project-proj-gpu");
  await app.press("id:next-agent-neon");
  await app.press("id:group-preview");
  await app.press("id:group-rename");
  await app.clear("id:group-rename-input");
  await app.type("id:group-rename-input", "hold create");
  await app.submit("id:group-rename-input");
  await app.press("id:next-new-conversation-create");
  await app.waitFor("text:conversations.create:proj-gpu:neon:steward=neon");
  await app.press("label:Close >> nth=0", { position: { x: 5, y: 5 } });
  expect(app.shows("id:next-new-conversation-modal")).toBe(true);
});

test("Stack 3 en-US: NextNewConversation browse/mkdir, machine switch, clone cancel, and steward assignment", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.press("id:next-sidebar-new-group-btn");
  await app.waitFor("id:next-new-conversation-modal");
  await app.waitFor("id:next-place-/Users/demo/Developer/local-repo");
  expect(app.texts()).toContain("Repositories");
  expect(app.texts()).not.toContain("PROJECTS");
  expect(app.shows("id:next-project-proj-eta")).toBe(false);

  // 1. Switch machine to Linux GPU Box
  await app.press("label:Target machine");
  await app.press("label:Linux GPU Box");
  await app.waitFor("id:next-project-proj-gpu");
  expect(app.texts()).toContain("Recent");
  expect(app.texts()).not.toContain("PROJECTS");

  // 2. Test GitHub repo clone + cancel clone
  await app.press("id:group-clone");
  await app.waitFor("id:next-place-gh-1");
  await app.press("id:next-place-gh-1");
  await app.waitFor("id:next-place-here");
  await app.press("id:next-place-here");
  await app.waitFor("id:next-newconv-clone-progress");
  await app.press("id:next-newconv-cancel-clone");
  await app.waitFor("text:places.cancelClone:clone-1");
  await app.waitFor("id:next-newconv-clone-progress", { state: "gone" });

  await app.press("label:Target machine");
  await app.press("label:Mac Studio");
  await app.press("id:group-new");
  await app.press("label:Edit");
  await app.waitFor("text:Type its name");
  await app.type("id:next-newconv-search", "fresh-app");
  await app.submit("id:next-newconv-search");
  expect(app.texts()).not.toContain("places.mkdir:fresh-app");

  await app.press("id:next-agent-neon");
  await app.press("id:next-agent-gold");
  await app.press("id:group-preview");
  await app.press("label:Steward");
  await app.press("label:Gold >> nth=1");
  await app.press("id:next-new-conversation-create");
  await app.waitFor("text:places.mkdir:fresh-app");
  await app.waitFor("text:projects.create:fresh-app@m-studio");
  await app.waitFor(
    "text:conversations.create:proj-created-2:neon,gold:steward=gold",
  );
  expect(app.texts()).toContain("fresh-app");
});

test("NextNewConversation managed folder: desktop zh-CN and phone en-US live slug and machine switch", async () => {
  const zh = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });
  await zh.press("id:next-sidebar-new-group-btn");
  await zh.waitFor("id:next-new-conversation-modal");
  await zh.press("label:目标机器");
  await zh.press("label:Linux GPU Box");
  await zh.waitFor("id:next-project-proj-gpu");
  await zh.press("id:group-new");
  await zh.type("id:next-newconv-name", "Q2 发布计划");
  await zh.waitFor("text:~/.eta/group/q2-发布计划");
  await zh.press("label:目标机器");
  await zh.press("label:Mac Studio");
  await zh.press("id:group-new");
  await zh.waitFor("text:~/.eta/group/q2-发布计划");
  await zh.press("id:group-use-new");
  await zh.press("id:next-agent-neon");
  await zh.press("id:group-preview");
  await zh.press("id:next-new-conversation-create");
  await zh.waitFor("text:projects.createManaged:q2-发布计划@m-studio");
  await zh.waitFor(
    "text:conversations.create:proj-managed-2:neon:steward=neon",
  );

  const phone = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
    platform: "ios",
  });
  await phone.press("id:next-phone-chat-new-btn");
  await phone.waitFor("id:next-new-conversation-modal");
  await phone.press("id:group-new");
  await phone.type("id:next-newconv-name", "Weekly Notes");
  await phone.waitFor("text:~/.eta/group/weekly-notes");
  await phone.press("id:group-use-new");
  await phone.press("id:next-agent-neon");
  await phone.press("id:group-preview");
  await phone.press("id:next-new-conversation-create");
  await phone.waitFor("text:projects.createManaged:weekly-notes@m-studio");
});
