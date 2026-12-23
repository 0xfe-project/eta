import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const start = async (view: "market" | "plugins" | "settings") => {
  const app = await open("./fixtures/plugin-submits.tsx", {
    platform: "macos",
    width: 1280,
    height: 1800,
    locale: "en-US",
    reducedMotion: true,
  });
  await app.host.send(`show-${view}`);
  return app;
};

const line = (app: App, prefix: string) =>
  app.texts().find((text) => text.startsWith(prefix)) ?? "";

const calls = (app: App) =>
  line(app, "calls: ").slice("calls: ".length).split(" ; ").filter(Boolean);

const names = (app: App) => calls(app).map((call) => call.split("{")[0]);

const count = (app: App, name: string) =>
  names(app).filter((one) => one === name).length;

const sent = async (app: App, name: string, times: number) => {
  await app.waitUntil(() => count(app, name) === times);
  expect(count(app, name)).toBe(times);
};

const last = (app: App, name: string) =>
  calls(app)
    .filter((call) => call.startsWith(`${name}{`))
    .at(-1);

const resolve = (app: App) => app.host.send("resolve");
const refuse = (app: App) => app.host.send("refuse");

const press = (app: App, target: string) => app.press(target).catch(() => {});

const noBanner = (app: App) => expect(line(app, "banner: ")).toBe("banner: ");

const banner = async (app: App) => {
  await app.waitUntil(() => line(app, "banner: ").includes("Host said no"));
  expect(line(app, "banner: ")).toContain("Host said no");
  expect(line(app, "toasts: ")).toBe("toasts: ");
};

const inline = async (app: App, text: string) => {
  await app.waitUntil(() => app.texts().includes(text));
  noBanner(app);
  expect(line(app, "toasts: ")).toBe("toasts: ");
};

const market = async () => {
  const app = await start("market");
  await sent(app, "marketCatalog", 1);
  expect(last(app, "marketCatalog")).toBe('marketCatalog{"mode":"cached"}');
  await resolve(app);
  await sent(app, "marketCatalog", 4);
  await resolve(app);
  await resolve(app);
  await resolve(app);
  await app.waitFor("label:alpha-one");
  return app;
};

test("market: the kept list is read first, then each source, and a second refresh meanwhile is dropped", async () => {
  const app = await start("market");
  await sent(app, "marketCatalog", 1);
  await press(app, "label:Refresh plugins");
  await resolve(app);
  await sent(app, "marketCatalog", 4);
  expect(calls(app).slice(1)).toEqual([
    'marketCatalog{"source":"http://a.test/c.json"}',
    'marketCatalog{"source":"http://b.test/c.json"}',
    'marketCatalog{"source":"composio"}',
  ]);
  await refuse(app);
  await banner(app);
  await resolve(app);
  await resolve(app);
  await app.waitFor("label:alpha-one");
  await app.press("label:Refresh plugins");
  await sent(app, "marketCatalog", 5);
  noBanner(app);
});

test("market: leaving while the kept list is read still reads each source", async () => {
  const app = await start("market");
  await sent(app, "marketCatalog", 1);
  await app.host.send("show-none");
  await resolve(app);
  await sent(app, "marketCatalog", 4);
});

test("market: an open entry is read once per opening, and its failure stays in the detail", async () => {
  const app = await market();
  await app.press("label:alpha-one");
  await sent(app, "marketPreview", 1);
  expect(last(app, "marketPreview")).toBe(
    'marketPreview{"name":"alpha-one","source":"http://a.test/c.json"}',
  );
  await refuse(app);
  await inline(app, "Host said no");
  await app.press("label:Close");
  await app.press("label:alpha-one");
  await sent(app, "marketPreview", 2);
  expect(app.texts()).not.toContain("Host said no");
});

test("market: an answer for the entry that was closed is not shown for the next one", async () => {
  const app = await market();
  await app.press("label:alpha-one");
  await sent(app, "marketPreview", 1);
  await app.press("label:Close");
  await app.press("label:alpha-two");
  await sent(app, "marketPreview", 2);
  await refuse(app);
  await resolve(app);
  await app.waitFor("id:market-info");
  expect(app.texts()).not.toContain("Host said no");
});

