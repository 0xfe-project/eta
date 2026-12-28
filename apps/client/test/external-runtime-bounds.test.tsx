import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/external-runtime-bounds.tsx";

function openPage(page: string, locale: "en-US" | "zh-CN" = "en-US") {
  return open(fixture, {
    platform: "macos",
    width: 1440,
    height: 900,
    locale,
    urlScheme: `eta://fixture/${page}`,
  });
}

test("agent creator auto-pins primary, hides Follow the project and Persona on external runtime, and creates pinned agent", async () => {
  const app = await openPage("new-agent");
  expect(app.shows("label:Runs on")).toBe(true);
  expect(app.texts()).toContain("Follow the project");
  expect(app.shows("label:Persona")).toBe(false);

  await app.type("label:Name", "NewCody");
  await app.press("label:Runtime");
  await app.waitFor("label:Claude Code");
  await app.press("label:Claude Code");

  // Follow the project is omitted; primary machine is auto-selected; Persona stays hidden in every step.
  expect(app.shows("label:Runs on")).toBe(true);
  expect(app.texts()).not.toContain("Follow the project");
  expect(app.texts()).toContain("studio");
  expect(app.shows("label:Persona")).toBe(false);
  await app.press("label:Next");
  await app.waitUntil(() => app.texts().includes("2/3"));
  expect(app.shows("label:Persona")).toBe(false);
  // The creator's last step is Plugins, after Instructions.
  await app.press("label:Next");
  await app.waitFor("label:Create");
  expect(app.shows("label:Persona")).toBe(false);

  await app.press("label:Create");
  // The fixture logs its calls one per line in a single text, and the Plugins step makes
  // its own calls before this one.
  const createCall = () =>
    app
      .texts()
      .flatMap((text) => text.split("\n"))
      .find((line) => line.startsWith("agents.create "));
  await app.waitUntil(() => createCall() !== undefined);
  const callLine = createCall()!;
  const args = JSON.parse(callLine.slice("agents.create ".length));
  expect(args).toMatchObject({
    name: "NewCody",
    runtime: "claude",
    machineId: "m-primary",
    persona: "",
  });
});

test("agent editor shows Persona and caveat when unpinned on eta, hides both and auto-pins when switching to external", async () => {
  const app = await openPage("edit-eta");
  expect(app.shows("label:Persona")).toBe(true);
  expect(app.shows("label:Follow the project")).toBe(true);
  expect(app.texts()).toContain(
    "Runtimes are listed from the primary for now, and may differ if the project is on another machine.",
  );

  // Pinning to studio hides the follow-project caveat while still on eta.
  await app.press("label:studio (primary)");
  expect(app.texts()).not.toContain(
    "Runtimes are listed from the primary for now, and may differ if the project is on another machine.",
  );

  // Switch back to Follow the project, then change Runtime -> Claude Code.
  await app.press("label:Follow the project");
  await app.press("label:Runtime");
  await app.waitFor("label:Claude Code");
  await app.press("label:Claude Code");

  expect(app.shows("label:Persona")).toBe(false);
  expect(app.shows("label:Follow the project")).toBe(false);
  await app.press("label:Instructions");
  expect(app.shows("label:Persona")).toBe(false);

  await app.press("label:Save");
  await app.waitUntil(() =>
    app.texts().some((line) => line.startsWith("agents.update ")),
  );
  const callLine = app
    .texts()
    .find((line) => line.startsWith("agents.update "))!;
  const args = JSON.parse(callLine.slice("agents.update ".length));
  expect(args).toMatchObject({
    agentId: "a-eta",
    runtime: "claude",
    machineId: "m-primary",
    persona: "",
  });
});

test("an external agent with no model still shows the runtime default", async () => {
  const zh = await openPage("edit-null-ext", "zh-CN");
  expect(zh.texts()).toContain("运行时默认模型");
});

test("a long external model name stays on one line", async () => {
  const app = await openPage("edit-ext");
  await app.press("label:Model");
  const long = `Long ${"Northstar-Reasoning-Preview".repeat(4)} · OpenCode Zen`;
  await app.waitFor(`label:${long}`);
  const short = app.layout("label:Runtime default");
  const row = app.layout(`label:${long}`);
  expect(short).not.toBeNull();
  expect(row).not.toBeNull();
  expect(row!.height).toBe(short!.height);
});

