import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

type View = "installed" | "market" | "skills" | "setup";

const start = async (view: View, before: string[] = []) => {
  const app = await open("./fixtures/next-plugin-submits.tsx", {
    platform: "macos",
    width: 1280,
    height: 1800,
    locale: "en-US",
  });
  for (const event of before) await app.host.send(event);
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

const reads = (app: App, name: string) =>
  line(app, "reads: ")
    .split(" ")
    .filter((one) => one === name).length;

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

const shown = async (app: App, text: string) => {
  await app.waitUntil(() => app.texts().includes(text));
  expect(app.texts()).toContain(text);
};

const inline = async (app: App, text = "Host said no") => {
  await shown(app, text);
  noBanner(app);
  expect(line(app, "toasts: ")).toBe("toasts: ");
};

const gone = async (app: App, target: string) => {
  await app.waitUntil(() => app.count(target) === 0);
  expect(app.count(target)).toBe(0);
};

const market = async () => {
  const app = await start("market");
  await sent(app, "marketCatalog", 1);
  await resolve(app);
  await sent(app, "marketCatalog", 3);
  await resolve(app);
  await resolve(app);
  await app.waitFor("id:next-market-card:alpha-one");
  return app;
};

const card = async (app: App, name: string) => {
  await app.press(`id:next-market-card:${name}`);
  await app.waitFor("id:next-market-preview-modal");
};

const closeCard = async (app: App) => {
  await app.press("id:next-market-preview-close-btn");
  await gone(app, "id:next-market-preview-modal");
};

const plugin = async (name: string) => {
  const app = await start("installed");
  await app.press(`id:next-plugin-item:${name}`);
  await app.waitFor(`id:next-plugin-detail:${name}`);
  return app;
};

const composio = async (slug: string, before: string[] = []) => {
  const app = await start("installed", before);
  await app.press(`id:next-composio-item:${slug}`);
  await app.waitFor(`id:next-composio-detail:${slug}`);
  return app;
};

test("market: the kept list is read first, then each source, and a second refresh meanwhile is dropped", async () => {
  const app = await start("market");
  await sent(app, "marketCatalog", 1);
  expect(last(app, "marketCatalog")).toBe('marketCatalog{"mode":"cached"}');
  await press(app, "id:next-market-more-btn");
  await press(app, "label:Refresh catalog");
  await resolve(app);
  await sent(app, "marketCatalog", 3);
  expect(calls(app).slice(1)).toEqual([
    'marketCatalog{"source":"http://a.test/c.json"}',
    'marketCatalog{"source":"composio"}',
  ]);
  await refuse(app);
  await banner(app);
  await resolve(app);
  await app.waitFor("id:next-market-card:alpha-one");
  await app.press("id:next-market-more-btn");
  await app.press("label:Refresh catalog");
  await sent(app, "marketCatalog", 4);
  noBanner(app);
});

test("market: with no list at all a refused read says so on the page, and refresh asks again", async () => {
  const app = await start("market");
  await sent(app, "marketCatalog", 1);
  await refuse(app);
  await sent(app, "marketCatalog", 2);
  expect(last(app, "marketCatalog")).toBe("marketCatalog{}");
  await refuse(app);
  const offline = "Can't reach the host. Try again once it's connected.";
  await app.waitUntil(() => app.shows(offline));
  await app.press("id:next-market-more-btn");
  await app.press("label:Refresh catalog");
  await sent(app, "marketCatalog", 3);
  await app.waitUntil(() => !app.shows(offline));
});

test("market: clearing the cache reads the catalog again, also after a refusal", async () => {
  const app = await market();
  await app.press("id:next-market-more-btn");
  await app.press("id:next-market-clear-cache");
  await sent(app, "marketClearCache", 1);
  await refuse(app);
  await sent(app, "marketCatalog", 4);
  expect(last(app, "marketCatalog")).toBe('marketCatalog{"mode":"cached"}');
  await gone(app, "id:next-market-card:alpha-one");
});

test("market: an open entry is read once per opening, and its failure stays in the preview", async () => {
  const app = await market();
  await card(app, "alpha-one");
  await sent(app, "marketPreview", 1);
  expect(last(app, "marketPreview")).toBe(
    'marketPreview{"name":"alpha-one","source":"http://a.test/c.json"}',
  );
  await refuse(app);
  await inline(app);
  await closeCard(app);
  await card(app, "alpha-one");
  await sent(app, "marketPreview", 2);
  expect(app.texts()).not.toContain("Host said no");
});

test("market: the preview of a plugin that starts no server says nothing about host commands", async () => {
  const app = await market();
  await card(app, "alpha-one");
  await sent(app, "marketPreview", 1);
  await resolve(app);
  await shown(app, "pinned @bbbbbbb");
  expect(app.count("id:next-preview-host-commands")).toBe(0);
});

test("market: a late failure for the entry that was closed is not shown for the next one", async () => {
  const app = await market();
  await card(app, "alpha-one");
  await sent(app, "marketPreview", 1);
  await closeCard(app);
  await card(app, "alpha-two");
  await sent(app, "marketPreview", 2);
  await refuse(app);
  await resolve(app);
  await app.waitFor("id:next-market-preview-install-btn");
  expect(app.texts()).not.toContain("Host said no");
});

test("market: one install at a time across the page, a refusal stays in the preview, and it can be tried again", async () => {
  const app = await market();
  await card(app, "alpha-one");
  await sent(app, "marketPreview", 1);
  await resolve(app);
  await app.press("id:next-market-preview-install-btn");
  await press(app, "id:next-market-preview-install-btn");
  await sent(app, "marketInstall", 1);
  expect(last(app, "marketInstall")).toBe(
    `marketInstall{"name":"alpha-one","source":"http://a.test/c.json","sha":"${"b".repeat(40)}"}`,
  );
  await closeCard(app);
  await card(app, "Exa");
  await press(app, "id:next-market-preview-primary-btn");
  expect(count(app, "composioAdd")).toBe(0);
  await refuse(app);
  await closeCard(app);
  await card(app, "alpha-one");
  await sent(app, "marketPreview", 2);
  await resolve(app);
  await app.press("id:next-market-preview-install-btn");
  await sent(app, "marketInstall", 2);
  await refuse(app);
  await inline(app);
  await app.press("id:next-market-preview-install-btn");
  await sent(app, "marketInstall", 3);
});

test("market: an install reads the catalog again before the next change is taken", async () => {
  const app = await market();
  await card(app, "alpha-one");
  await sent(app, "marketPreview", 1);
  await resolve(app);
  await app.press("id:next-market-preview-install-btn");
  await sent(app, "marketInstall", 1);
  await resolve(app);
  await sent(app, "marketCatalog", 4);
  await press(app, "id:next-market-preview-install-btn");
  expect(count(app, "marketInstall")).toBe(1);
  await resolve(app);
  await sent(app, "marketCatalog", 6);
  await resolve(app);
  await resolve(app);
  await gone(app, "id:next-market-preview-modal");
});

test("market: an install whose preview failed reads it first", async () => {
  const app = await market();
  await card(app, "alpha-one");
  await sent(app, "marketPreview", 1);
  await refuse(app);
  await inline(app);
  await app.press("id:next-market-preview-install-btn");
  await sent(app, "marketPreview", 2);
  expect(count(app, "marketInstall")).toBe(0);
  await resolve(app);
  await sent(app, "marketInstall", 1);
});

test("market: adding a toolkit sends once, says why it was not added, and removing closes the preview", async () => {
  const app = await market();
  await card(app, "Exa");
  await app.press("id:next-market-preview-primary-btn");
  await press(app, "id:next-market-preview-primary-btn");
  await sent(app, "composioAdd", 1);
  expect(last(app, "composioAdd")).toBe('composioAdd{"slug":"exa"}');
  await refuse(app);
  await inline(app);
  await app.press("id:next-market-preview-primary-btn");
  await sent(app, "composioAdd", 2);
  await app.host.send("resolve-missing-key");
  await inline(app, "Composio needs an API key");
  await app.press("id:next-market-preview-primary-btn");
  await sent(app, "composioAdd", 3);
  await resolve(app);
  await app.waitFor("id:next-market-preview-danger-btn");
  await app.press("id:next-market-preview-danger-btn");
  await press(app, "id:next-market-preview-danger-btn");
  await sent(app, "composioRemove", 1);
  await refuse(app);
  await inline(app);
  await app.press("id:next-market-preview-danger-btn");
  await sent(app, "composioRemove", 2);
  await resolve(app);
  await gone(app, "id:next-market-preview-modal");
});

test("market: connecting opens one sign-in and names a missing managed login in the reader's words", async () => {
  const app = await market();
  await card(app, "Notion");
  await app.press("id:next-market-preview-primary-btn");
  await press(app, "id:next-market-preview-primary-btn");
  await sent(app, "composioLink", 1);
  expect(last(app, "composioLink")).toBe('composioLink{"slug":"notion"}');
  await app.host.send("refuse-no-login");
  await inline(
    app,
    "Composio has no managed sign-in for this service. Create your own auth config for it in the Composio dashboard (you bring your own OAuth app's client ID and secret), then come back and press Connect.",
  );
  await app.press("id:next-market-preview-primary-btn");
  await sent(app, "composioLink", 2);
  const before = reads(app, "composioConnected");
  await resolve(app);
  await app.waitUntil(() => reads(app, "composioConnected") > before);
  noBanner(app);
  expect(app.openedUrls()).toEqual(["https://connect.test/x"]);
  await app.host.send("notion-connected");
  await app.waitFor("id:next-market-preview-danger-btn", { timeout: 10_000 });
});

test("market: an install that still needs setup stays open and offers to configure", async () => {
  const app = await market();
  await app.host.send("needs-setup");
  await card(app, "alpha-one");
  await sent(app, "marketPreview", 1);
  await resolve(app);
  await app.press("id:next-market-preview-install-btn");
  await sent(app, "marketInstall", 1);
  await resolve(app);
  await sent(app, "marketCatalog", 4);
  await resolve(app);
  await sent(app, "marketCatalog", 6);
  await resolve(app);
  await resolve(app);
  await app.waitFor("id:next-market-preview-configure-btn");
});

test("market: a disconnect in flight holds the other changes off", async () => {
  const app = await market();
  await card(app, "Gmail");
  await app.waitFor("id:next-market-preview-danger-btn");
  await app.press("id:next-market-preview-danger-btn");
  await app.press("id:next-market-composio-disconnect-confirm");
  await sent(app, "composioDisconnect", 1);
  await app.press("text:Cancel");
  await gone(app, "id:next-market-composio-disconnect-modal");
  await closeCard(app);
  await card(app, "Exa");
  await press(app, "id:next-market-preview-primary-btn");
  await app.wait(200);
  expect(count(app, "composioAdd")).toBe(0);
});

test("market: disconnecting sends once and keeps the question open when refused", async () => {
  const app = await market();
  await card(app, "Gmail");
  await app.waitFor("id:next-market-preview-danger-btn");
  await app.press("id:next-market-preview-danger-btn");
  await app.press("id:next-market-composio-disconnect-confirm");
  await press(app, "id:next-market-composio-disconnect-confirm");
  await sent(app, "composioDisconnect", 1);
  await app.host.send("resolve-missing-key");
  await inline(app, "Could not disconnect. Try again later.");
  await app.press("id:next-market-composio-disconnect-confirm");
  await sent(app, "composioDisconnect", 2);
  await refuse(app);
  await inline(app);
  await app.press("id:next-market-composio-disconnect-confirm");
  await sent(app, "composioDisconnect", 3);
  await resolve(app);
  await gone(app, "id:next-market-composio-disconnect-modal");
  await gone(app, "id:next-market-preview-modal");
});

test("installed: a plugin switch sends once, and a refusal goes to the banner", async () => {
  const app = await plugin("one-git");
  await app.press("id:next-plugin-toggle:one-git");
  await press(app, "id:next-plugin-toggle:one-git");
  await sent(app, "setEnabled", 1);
  expect(last(app, "setEnabled")).toBe(
    'setEnabled{"name":"one-git","enabled":false}',
  );
  await refuse(app);
  await banner(app);
  await app.press("id:next-plugin-toggle:one-git");
  await sent(app, "setEnabled", 2);
  noBanner(app);
});

test("installed: a toolkit switch stays busy until the toolkits are read again, also after a refusal", async () => {
  const app = await composio("gmail");
  await app.host.send("hold-composio-plugins");
  await app.press("id:next-composio-toggle:gmail");
  await press(app, "id:next-composio-toggle:gmail");
  await sent(app, "setEnabled", 1);
  await refuse(app);
  await banner(app);
  await sent(app, "composioPlugins", 1);
  await press(app, "id:next-composio-toggle:gmail");
  expect(count(app, "setEnabled")).toBe(1);
  await resolve(app);
  await app.press("id:next-composio-toggle:gmail");
  await sent(app, "setEnabled", 2);
});

test("installed: disconnecting a toolkit holds every other toolkit change", async () => {
  const app = await composio("gmail");
  await app.press("id:next-composio-remove:gmail");
  await app.press("id:next-installed-composio-disconnect-confirm");
  await press(app, "id:next-installed-composio-disconnect-confirm");
  await sent(app, "composioDisconnect", 1);
  await app.press("text:Cancel");
  await gone(app, "id:next-installed-composio-disconnect-modal");
  await app.press("id:next-composio-item:hn");
  await press(app, "id:next-composio-remove:hn");
  expect(count(app, "composioRemove")).toBe(0);
  await app.host.send("resolve-missing-key");
  await inline(app, "Could not disconnect. Try again later.");
  await app.press("id:next-composio-remove:hn");
  await sent(app, "composioRemove", 1);
  await refuse(app);
  await inline(app);
  await app.press("id:next-composio-remove:hn");
  await sent(app, "composioRemove", 2);
  await resolve(app);
  await app.waitFor("id:next-plugin-detail:env-plugin");
});

test("installed: a disconnected toolkit is no longer the selected one", async () => {
  const app = await composio("gmail");
  await app.press("id:next-composio-remove:gmail");
  await app.press("id:next-installed-composio-disconnect-confirm");
  await sent(app, "composioDisconnect", 1);
  await resolve(app);
  await gone(app, "id:next-composio-detail:gmail");
});

test("installed: reconnecting a toolkit sends once and keeps its failure on the page", async () => {
  const app = await composio("gmail");
  await app.press("text:Re-authenticate");
  await press(app, "text:Re-authenticate");
  await sent(app, "composioLink", 1);
  await app.host.send("refuse-no-login");
  await inline(
    app,
    "Composio has no managed sign-in for this service. Create your own auth config for it in the Composio dashboard (you bring your own OAuth app's client ID and secret), then come back and press Connect.",
  );
  await app.press("text:Re-authenticate");
  await sent(app, "composioLink", 2);
});

test("installed: a field's access level and its value are saved one at a time", async () => {
  const app = await plugin("field-plugin");
  await app.type("id:next-plugin-field:api", "k1");
  await app.press("id:next-plugin-access:api");
  await app.press("id:next-plugin-level:api:value");
  await sent(app, "setLevel", 1);
  await gone(app, "id:next-plugin-level:api:value");
  expect(last(app, "setLevel")).toBe(
    'setLevel{"name":"field-plugin","field":"api","level":"value"}',
  );
  await press(app, "id:next-plugin-save-config:field-plugin");
  expect(count(app, "configure")).toBe(0);
  await refuse(app);
  await banner(app);
  await app.press("id:next-plugin-save-config:field-plugin");
  await press(app, "id:next-plugin-save-config:field-plugin");
  await sent(app, "configure", 1);
  expect(last(app, "configure")).toBe(
    'configure{"name":"field-plugin","values":{"api":"k1"}}',
  );
  await app.press("id:next-plugin-access:api");
  await app.press("id:next-plugin-level:api:value");
  expect(count(app, "setLevel")).toBe(1);
  await app.press("id:next-plugin-access:api");
  await gone(app, "id:next-plugin-level:api:value");
  await refuse(app);
  await banner(app);
  await app.press("id:next-plugin-save-config:field-plugin");
  await sent(app, "configure", 2);
  await resolve(app);
  await app.waitFor("text:Saved");
});

test("installed: an update shows progress, sends once, and its retry sends again after the page is left", async () => {
  const app = await plugin("one-git");
  await app.press("id:next-plugin-update:one-git");
  await press(app, "id:next-plugin-update:one-git");
  await sent(app, "update", 1);
  expect(last(app, "update")).toBe('update{"name":"one-git"}');
  await refuse(app);
  await app.waitUntil(() => line(app, "banner: ") === "banner: Host said no");
  await app.host.send("show-none");
  await app.press("label:Retry");
  await sent(app, "update", 2);
});

test("installed: updating all sends once and can be tried again", async () => {
  const app = await plugin("one-git");
  await app.press("id:next-plugins-list-more-btn");
  await app.press("id:next-plugins-update-all-btn");
  await press(app, "id:next-plugins-update-all-btn");
  await sent(app, "update", 1);
  expect(last(app, "update")).toBe("update{}");
  await refuse(app);
  await app.waitUntil(() => line(app, "banner: ") === "banner: Host said no");
  await shown(app, "Update failed");
  await app.press("id:next-plugins-list-more-btn");
  await app.press("id:next-plugins-update-all-btn");
  await sent(app, "update", 2);
  await resolve(app);
  await app.press("id:next-plugins-list-more-btn");
  await app.press("id:next-plugins-update-all-btn");
  await sent(app, "update", 3);
});

test("installed: removing sends once; a refusal still closes the question and reaches the banner", async () => {
  const app = await plugin("two-git");
  await app.press("id:next-plugin-more:two-git");
  await app.press("id:next-plugin-remove:two-git");
  await app.press("id:next-plugin-remove-confirm");
  await press(app, "id:next-plugin-remove-confirm");
  await sent(app, "remove", 1);
  expect(last(app, "remove")).toBe('remove{"name":"two-git"}');
  await refuse(app);
  await banner(app);
  await gone(app, "id:next-plugin-remove-modal");
  await gone(app, "id:next-plugin-detail:two-git");
  await app.press("id:next-plugin-item:two-git");
  await app.press("id:next-plugin-more:two-git");
  await app.press("id:next-plugin-remove:two-git");
  await app.press("id:next-plugin-remove-confirm");
  await sent(app, "remove", 2);
});

test("installed: rechecking sends once at a time", async () => {
  const app = await start("installed");
  await app.press("id:next-plugins-list-more-btn");
  await app.press("id:next-plugins-refresh-btn");
  await press(app, "id:next-plugins-refresh-btn");
  await sent(app, "recheck", 1);
  await refuse(app);
  await banner(app);
  await app.press("id:next-plugins-list-more-btn");
  await app.press("id:next-plugins-refresh-btn");
  await sent(app, "recheck", 2);
  noBanner(app);
});

test("servers: a test sends once, shows its refusal in the banner, and can run again", async () => {
  const app = await plugin("remote-plugin");
  await app.press("id:next-plugin-server-test:api");
  await press(app, "id:next-plugin-server-test:api");
  await sent(app, "testServer", 1);
  expect(last(app, "testServer")).toBe(
    'testServer{"name":"remote-plugin","server":"api"}',
  );
  await refuse(app);
  await banner(app);
  await app.press("id:next-plugin-server-test:api");
  await sent(app, "testServer", 2);
  await resolve(app);
  await app.waitFor("id:next-plugin-server-result:api");
});

test("servers: signing in and out send once, with this host as the way back", async () => {
  const app = await plugin("remote-plugin");
  await app.press("id:next-plugin-server-login:api");
  await press(app, "id:next-plugin-server-login:api");
  await sent(app, "loginServer", 1);
  expect(last(app, "loginServer")).toBe(
    'loginServer{"name":"remote-plugin","server":"api","redirectOrigin":"http://127.0.0.1:4242"}',
  );
  await refuse(app);
  await banner(app);
  await app.press("id:next-plugin-server-login:api");
  await sent(app, "loginServer", 2);
  await resolve(app);
  await app.waitUntil(() => app.openedUrls().length === 1);
  expect(app.openedUrls()).toEqual(["https://login.test/authorize"]);
  await app.press("id:next-plugin-item:signed-plugin");
  await app.press("id:next-plugin-disc-diagnostics:signed-plugin");
  await app.press("id:next-plugin-server-logout:api");
  await press(app, "id:next-plugin-server-logout:api");
  await sent(app, "logoutServer", 1);
  expect(last(app, "logoutServer")).toBe(
    'logoutServer{"name":"signed-plugin","server":"api"}',
  );
});

test("servers: a finished Cursor sign-in tests the server; a refused one says so in the banner", async () => {
  const app = await plugin("cursor-plugin");
  await app.press("id:next-plugin-cursor-login-btn:drive");
  await sent(app, "cursorLoginStart", 1);
  await refuse(app);
  await banner(app);
  await app.press("id:next-plugin-cursor-login-btn:drive");
  await sent(app, "cursorLoginStart", 2);
  await resolve(app);
  await sent(app, "testServer", 1);
});

test("env: saving sends once, and only a success says saved", async () => {
  const app = await plugin("env-plugin");
  await app.type("label:Value", "secret");
  await app.press("id:next-plugin-env-save:std");
  await press(app, "id:next-plugin-env-save:std");
  await sent(app, "setEnv", 1);
  expect(last(app, "setEnv")).toBe(
    'setEnv{"name":"env-plugin","server":"std","env":[{"name":"TOKEN","value":"secret","secret":true}]}',
  );
  await refuse(app);
  await banner(app);
  expect(app.texts()).not.toContain("Environment saved");
  // What was typed is still there to be sent again.
  await app.press("id:next-plugin-env-save:std");
  await sent(app, "setEnv", 2);
  expect(last(app, "setEnv")).toContain('"value":"secret"');
  await resolve(app);
  await shown(app, "Environment saved");
});

test("headers: saving sends once, and only a success says saved", async () => {
  const app = await plugin("remote-plugin");
  await app.press("id:next-plugin-server-drawer:api");
  await app.press("id:next-plugin-header-add:api");
  await app.type("label:Value", "t1");
  await app.press("id:next-plugin-header-save:api");
  await press(app, "id:next-plugin-header-save:api");
  await sent(app, "setHeaders", 1);
  expect(last(app, "setHeaders")).toContain('"value":"Bearer t1"');
  await refuse(app);
  await banner(app);
  expect(app.texts()).not.toContain("Headers saved");
  await app.press("id:next-plugin-header-save:api");
  await sent(app, "setHeaders", 2);
  await resolve(app);
  await shown(app, "Headers saved");
});

test("headers: the token header switch needs another header's name, and sends once", async () => {
  const app = await plugin("signed-plugin");
  await app.press("id:next-plugin-disc-diagnostics:signed-plugin");
  await app.press("id:next-plugin-server-drawer:api");
  await press(app, "id:next-plugin-token-header:api");
  await app.type("id:next-plugin-token-header-name:api", "X-Token");
  await app.press("id:next-plugin-token-header:api");
  await press(app, "id:next-plugin-token-header:api");
  await sent(app, "setTokenHeader", 1);
  expect(last(app, "setTokenHeader")).toContain('"name":"X-Token"');
  await refuse(app);
  await banner(app);
  await app.press("id:next-plugin-token-header:api");
  await sent(app, "setTokenHeader", 2);
});

test("add from git: inspecting and installing send once each and keep failures in the dialog", async () => {
  const app = await start("installed");
  await app.press("id:next-plugins-add-git-btn");
  await app.type("id:next-add-plugin-repo", "https://example.com/x.git");
  await app.press("id:next-add-plugin-inspect");
  await press(app, "id:next-add-plugin-inspect");
  await sent(app, "previewGit", 1);
  await refuse(app);
  await inline(app);
  await app.press("id:next-add-plugin-inspect");
  await sent(app, "previewGit", 2);
  expect(app.texts()).not.toContain("Host said no");
  await resolve(app);
  await app.press("id:next-add-plugin-submit");
  await press(app, "id:next-add-plugin-submit");
  await sent(app, "add", 1);
  expect(last(app, "add")).toBe(
    `add{"repo":"https://example.com/x.git","sha":"${"b".repeat(40)}"}`,
  );
  await refuse(app);
  await inline(app);
  await app.press("id:next-add-plugin-submit");
  await sent(app, "add", 2);
  await resolve(app);
  await gone(app, "id:next-add-plugin-modal");
});

test("add from git: a plugin that still needs setup stays open and offers to configure", async () => {
  const app = await start("installed", ["needs-setup"]);
  await app.press("id:next-plugins-add-git-btn");
  await app.type("id:next-add-plugin-repo", "https://example.com/x.git");
  await app.press("id:next-add-plugin-inspect");
  await sent(app, "previewGit", 1);
  await resolve(app);
  await app.press("id:next-add-plugin-submit");
  await sent(app, "add", 1);
  await resolve(app);
  await app.waitFor("id:next-add-plugin-configure");
});

test("setup in the agent editor: saving sends once and keeps its failure beside the fields", async () => {
  const app = await start("setup");
  await app.type("id:next-agent-plugin-field:api", "k1");
  await app.press("id:next-agent-plugin-setup-save");
  await press(app, "id:next-agent-plugin-setup-save");
  await sent(app, "configure", 1);
  await refuse(app);
  await inline(app);
  await app.press("id:next-agent-plugin-setup-save");
  await sent(app, "configure", 2);
  expect(app.texts()).not.toContain("Host said no");
  await resolve(app);
  await shown(app, "Saved");
});

const newSkill = async () => {
  const app = await start("skills");
  await app.press("id:next-skills-new-btn");
  await app.type("id:next-skill-create-name", "todo");
  await app.type("id:next-skill-create-desc", "Keep a list");
  return app;
};

test("skills: creating sends once and keeps its failure in the dialog", async () => {
  const app = await newSkill();
  await app.press("id:next-skill-create-submit");
  await press(app, "id:next-skill-create-submit");
  await sent(app, "create", 1);
  expect(last(app, "create")).toContain('"skill":"todo"');
  await refuse(app);
  await inline(app);
  await app.press("id:next-skill-create-submit");
  await sent(app, "create", 2);
  expect(app.texts()).not.toContain("Host said no");
  await resolve(app);
  await gone(app, "id:next-skill-create-modal");
});

const openSkill = async (before: string[] = []) => {
  const app = await start("skills", before);
  await app.press("label:notes");
  await app.waitFor("id:next-skills-edit-btn");
  return app;
};

test("skills: unsafe YAML keeps the edit and original metadata without submitting", async () => {
  const app = await openSkill(["invalid-skill-yaml"]);
  await app.press("id:next-skills-edit-btn");
  await app.type("id:next-skills-edit-desc", "new");
  await app.press("id:next-skills-save-btn");
  await inline(
    app,
    "Changes not saved. Fix the YAML in SKILL.md so it contains key-value pairs, then reload the skill.",
  );
  await shown(app, "name: notes\nlicense: MIT\nallowed-tools: [read_file");
  expect(app.value("id:next-skills-edit-desc")).toContain("new");
  expect(count(app, "save")).toBe(0);
});

test("skills: saving an edit sends once and keeps its failure in the editor", async () => {
  const app = await openSkill();
  await app.press("id:next-skills-edit-btn");
  await app.press("id:next-skills-save-btn");
  await press(app, "id:next-skills-save-btn");
  await sent(app, "save", 1);
  expect(last(app, "save")).toBe(
    'save{"target":{"machineId":"m1","home":"/home/u","scope":"personal"},"input":{"skill":"/home/u/.agents/skills/notes/SKILL.md","text":"---\\nname: notes\\ndescription: Take notes\\n---\\n\\n# Notes\\n\\n","version":"v1"}}',
  );
  await refuse(app);
  await inline(app);
  await app.press("id:next-skills-save-btn");
  await sent(app, "save", 2);
  expect(app.texts()).not.toContain("Host said no");
  await resolve(app);
  await gone(app, "id:next-skills-editor");
});

test("skills: deleting sends once and keeps the question open when refused", async () => {
  const app = await openSkill();
  await app.press("id:next-skills-more-btn");
  await app.press("id:next-skills-delete-menu-item");
  await app.press("id:next-skills-delete-confirm");
  await press(app, "id:next-skills-delete-confirm");
  await sent(app, "delete", 1);
  expect(last(app, "delete")).toBe(
    'delete{"target":{"machineId":"m1","home":"/home/u","scope":"personal"},"input":{"skill":"/home/u/.agents/skills/notes/SKILL.md","version":"v1"}}',
  );
  await refuse(app);
  await inline(app);
  await app.press("id:next-skills-delete-confirm");
  await sent(app, "delete", 2);
  await resolve(app);
  await gone(app, "id:next-skills-delete-modal");
});

test("skills: copying to personal sends the file once per press, and a refusal shows nothing", async () => {
  const app = await start("skills");
  await app.press("label:plugin-skill");
  await app.press("id:next-skills-copy-personal");
  await press(app, "id:next-skills-copy-personal");
  await sent(app, "create", 1);
  expect(last(app, "create")).toContain('"skill":"plugin-skill"');
  await refuse(app);
  noBanner(app);
  expect(line(app, "toasts: ")).toBe("toasts: ");
  await app.press("id:next-skills-copy-personal");
  await sent(app, "create", 2);
});