test("market: one install at a time, a refusal stays in the detail, and it can be tried again", async () => {
  const app = await market();
  await app.press("label:alpha-one");
  await sent(app, "marketPreview", 1);
  await resolve(app);
  await app.waitFor("id:market-info");
  await app.press("label:Install");
  await press(app, "label:Install");
  await sent(app, "marketInstall", 1);
  expect(last(app, "marketInstall")).toBe(
    `marketInstall{"name":"alpha-one","source":"http://a.test/c.json","sha":"${"b".repeat(40)}"}`,
  );
  await refuse(app);
  await inline(app, "Host said no");
  await app.press("label:Install");
  await sent(app, "marketInstall", 2);
  expect(app.texts()).not.toContain("Host said no");
  await resolve(app);
  await sent(app, "marketCatalog", 5);
  await press(app, "label:Install");
  await resolve(app);
  await sent(app, "marketCatalog", 8);
  expect(count(app, "marketInstall")).toBe(2);
  expect(count(app, "marketPreview")).toBe(1);
});

test("market: installing before the preview answered reads it first, then installs", async () => {
  const app = await market();
  await app.press("label:alpha-one");
  await sent(app, "marketPreview", 1);
  await app.press("label:Install");
  await sent(app, "marketPreview", 2);
  expect(count(app, "marketInstall")).toBe(0);
  await resolve(app);
  await resolve(app);
  await sent(app, "marketInstall", 1);
});

test("market: connect, add and remove share one busy flag, and their failures stay in the detail", async () => {
  const app = await market();
  await app.press("label:Exa");
  await app.press("label:Add");
  await press(app, "label:Add");
  await sent(app, "composioAdd", 1);
  await app.press("label:Close");
  await app.press("label:Gmail");
  await press(app, "label:Re-authenticate");
  expect(count(app, "composioLink")).toBe(0);
  await refuse(app);
  await app.press("label:Close");
  await app.press("label:Exa");
  await app.press("label:Add");
  await sent(app, "composioAdd", 2);
  await refuse(app);
  await inline(app, "Host said no");
  await app.press("label:Add");
  await sent(app, "composioAdd", 3);
  await resolve(app);
  await app.waitFor("label:Remove");
  await app.press("label:Remove");
  await press(app, "label:Remove");
  await sent(app, "composioRemove", 1);
  await refuse(app);
  await inline(app, "Host said no");
});

test("market: connecting opens the link's address", async () => {
  const app = await market();
  await app.press("label:Gmail");
  await app.press("label:Re-authenticate");
  await sent(app, "composioLink", 1);
  await resolve(app);
  await app.waitFor("text:opened: https://connect.test/x");
});

test("market: a refused disconnect keeps the dialog and can be tried again", async () => {
  const app = await market();
  await app.press("label:Gmail");
  await app.press("label:Disconnect");
  await app.press("label:Delete on Composio");
  await press(app, "label:Delete on Composio");
  await sent(app, "composioDisconnect", 1);
  await refuse(app);
  await inline(app, "Could not disconnect. Try again later.");
  await app.press("label:Delete on Composio");
  await sent(app, "composioDisconnect", 2);
  expect(app.texts()).not.toContain("Could not disconnect. Try again later.");
  await resolve(app);
  await app.waitUntil(() => !app.shows("label:Delete on Composio"));
});

test("market: clearing the cache reads everything again, even when the clear is refused", async () => {
  const app = await market();
  await app.press("label:Clear cache");
  await sent(app, "marketClearCache", 1);
  expect(count(app, "marketCatalog")).toBe(4);
  await refuse(app);
  await sent(app, "marketCatalog", 5);
  expect(last(app, "marketCatalog")).toBe('marketCatalog{"mode":"cached"}');
  noBanner(app);
});