test("agent editor disables Save if a broken external agent has null machineId until pinned", async () => {
  const app = await openPage("edit-null-ext");
  expect(app.shows("label:Follow the project")).toBe(false);
  expect(app.enabled("label:Save")).toBe(false);

  await app.press("label:studio (primary)");
  expect(app.enabled("label:Save")).toBe(true);
});

test("agent setting subtitle and Captain proposal card omit persona for external runtimes", async () => {
  const app = await openPage("list-and-proposals");
  const texts = app.texts();
  // Phone AgentSetting shows instructions, never legacy persona string.
  expect(texts).not.toContain("legacy-should-hide");
  expect(texts.some((t) => t.includes("Work on studio"))).toBe(true);
  // eta proposal shows Persona ("Executor"), external proposal hides legacy persona ("legacy-hidden").
  expect(texts).toContain("Executor");
  expect(texts).not.toContain("legacy-hidden");
});

test("ConversationMembers disables cross-machine external agents with Only on <machine> in en-US and zh-CN", async () => {
  const en = await openPage("conv-members", "en-US");
  expect(en.enabled("label:PrimaryClaude")).toBe(true);
  expect(en.enabled("label:DaemonAcp")).toBe(false);
  expect(en.texts()).toContain("Only on gpu-box");

  await en.press("label:Pick gpu-box");
  await en.waitFor("text:Only on studio");
  expect(en.enabled("label:PrimaryClaude")).toBe(false);
  expect(en.enabled("label:DaemonAcp")).toBe(true);

  const zh = await openPage("conv-members", "zh-CN");
  expect(zh.texts()).toContain("仅限 gpu-box");
  await zh.press("label:Pick gpu-box");
  await zh.waitFor("text:仅限 studio");
});

test("NewConversation drops incompatible selections when switching directory machine", async () => {
  const app = await openPage("new-conv");
  await app.waitFor("text:studio");
  await app.press("text:studio");
  await app.waitFor("text:Studio App");
  await app.press("text:Studio App");

  await app.waitFor("label:PrimaryClaude");
  expect(app.enabled("label:DaemonAcp")).toBe(false);
  expect(app.texts()).toContain("Only on gpu-box");

  // Pick only PrimaryClaude (toggle Ada off, PrimaryClaude on).
  await app.press("label:Ada");
  await app.press("label:PrimaryClaude");

  // Back to the folder step, then to the machine picker, and switch to gpu-box.
  await app.press("label:Back");
  await app.waitFor("text:Studio App");
  await app.press("label:Back");
  await app.waitFor("text:gpu-box");
  await app.press("text:gpu-box");
  await app.waitFor("text:GPU Job");
  await app.press("text:GPU Job");

  await app.waitFor("label:DaemonAcp");
  expect(app.enabled("label:PrimaryClaude")).toBe(false);
  expect(app.texts()).toContain("Only on studio");
  // Previously selected PrimaryClaude is incompatible on gpu-box and was dropped, so Start is disabled.
  expect(app.enabled("label:Start")).toBe(false);
});

test("NewConversation goes back a page with Back and closes at once with the header's close", async () => {
  const app = await openPage("new-conv");
  await app.waitFor("text:studio");
  await app.press("text:studio");
  await app.waitFor("text:Studio App");
  await app.type("label:New conversation", "AkaraChen/eta");
  await app.waitFor("label:Clone AkaraChen/eta");
  await app.press("label:Clone AkaraChen/eta");
  await app.waitFor("text:Clone here");
  expect(app.shows("text:Browse folders")).toBe(false);

  await app.press("label:Back");
  await app.waitFor("text:Browse folders");
  await app.press("label:Clone AkaraChen/eta");
  await app.waitFor("text:Clone here");
  await app.press("label:Close");
  await app.waitUntil(() => !app.shows("label:Close"));
});

