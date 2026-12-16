import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

// Adding, changing and removing MCP servers in Settings › MCP servers, over the scripted host of
// fixtures/mcp-servers.tsx: a global file with `fake-server`, a project file with `app-server`,
// and one project on another machine that the host would refuse (so the form leaves it out).

const fixture = "./fixtures/mcp-servers.tsx";
const sizes = [
  [1440, 900],
  [390, 844],
] as const;

async function settings(width: number, height: number, locale = "en-US") {
  const app = await open(fixture, { width, height, locale });
  await app.waitFor("text:fake-server");
  return app;
}

/** The host calls so far, `target.action args`. */
const calls = (app: App) =>
  app.texts().filter((text) => /^mcp\.\w+ /.test(text));
const called = (app: App, action: string) =>
  calls(app).filter((call) => call.startsWith(`${action} `));

/** Opens the form on the global file, with a command server's name and command typed in. */
async function addCommand(app: App, name: string, command = "npx") {
  await app.press("label:Add server");
  await app.waitFor("text:Servers in this file");
  await app.type("label:Name", name);
  await app.type("label:Command", command);
}

/** Switches the transport menu to a URL. */
async function toUrl(app: App) {
  await app.press("label:Transport");
  await app.press("label:URL");
}

for (const [width, height] of sizes) {
  test(`an added command server is saved to the global file at ${width}`, async () => {
    const app = await settings(width, height);
    await addCommand(app, "my-server");
    await app.type("label:Arguments", "-y\nfake-mcp");
    await app.press("label:Add");
    await app.waitUntil(() =>
      app.texts().some((line) => line.startsWith("Saved. New sessions")),
    );
    const [save] = called(app, "mcp.saveServer");
    expect(save).toContain('"scope":{"kind":"global"}');
    expect(save).toContain('"name":"my-server"');
    expect(save).toContain('"command":"npx"');
    expect(save).toContain('"args":["-y","fake-mcp"]');
    // The file the host answered with, read back into the same form's browser.
    expect(app.texts()).toContain("my-server");
    expect(app.texts()).toContain("Servers in this file");
  });

  test(`a url server can be saved into a project's file at ${width}`, async () => {
    const app = await settings(width, height);
    await app.press("label:Add server");
    await app.waitFor("text:Servers in this file");
    // The project on the daemon is not offered: this host does not write its file.
    await app.press("label:Where to save it");
    expect(app.shows("label:~/app")).toBe(true);
    expect(app.shows("label:~/remote")).toBe(false);
    await app.press("label:~/app");
    await app.waitFor("text:app-server");
    await app.type("label:Name", "app-two");
    await toUrl(app);
    await app.type("label:URL", "https://two.example.com/mcp");
    await app.press("label:Add");
    await app.waitUntil(() =>
      app.texts().some((line) => line.startsWith("Saved. New sessions")),
    );
    const [save] = called(app, "mcp.saveServer");
    expect(save).toContain('"scope":{"kind":"project","projectId":"p-app"}');
    expect(save).toContain('"url":"https://two.example.com/mcp"');
    expect(app.texts()).toContain("app-two");
  });

  test(`an entry is changed in place at ${width}`, async () => {
    const app = await settings(width, height);
    await app.press("label:Add server");
    await app.waitFor("text:fake-server");
    // The form's browser row: nth 0 and 1 are the listed server behind the modal, its title and
    // its ⋯ menu.
    await app.press("label:fake-server >> nth=2");
    await app.waitFor("text:Edit fake-server");
    await app.clear("label:Name");
    await app.type("label:Name", "fake-server-2");
    await app.press("label:Save");
    await app.waitUntil(() =>
      app.texts().some((line) => line.startsWith("Saved. New sessions")),
    );
    const [save] = called(app, "mcp.saveServer");
    expect(save).toContain('"previousName":"fake-server"');
    expect(save).toContain('"name":"fake-server-2"');
    // The browser re-read the file, and the form is ready for another one.
    expect(app.texts()).toContain("fake-server-2");
  });

  test(`a project's entry is removed after a confirmation at ${width}`, async () => {
    const app = await settings(width, height);
    await app.press("label:Add server");
    await app.press("label:Where to save it");
    await app.press("label:~/app");
    await app.waitFor("text:app-server");
    // The browser row's ⋯ menu: the row itself is the only other view named app-server.
    await app.press("label:app-server >> nth=1");
    await app.press("label:Remove");
    await app.waitFor("text:Remove app-server?");
    // The confirm's Remove is the only one left once the menu closed.
    await app.press("label:Remove");
    await app.waitFor("text:Servers in this file");
    await app.waitUntil(() => !app.texts().includes("app-server"));
    const [del] = called(app, "mcp.deleteServer");
    expect(del).toContain('"scope":{"kind":"project","projectId":"p-app"}');
    expect(del).toContain('"name":"app-server"');
  });
}