test("plugins: one recheck at a time, a refusal shows in the banner", async () => {
  const app = await start("plugins");
  await app.press("label:Refresh plugins");
  await press(app, "label:Refresh plugins");
  await sent(app, "recheck", 1);
  await refuse(app);
  await banner(app);
  await app.press("label:Refresh plugins");
  await sent(app, "recheck", 2);
  noBanner(app);
});

const dialogRemove = "label:Remove >> nth=3";

test("plugins: a plugin being removed is asked once, and the dialog stays on a refusal", async () => {
  const app = await start("plugins");
  await app.press("label:Remove >> nth=0");
  await app.press(dialogRemove);
  await press(app, dialogRemove);
  await sent(app, "remove", 1);
  expect(last(app, "remove")).toBe('remove{"name":"one-git"}');
  await refuse(app);
  await banner(app);
  expect(app.shows("text:Remove one-git?")).toBe(true);
  await app.press(dialogRemove);
  await sent(app, "remove", 2);
  noBanner(app);
  await resolve(app);
  await app.waitUntil(() => !app.shows("text:Remove one-git?"));
});

test("plugins: an update is one per plugin, and its failure shows in the banner with a retry", async () => {
  const app = await start("plugins");
  await app.press("label:Update >> nth=0");
  await press(app, "label:Update >> nth=0");
  await app.press("label:Update >> nth=1");
  await sent(app, "update", 2);
  expect(calls(app)).toEqual([
    'update{"name":"one-git"}',
    'update{"name":"two-git"}',
  ]);
  await refuse(app);
  await app.waitUntil(() => line(app, "banner: ").includes("Host said no"));
  await app.press("label:Retry");
  await sent(app, "update", 3);
  expect(last(app, "update")).toBe('update{"name":"one-git"}');
});

test("configure: access and save hold each other off, and a ready answer closes", async () => {
  const app = await start("plugins");
  await app.press("label:Values");
  await app.type("label:Api key", "k");
  await app.press("label:Agent access");
  await app.press("label:Value");
  await sent(app, "setLevel", 1);
  await press(app, "label:Save");
  expect(count(app, "configure")).toBe(0);
  await resolve(app);
  await app.press("label:Save");
  await press(app, "label:Save");
  await sent(app, "configure", 1);
  await refuse(app);
  await banner(app);
  await app.press("label:Save");
  await sent(app, "configure", 2);
  noBanner(app);
  await resolve(app);
  await app.waitUntil(() => app.count("label:Save") === 0);
});

test("plugins: a switch sends every flip and only the last one's failure is told", async () => {
  const app = await start("plugins");
  const toggle = "label:Enabled: one-git";
  await app.press(toggle);
  await app.press(toggle);
  await sent(app, "setEnabled", 2);
  expect(calls(app)).toEqual([
    'setEnabled{"name":"one-git","enabled":false}',
    'setEnabled{"name":"one-git","enabled":true}',
  ]);
  await refuse(app);
  expect(line(app, "toasts: ")).toBe("toasts: ");
  await refuse(app);
  await app.waitUntil(() => line(app, "toasts: ").includes("Couldn’t save"));
  noBanner(app);
  await app.waitUntil(() => app.accessibility(toggle)?.checked === "true");
});

test("plugins: the switch of a Composio toolkit tells its failure in a toast", async () => {
  const app = await start("plugins");
  const toggle = "label:Enabled: @composio/gmail";
  await app.press(toggle);
  await sent(app, "setEnabled", 1);
  expect(last(app, "setEnabled")).toBe(
    'setEnabled{"name":"@composio/gmail","enabled":false}',
  );
  await refuse(app);
  await app.waitUntil(() => line(app, "toasts: ").includes("Couldn’t save"));
  noBanner(app);
  await app.waitUntil(() => app.accessibility(toggle)?.checked === "true");
});

test("plugins: signing in again and removing a toolkit send every press and say failures in place", async () => {
  const app = await start("plugins");
  await app.press("label:Re-authenticate");
  await app.press("label:Re-authenticate");
  await sent(app, "composioLink", 2);
  await refuse(app);
  await inline(app, "Host said no");
  await resolve(app);
  await app.waitFor("text:opened: https://connect.test/x");
  await app.press("label:Remove >> nth=2");
  await sent(app, "composioRemove", 1);
  expect(app.texts()).not.toContain("Host said no");
  await refuse(app);
  await inline(app, "Host said no");
});

