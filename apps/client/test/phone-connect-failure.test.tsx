import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/phone-connect-failure.tsx";

const failing = (reply: string, token = "", locale = "en-US") =>
  open(fixture, {
    width: 390,
    height: 844,
    locale,
    platform: "ios",
    storage: { reply, token },
  });

test("a failed connection keeps Retry and offers Scan again", async () => {
  const app = await failing("unreachable", "secret-token-0123456789");
  await app.waitFor("text:Can't reach this address");
  expect(app.shows("label:Retry")).toBe(true);
  expect(app.shows("label:Scan again")).toBe(true);
});

test("an address where nothing answers says so, with the error received", async () => {
  const app = await failing("unreachable", "secret-token-0123456789");
  await app.waitFor("text:Can't reach this address");
  expect(app.shows("text:Network request failed")).toBe(true);
});

test("a 401 to an attempt without a token says the token is missing", async () => {
  const app = await failing("refused");
  await app.waitFor("text:This host asks for an access token");
  expect(app.shows("text:The host refused this token")).toBe(false);
});

test("a 401 to an attempt with a token says the token was refused", async () => {
  const app = await failing("refused", "secret-token-0123456789");
  await app.waitFor("text:The host refused this token");
  expect(app.shows("text:This host asks for an access token")).toBe(false);
});

test("a refusal it can't name shows the host's reply as received", async () => {
  const app = await failing("other", "secret-token-0123456789");
  await app.waitFor("text:The host answered, but the connection didn't open");
  expect(app.shows("text:GET /ws: HTTP 426 Upgrade Required")).toBe(true);
});

test("a long reply leaves Retry and Scan again on the screen", async () => {
  const app = await failing("page", "secret-token-0123456789");
  await app.waitFor("text:The host answered, but the connection didn't open");
  for (const label of ["Retry", "Scan again"]) {
    const { y, height } = app.layout(`label:${label}`)!;
    expect(y + height).toBeLessThanOrEqual(844);
  }
});

test("a long reply leaves Retry on the desktop's screen", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "en-US",
    platform: "macos",
    storage: {
      reply: "page",
      token: "secret-token-0123456789",
      layout: "desktop",
    },
  });
  await app.waitFor("text:The host answered, but the connection didn't open");
  const { y, height } = app.layout("label:Retry")!;
  expect(y).toBeGreaterThanOrEqual(0);
  expect(y + height).toBeLessThanOrEqual(900);
});

test("the token field says where the token comes from", async () => {
  const app = await failing("refused", "", "zh-CN");
  await app.waitFor("text:这台主机需要访问令牌");
  expect(
    app.shows("text:令牌包含在电脑上的二维码里：设置 → 机器 → 连接手机。"),
  ).toBe(true);
  expect(app.shows("label:重新扫描")).toBe(true);
  expect(app.shows("label:重试")).toBe(true);
});

const desktop = (token: string, reply = "database") =>
  open(fixture, {
    width: 1440,
    height: 900,
    locale: "en-US",
    platform: "macos",
    storage: { reply, token, layout: "desktop" },
  });

test("a host on another computer that stopped at its database says so, with what to run there", async () => {
  const app = await desktop("secret-token-0123456789");
  await app.waitFor("text:The host stopped at its database");
  expect(app.texts()).toContain(
    "Its database is damaged. Restore one of its backups.",
  );
  expect(app.texts()).toContain("database disk image is malformed");
  expect(app.texts()).toContain("http://studio.example.ts.net:8787");
  expect(app.texts()).toContain(
    "/home/jo/.local/share/eta/host/eta-host restore",
  );
  // Nothing here can restore a database on another computer.
  expect(app.shows("label:Restore a backup…")).toBe(false);
});

test("without its token the kind is still said, and the command is the plain one", async () => {
  const app = await desktop("");
  await app.waitFor("text:The host stopped at its database");
  expect(app.texts()).toContain("eta-host restore");
  expect(app.texts()).not.toContain("database disk image is malformed");
});

test("a phone says the host stopped at its database, not that nothing answered", async () => {
  const app = await failing("database", "secret-token-0123456789");
  await app.waitFor("text:The host stopped at its database");
  expect(app.shows("text:Can't reach this address")).toBe(false);
  expect(app.shows("label:Retry")).toBe(true);
});

test("what the address says to run is shown only when it is a path: the plain command otherwise", async () => {
  const app = await desktop("secret-token-0123456789", "database-odd");
  await app.waitFor("text:The host stopped at its database");
  expect(app.texts()).toContain("eta-host restore");
  expect(app.texts().join("\n")).not.toContain("curl");
});

test("on the desktop, a 401 without a token says the token is missing and where to find it", async () => {
  const app = await desktop("", "refused");
  await app.waitFor("text:This host asks for an access token");
  expect(app.shows("text:The host refused this token")).toBe(false);
  expect(
    app.shows(
      "text:On a device already connected to this host: Settings → Machines → Connect phone → Copy connect link, and paste it as the address. On the host's computer: the file ~/.eta/access-token (/data/.eta/access-token in Docker).",
    ),
  ).toBe(true);
});

test("on the desktop, a 401 with a token says the token was refused", async () => {
  const app = await desktop("secret-token-0123456789", "refused");
  await app.waitFor("text:The host refused this token");
  expect(app.shows("text:This host asks for an access token")).toBe(false);
});