test("NewConversation browses another drive without typing and keeps the folder on Back", async () => {
  const app = await openPage("new-conv");
  await app.press("text:gpu-box");
  await app.press("label:Browse folders");
  await app.press("label:E:\\");
  await app.press("label:sample");
  await app.waitFor("text:No subfolders");
  await app.press("label:Select this folder");
  await app.waitFor("text:E:\\sample · gpu-box");
  await app.press("label:Back");
  await app.waitFor("text:No subfolders");
  await app.press("label:Back");
  await app.waitFor("label:Browse folders");
});

test("NewConversation walks into a typed folder and chooses a folder inside it", async () => {
  const app = await openPage("new-conv");
  await app.waitFor("text:studio");
  await app.press("text:studio");
  await app.waitFor("text:Studio App");
  await app.type("label:New conversation", "~/");
  await app.waitFor("text:Choose this folder");
  expect(app.texts().some((text) => text.startsWith("⏎ Choose"))).toBe(true);
});

test("NewConversation goes up a level with the folder it left highlighted", async () => {
  const app = await openPage("new-conv");
  await app.waitFor("text:studio");
  await app.press("text:studio");
  await app.waitFor("text:Studio App");
  await app.type("label:New conversation", "~/code/");
  await app.waitFor("text:Choose this folder");
  await app.press("label:Up one level");
  await app.waitUntil(() => app.texts().includes("⏎ Open code"));
});

test("NewConversation names a new folder in the folder being browsed, and goes back to browsing it", async () => {
  const app = await openPage("new-conv");
  await app.waitFor("text:studio");
  await app.press("text:studio");
  await app.waitFor("text:Studio App");
  await app.type("label:New conversation", "~/code/");
  await app.waitFor("text:Choose this folder");
  await app.press("label:New folder");
  await app.waitFor("text:Type its name");
  expect(app.shows("text:Choose this folder")).toBe(false);
  expect(app.value("label:New conversation")).toBe("~/code/");

  await app.type("label:New conversation", "demo");
  await app.waitFor("text:⏎ Create and choose ~/code/demo");
  await app.press("label:Browse folders");
  await app.waitFor("label:Select this folder");
  expect(app.shows("text:Type its name")).toBe(false);
});

test("NewConversation keeps naming a new folder while it walks into one", async () => {
  const app = await openPage("new-conv");
  await app.waitFor("text:studio");
  await app.press("text:studio");
  await app.waitUntil(() => app.enabled("label:New folder"));
  await app.press("label:New folder");
  await app.waitFor("text:Type its name");
  expect(app.value("label:New conversation")).toBe("~/");

  await app.press("label:code");
  await app.waitUntil(() => app.value("label:New conversation") === "~/code/");
  await app.waitFor("text:Type its name");
});

test("NewConversation does not make a folder whose name is taken or cannot be used", async () => {
  const app = await openPage("new-conv");
  await app.waitFor("text:studio");
  await app.press("text:studio");
  await app.waitUntil(() => app.enabled("label:New folder"));
  await app.press("label:New folder");
  await app.waitFor("text:Type its name");
  await app.type("label:New conversation", "code");
  await app.waitFor("text:Already exists");
  expect(app.enabled("label:New folder “code”")).toBe(false);
  await app.type("label:New conversation", "/a:b");
  await app.waitUntil(() => app.shows("label:New folder “a:b”"));
  expect(app.enabled("label:New folder “a:b”")).toBe(false);
});

test("NewConversation searches a name that starts with new like any other", async () => {
  const app = await openPage("new-conv");
  await app.waitFor("text:studio");
  await app.press("text:studio");
  await app.waitFor("text:Studio App");
  await app.type("label:New conversation", "new demo");
  await app.waitFor("text:No folders match “new demo”");
});