test("add from git: one add at a time, a refusal shows in the banner, success closes", async () => {
  const app = await start("plugins");
  await app.press("label:Add from git");
  await app.type("label:Repository", "https://example.com/new.git");
  await app.press("label:Add");
  await press(app, "label:Add");
  await sent(app, "add", 1);
  expect(last(app, "add")).toBe('add{"repo":"https://example.com/new.git"}');
  await refuse(app);
  await app.waitUntil(() => line(app, "banner: ").includes("Host said no"));
  await app.press("label:Add");
  await sent(app, "add", 2);
  await resolve(app);
  await app.waitUntil(() => app.count("label:Repository") === 0);
});

test("env: every press of Save is sent, a refusal shows in the banner", async () => {
  const app = await start("plugins");
  await app.press("label:need-plugin");
  await app.type("label:Value", "secret");
  await app.press("label:Save variables");
  await app.press("label:Save variables");
  await sent(app, "setEnv", 2);
  expect(last(app, "setEnv")).toContain('"server":"std"');
  await refuse(app);
  await banner(app);
});

test("headers: every press of Save is sent, a refusal shows in the banner", async () => {
  const app = await start("plugins");
  await app.press("label:remote-plugin");
  await app.press("label:Save headers");
  await app.press("label:Save headers");
  await sent(app, "setHeaders", 2);
  await refuse(app);
  await banner(app);
});

test("servers: a test is one call, its result shows, and a refusal shows in the banner", async () => {
  const app = await start("plugins");
  await app.press("label:remote-plugin");
  await app.press("label:Test connection");
  await sent(app, "testServer", 1);
  await refuse(app);
  await banner(app);
  await app.press("label:Test connection");
  await sent(app, "testServer", 2);
  await resolve(app);
  await app.waitFor("text:Connected · 1 ms");
  noBanner(app);
});

test("servers: log in opens the page the host answers with", async () => {
  const app = await start("plugins");
  await app.press("label:remote-plugin");
  await app.press("label:Log in");
  await sent(app, "loginServer", 1);
  await resolve(app);
  await app.waitUntil(() => app.openedUrls().length === 1);
  expect(app.openedUrls()).toEqual(["https://login.test/authorize"]);
});

test("plugins: a flip the host never publishes gives way to what the host says", async () => {
  const app = await start("plugins");
  const flip = "label:Enabled: one-git";
  await app.press(flip);
  await sent(app, "setEnabled", 1);
  expect(String(app.accessibility(flip)?.checked)).toBe("false");
  await resolve(app);
  await app.waitUntil(
    () => String(app.accessibility(flip)?.checked) === "true",
  );
});

test("servers: log in and log out hold each other off until answered", async () => {
  const app = await start("plugins");
  await app.press("label:signed-plugin");
  await app.press("label:Log out");
  await press(app, "label:Log out");
  await sent(app, "logoutServer", 1);
  await refuse(app);
  await banner(app);
  await app.press("label:Log out");
  await sent(app, "logoutServer", 2);
});

test("servers: a finished Cursor sign-in tests the server again", async () => {
  const app = await start("plugins");
  await app.press("label:cursor-plugin");
  await app.press("label:Sign in with Cursor account");
  await sent(app, "cursorLoginStart", 1);
  await resolve(app);
  await sent(app, "cursorLoginStatus", 1);
  await resolve(app);
  await sent(app, "testServer", 1);
});