test("empty fields and a bad env line say what they need", async () => {
  const app = await settings(1440, 900);
  await addCommand(app, "env-server");
  await app.type("label:Environment variables", "API_KEY");
  await app.press("label:Add");
  const texts = app.texts();
  expect(texts).toContain("Line 1: write it as KEY=VALUE.");
  // Nothing was saved while the form refuses.
  expect(called(app, "mcp.saveServer")).toHaveLength(0);
  // An empty form is refused field by field.
  await app.clear("label:Name");
  await app.clear("label:Command");
  await app.press("label:Add");
  const again = app.texts();
  expect(again).toContain("Give it a name.");
  expect(again).toContain("Enter the command that starts it.");
});

test("a url draft that is not an address is refused in the form", async () => {
  const app = await settings(1440, 900);
  await app.press("label:Add server");
  await app.waitFor("text:Servers in this file");
  await app.type("label:Name", "remote");
  await toUrl(app);
  await app.type("label:URL", "not an address");
  await app.press("label:Add");
  expect(app.texts()).toContain("It should be an http(s) address.");
  expect(called(app, "mcp.saveServer")).toHaveLength(0);
});

test("the form is in Chinese on a zh-CN client", async () => {
  const app = await settings(1440, 900, "zh-CN");
  await app.press("label:添加服务器");
  await app.waitFor("text:此文件中的服务器");
  await app.press("label:添加");
  const texts = app.texts();
  expect(texts).toContain("给它起个名字。");
  // The transport starts as a command, so that is what it asks for.
  expect(texts).toContain("请填写启动它的命令。");
  expect(called(app, "mcp.saveServer")).toHaveLength(0);
});

test("a plugin's server is only shown, and its files are the editable ones", async () => {
  const app = await settings(1440, 900);
  // The row's ⋯ menu offers the details, and nothing to change: plugin servers are not files'.
  await app.press("label:plugin-only >> nth=1");
  await app.waitFor("text:Details");
  expect(app.texts()).not.toContain("Edit");
  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.shows("text:Details"));
  await app.press("label:plugin-only >> nth=0");
  await app.waitFor("text:plugin:tools");
});

test("an empty page's only add entry is the empty state's", async () => {
  const app = await open("./fixtures/mcp-servers-empty.tsx", {
    width: 1440,
    height: 900,
  });
  await app.waitFor("text:No MCP servers yet");
  // One add entry on the page, and it is the empty state's: the header's
  // stands down while there is no list to sit above.
  expect(app.count("label:Add server")).toBe(1);
  expect(app.shows("text:No MCP servers yet")).toBe(true);
  // The entry opens the form.
  await app.press("label:Add server");
  await app.waitFor("text:Servers in this file");
});

test("a page with servers adds from the header alone", async () => {
  const app = await settings(1440, 900);
  await app.waitFor("text:fake-server");
  expect(app.count("label:Add server")).toBe(1);
  expect(app.shows("text:No MCP servers yet")).toBe(false);
});