test("NewConversation waits for a folder's list before a key acts on it", async () => {
  const app = await openPage("new-conv");
  await app.waitFor("text:studio");
  await app.press("text:studio");
  await app.waitFor("text:Studio App");
  await app.type("label:New conversation", "~/hold/");
  await app.submit("label:New conversation");
  expect(app.value("label:New conversation")).toBe("~/hold/");

  // A folder that is not there waits too, for the nearest folder that is.
  await app.type("label:New conversation", "gone/");
  await app.submit("label:New conversation");
  expect(app.value("label:New conversation")).toBe("~/hold/gone/");

  await app.clear("label:New conversation");
  await app.type("label:New conversation", "~/code/");
  await app.waitFor("text:⏎ Choose ~/code");
  await app.submit("label:New conversation");
  await app.waitFor("text:2/2");
});

test("NewConversation chooses a folder used lately while the machine is still searching", async () => {
  const app = await openPage("new-conv");
  await app.waitFor("text:studio");
  await app.press("text:studio");
  await app.waitFor("text:Studio App");
  await app.type("label:New conversation", "studio");
  await app.waitFor("text:⏎ Choose /work/studio-app");
  await app.submit("label:New conversation");
  await app.waitFor("text:2/2");
});

test("NewConversation goes back to its list when the machine in use is chosen again", async () => {
  const app = await openPage("new-conv");
  await app.waitFor("text:studio");
  await app.press("text:studio");
  await app.waitFor("text:Studio App");
  await app.type("label:New conversation", "@");
  await app.waitFor("text:⏎ Switch to studio");
  await app.submit("label:New conversation");
  await app.waitFor("text:Studio App");
  expect(app.value("label:New conversation")).toBe("");
});

test("NewConversation moves the highlight onto the ways under the list", async () => {
  const app = await openPage("new-conv");
  await app.waitFor("text:studio");
  await app.press("text:studio");
  await app.waitFor("text:Studio App");
  await app.type("label:New conversation", "zzzq");
  await app.waitFor("text:⏎ Browse folders");
  expect(app.accessibility("label:Browse folders")?.selected).toBe(true);
});

test("NewConversation opens the folder a typed name matches, not the one above it", async () => {
  const app = await openPage("new-conv");
  await app.waitFor("text:studio");
  await app.press("text:studio");
  await app.waitFor("text:Studio App");
  await app.type("label:New conversation", "~/co");
  await app.waitFor("text:⏎ Open code");
  expect(app.shows("text:Choose this folder")).toBe(false);
});

test("NewConversation walks to where a repository is cloned, with the clone on the first row", async () => {
  const app = await openPage("new-conv");
  await app.waitFor("text:studio");
  await app.press("text:studio");
  await app.waitFor("text:Studio App");
  await app.type("label:New conversation", "AkaraChen/eta");
  await app.waitFor("label:Clone AkaraChen/eta");
  await app.press("label:Clone AkaraChen/eta");
  await app.waitFor("text:⏎ Clone to ~/eta");
  expect(app.shows("label:code")).toBe(true);
  expect(app.shows("label:Choose")).toBe(false);
});

test("InviteAgents disables cross-machine external agents with Only on <machine>", async () => {
  const app = await openPage("invite");
  await app.waitFor("label:PrimaryClaude");
  expect(app.enabled("label:PrimaryClaude")).toBe(true);
  expect(app.enabled("label:DaemonAcp")).toBe(false);
  expect(app.texts()).toContain("Only on gpu-box");
});

test("NewTask excludes cross-machine external agents from Executor choices", async () => {
  const app = await openPage("new-task");
  await app.waitFor("label:Executor");
  await app.press("label:Executor");
  await app.waitFor("label:PrimaryClaude");
  expect(app.shows("label:Ada")).toBe(true);
  expect(app.shows("label:PrimaryClaude")).toBe(true);
  expect(app.shows("label:DaemonAcp")).toBe(false);
});

test("task comment @ mentions exclude cross-machine external agents", async () => {
  const app = await openPage("task-detail");
  await app.waitFor("label:Comment");
  await app.type("label:Comment", "@");
  await app.waitFor("label:Mention Ada");
  expect(app.shows("label:Mention Ada")).toBe(true);
  expect(app.shows("label:Mention PrimaryClaude")).toBe(true);
  expect(app.shows("label:Mention DaemonAcp")).toBe(false);
});