test("missing values: the field is saved first, then the variables, one save at a time", async () => {
  const app = await start("plugins");
  await app.host.send("saved-env");
  await app.press("label:need-plugin");
  await app.type("id:missing-values >> label:Api key", "k");
  await app.type("id:missing-values >> label:TOKEN", "t");
  await app.press("id:missing-values >> label:Save");
  await press(app, "id:missing-values >> label:Save");
  await sent(app, "configure", 1);
  expect(count(app, "setEnv")).toBe(0);
  await app.host.send("edited-elsewhere");
  await resolve(app);
  await sent(app, "setEnv", 1);
  expect(last(app, "setEnv")).toBe(
    'setEnv{"name":"need-plugin","server":"std","env":[{"name":"KEEP","value":null,"secret":true},{"name":"PLAIN","value":"p2","secret":false},{"name":"TOKEN","value":"t","secret":true}]}',
  );
  await app.waitUntil(
    () => app.value("id:missing-values >> label:Api key") === "",
  );
  await refuse(app);
  await banner(app);
  expect(app.value("id:missing-values >> label:TOKEN")).toBe("t");
  await app.press("id:missing-values >> label:Save");
  await sent(app, "setEnv", 2);
  expect(count(app, "configure")).toBe(1);
});

test("missing values: a refused field stops before the variables", async () => {
  const app = await start("plugins");
  await app.press("label:need-plugin");
  await app.type("id:missing-values >> label:Api key", "k");
  await app.type("id:missing-values >> label:TOKEN", "t");
  await app.press("id:missing-values >> label:Save");
  await sent(app, "configure", 1);
  await refuse(app);
  await banner(app);
  expect(count(app, "setEnv")).toBe(0);
});

test("market settings: one change at a time across the page, each failure in its own place", async () => {
  const app = await start("settings");
  await sent(app, "marketSettings", 1);
  await resolve(app);
  await app.waitFor("label:Use Cursor");
  await app.press("label:Use Cursor");
  await press(app, "label:Remove source Cursor");
  await press(app, "label:Clear cache");
  await sent(app, "marketSetSourceEnabled", 1);
  expect(count(app, "marketRemoveSource")).toBe(0);
  expect(count(app, "marketClearCache")).toBe(0);
  await refuse(app);
  await inline(app, "Host said no");
  await app.press("label:Remove source Cursor");
  await sent(app, "marketRemoveSource", 1);
  await refuse(app);
  await inline(app, "Host said no");
  await app.press("label:Clear cache");
  await sent(app, "marketClearCache", 1);
  await refuse(app);
  await inline(app, "Host said no");
  await app.type("label:Proxy prefix (http or https)", "https://p.test");
  await app.press("label:Save proxy");
  await sent(app, "marketSetProxy", 1);
  await refuse(app);
  await inline(app, "Host said no");
  await app.type("label:Composio API key", "ak");
  await app.press("label:Replace key");
  await sent(app, "composioSetKey", 1);
  await refuse(app);
  await inline(app, "Host said no");
  await app.type(
    "label:Catalog address (http or https)",
    "https://n.test/c.json",
  );
  await app.press("label:Add source");
  await sent(app, "marketAddSource", 1);
  await refuse(app);
  await inline(app, "Host said no");
});

test("market settings: a saved key reads the sources again before the next change", async () => {
  const app = await start("settings");
  await resolve(app);
  await app.waitFor("label:Use Cursor");
  await app.type("label:Composio API key", "ak");
  await app.press("label:Replace key");
  await sent(app, "composioSetKey", 1);
  await resolve(app);
  await sent(app, "marketSettings", 2);
  await press(app, "label:Use Cursor");
  expect(count(app, "marketSetSourceEnabled")).toBe(0);
  await resolve(app);
  await app.waitFor("text:Composio API key saved");
  await app.press("label:Use Cursor");
  await sent(app, "marketSetSourceEnabled", 1);
});

test("plugins: the toast's retry still sends after the page is left", async () => {
  const app = await start("plugins");
  await app.press("label:Enabled: one-git");
  await refuse(app);
  await app.waitUntil(() => line(app, "toasts: ").includes("Couldn’t save"));
  await app.host.send("show-none");
  await app.press("label:Retry");
  await sent(app, "setEnabled", 2);
});

test("plugins: an update's retry still sends after the page is left", async () => {
  const app = await start("plugins");
  await app.press("label:Update >> nth=0");
  await refuse(app);
  await app.host.send("show-none");
  await app.press("label:Retry");
  await sent(app, "update", 2);
});