// DaemonAcp, on gpu-box, owns a home on studio: it stays, guests are judged by studio.
test("a home group's invite, executor and @ lists keep the owner and judge guests by machine", async () => {
  const invite = await openPage("invite-home");
  await invite.waitFor("label:GpuGuest");
  expect(invite.enabled("label:ExtMissingModel")).toBe(true);
  expect(invite.enabled("label:GpuGuest")).toBe(false);
  expect(invite.texts()).toContain("Only on gpu-box");
  const task = await openPage("new-task-home");
  await task.waitFor("label:Executor");
  await task.press("label:Executor");
  await task.waitFor("label:PrimaryClaude");
  expect(task.shows("label:DaemonAcp")).toBe(true);
  const detail = await openPage("task-detail-home");
  await detail.waitFor("label:Comment");
  await detail.type("label:Comment", "@");
  await detail.waitFor("label:Mention Ada");
  expect(detail.shows("label:Mention DaemonAcp")).toBe(true);
  expect(detail.shows("label:Mention PrimaryClaude")).toBe(true);
  expect(detail.shows("label:Mention GpuGuest")).toBe(false);
});

test("modelWarning shows See it in Runtimes instead of Go to model services for external runtimes", async () => {
  const ext = await openPage("edit-ext-missing-model");
  await ext.waitFor(
    "text:This model is no longer available. Choose another one.",
  );
  expect(ext.shows("label:Go to model services")).toBe(false);
  expect(ext.shows("label:See it in Runtimes")).toBe(true);
  await ext.press("label:See it in Runtimes");
  await ext.waitFor("text:open Runtimes");
  expect(ext.texts()).not.toContain("open modelServices");

  const eta = await openPage("edit-eta-missing-model");
  await eta.waitFor(
    "text:This model is no longer available. Choose another one.",
  );
  expect(eta.shows("label:Go to model services")).toBe(true);
  await eta.press("label:Go to model services");
  await eta.waitFor("text:open modelServices");
  expect(eta.texts()).not.toContain("open Runtimes");
});

test("NewConversation phone zh-CN managed folder previews Windows and POSIX paths and creates on selected machine", async () => {
  const app = await open(fixture, {
    platform: "ios",
    width: 390,
    height: 844,
    locale: "zh-CN",
    urlScheme: "eta://fixture/new-conv-phone",
  });
  await app.waitFor("text:gpu-box");
  await app.press("text:gpu-box");
  await app.waitFor("id:legacy-newconv-managed");
  expect(app.texts()).toContain("让 Eta 自动管理目录");

  await app.press("id:legacy-newconv-managed");
  await app.waitFor("id:legacy-newconv-workspace-path");
  await app.waitFor("text:~\\.eta\\group\\<group> · gpu-box");

  await app.type("id:legacy-newconv-name", "Q2 发布计划");
  await app.waitFor("text:~\\.eta\\group\\q2-发布计划 · gpu-box");

  await app.press("label:更换");
  await app.waitFor("id:legacy-newconv-managed");
  await app.press("label:返回");
  await app.waitFor("text:studio");
  await app.press("text:studio");
  await app.waitFor("id:legacy-newconv-managed");
  await app.press("id:legacy-newconv-managed");
  await app.waitFor("text:~/.eta/group/q2-发布计划 · studio");

  await app.press("label:开始");
  const callLines = () => app.texts().flatMap((line) => line.split("\n"));
  await app.waitUntil(() =>
    callLines().some((line) => line.startsWith("projects.createManaged ")),
  );
  const managedLine = callLines().find((line) =>
    line.startsWith("projects.createManaged "),
  )!;
  expect(
    JSON.parse(managedLine.slice("projects.createManaged ".length)),
  ).toEqual({
    machineId: "m-primary",
    name: "Q2 发布计划",
  });
  await app.waitUntil(() =>
    callLines().some((line) => line.startsWith("conversations.create ")),
  );
  const convLine = callLines().find((line) =>
    line.startsWith("conversations.create "),
  )!;
  expect(
    JSON.parse(convLine.slice("conversations.create ".length)),
  ).toMatchObject({
    projectId: "p-managed",
    name: "Q2 发布计划",
  });
});
