/**
 * Who may reach the host: the Origin check on the socket, and the token gate.
 *
 * The Origin header is set by hand here. A browser would set it itself and a page cannot forge
 * it, which is the whole point of checking it; a script that sets its own is not who the check
 * is for, and passes anyway when it sends none.
 */
import { existsSync } from "node:fs";
import { chmod, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AUTH_SESSION_PATH } from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import { createAccess, isLoopback } from "../src/access";
import { connect } from "./support/client";
import { fakeWeb, tempDir, testHost } from "./support/host";

const TOKEN = "correct-horse-battery-staple";

async function tokenFile(contents = TOKEN): Promise<string> {
  const path = join(await tempDir("eta-token-"), "token");
  await writeFile(path, `${contents}\n`, { mode: 0o600 });
  return path;
}

/** Opens a socket and reports how the handshake went. */
async function handshake(
  url: string,
  headers: Record<string, string> = {},
): Promise<"open" | "refused"> {
  try {
    const client = await connect(url, headers);
    client.close();
    return "open";
  } catch {
    return "refused";
  }
}

describe("the Origin check", () => {
  it("lets a non-browser client in: no Origin header", async () => {
    const host = await testHost();
    expect(await handshake(`ws://127.0.0.1:${host.port}/ws`)).toBe("open");
  });

  it("lets the page in that this host serves: its Origin is the origin it asked", async () => {
    const host = await testHost({ webDir: await fakeWeb() });
    expect(
      await handshake(`ws://127.0.0.1:${host.port}/ws`, {
        origin: `http://127.0.0.1:${host.port}`,
      }),
    ).toBe("open");
    expect(
      await handshake(`ws://localhost:${host.port}/ws`, {
        origin: `http://localhost:${host.port}`,
      }),
    ).toBe("open");
  });

  it("refuses a page from another origin with 403", async () => {
    const host = await testHost();
    const url = `ws://127.0.0.1:${host.port}/ws`;
    for (const origin of [
      "https://evil.example",
      `http://127.0.0.1:${host.port + 1}`,
      `https://127.0.0.1:${host.port}`,
      "null",
    ]) {
      expect(await handshake(url, { origin })).toBe("refused");
    }
    // The refusal is a plain 403 before any socket exists.
    const response = await fetch(`http://127.0.0.1:${host.port}/ws`, {
      headers: { origin: "https://evil.example", upgrade: "websocket" },
    });
    expect(response.status).toBe(403);
    expect(host.server.server.clients).toBe(0);
  });

  it("lets in an origin it was told about, and only that one", async () => {
    const host = await testHost({ allowOrigins: ["http://127.0.0.1:3000"] });
    const url = `ws://127.0.0.1:${host.port}/ws`;
    expect(await handshake(url, { origin: "http://127.0.0.1:3000" })).toBe(
      "open",
    );
    expect(await handshake(url, { origin: "http://127.0.0.1:3001" })).toBe(
      "refused",
    );
  });

  it("does not take a rebound name for its own origin on a loopback host", async () => {
    const host = await testHost();
    // An attacker's domain resolved to 127.0.0.1 sends its own name as Host and as Origin.
    const response = await fetch(`http://127.0.0.1:${host.port}/ws`, {
      headers: {
        host: `evil.example:${host.port}`,
        origin: `http://evil.example:${host.port}`,
        upgrade: "websocket",
      },
    });
    expect(response.status).toBe(403);
  });

  it("refuses an Origin whose Host header is garbage rather than failing", async () => {
    const access = createAccess({ hostname: "127.0.0.1", dataDir: "/unused" });
    const response = access.authorize(
      new Request("http://127.0.0.1/ws", {
        headers: { host: "not a host", origin: "http://not a host" },
      }),
    );
    expect(response?.status).toBe(403);
  });

  it("only checks the socket: a page is not refused for its Origin", async () => {
    const host = await testHost();
    const response = await fetch(`http://127.0.0.1:${host.port}/up`, {
      headers: { origin: "https://evil.example" },
    });
    expect(response.status).toBe(200);
  });
});

describe("the token gate", () => {
  it("is off on a loopback host without a token file", async () => {
    const host = await testHost({ webDir: await fakeWeb() });
    expect(host.tokenFile).toBeUndefined();
    expect((await fetch(`http://127.0.0.1:${host.port}/`)).status).toBe(200);
  });

  it("asks for the token on every route but /up, the socket included", async () => {
    const host = await testHost({
      webDir: await fakeWeb(),
      tokenFile: await tokenFile(),
    });
    const origin = `http://127.0.0.1:${host.port}`;
    expect(await (await fetch(`${origin}/up`)).text()).toBe("ok");
    for (const path of ["/", "/version", "/assets/app-abc123.js", "/nope"]) {
      const response = await fetch(`${origin}${path}`);
      expect(response.status).toBe(401);
      expect(response.headers.get("set-cookie")).toBeNull();
    }
    expect(await handshake(`ws://127.0.0.1:${host.port}/ws`)).toBe("refused");
    expect(host.server.server.clients).toBe(0);
  });

  it("accepts the token as X-Eta-Token, for the phone's socket", async () => {
    const host = await testHost({
      webDir: await fakeWeb(),
      tokenFile: await tokenFile(),
    });
    const socket = `ws://127.0.0.1:${host.port}/ws`;
    expect(await handshake(socket, { "x-eta-token": TOKEN })).toBe("open");
    expect(await handshake(socket, { "x-eta-token": `${TOKEN}x` })).toBe(
      "refused",
    );
  });

  it("accepts the token as a bearer, for pages and for the socket", async () => {
    const host = await testHost({
      webDir: await fakeWeb(),
      tokenFile: await tokenFile(),
    });
    const bearer = { authorization: `Bearer ${TOKEN}` };
    const page = await fetch(`http://127.0.0.1:${host.port}/version`, {
      headers: bearer,
    });
    expect(await page.text()).toBe("b1");
    expect(await handshake(`ws://127.0.0.1:${host.port}/ws`, bearer)).toBe(
      "open",
    );
    // A wrong token is not a near miss.
    for (const wrong of [`Bearer ${TOKEN}x`, "Bearer ", TOKEN.slice(1)]) {
      const response = await fetch(`http://127.0.0.1:${host.port}/version`, {
        headers: { authorization: wrong },
      });
      expect(response.status).toBe(401);
    }
  });

  it("trades /?token=… for a cookie and redirects to a URL without it", async () => {
    const host = await testHost({
      webDir: await fakeWeb(),
      tokenFile: await tokenFile(),
    });
    const origin = `http://127.0.0.1:${host.port}`;
    const exchange = await fetch(`${origin}/workspace?token=${TOKEN}&tab=1`, {
      redirect: "manual",
    });
    expect(exchange.status).toBe(303);
    expect(exchange.headers.get("location")).toBe("/workspace?tab=1");
    const setCookie = exchange.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/SameSite=Lax/);
    expect(setCookie).toMatch(/Path=\//);
    expect(setCookie).not.toMatch(/Secure/);
    // The cookie is not the token.
    const cookie = (setCookie.split(";")[0] ?? "").trim();
    expect(cookie).not.toContain(TOKEN);

    // With it, pages and the socket open.
    const page = await fetch(`${origin}/workspace`, {
      headers: { cookie },
    });
    expect(page.status).toBe(200);
    expect(
      await handshake(`ws://127.0.0.1:${host.port}/ws`, {
        cookie,
        origin,
      }),
    ).toBe("open");

    // A wrong token in the URL grants nothing.
    const wrong = await fetch(`${origin}/?token=nope`, { redirect: "manual" });
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get("set-cookie")).toBeNull();
    // And a cookie that is not the one is no better than none.
    const forged = await fetch(`${origin}/`, {
      headers: { cookie: "eta_session=forged" },
    });
    expect(forged.status).toBe(401);
  });

  it("never redirects off the host", async () => {
    const host = await testHost({ tokenFile: await tokenFile() });
    const response = await fetch(
      `http://127.0.0.1:${host.port}//evil.example/x?token=${TOKEN}`,
      { redirect: "manual" },
    );
    expect(response.headers.get("location")).toBe("/evil.example/x");
  });

  it("marks the cookie Secure behind a proxy that terminates TLS", async () => {
    const host = await testHost({ tokenFile: await tokenFile() });
    const response = await fetch(
      `http://127.0.0.1:${host.port}/?token=${TOKEN}`,
      { redirect: "manual", headers: { "x-forwarded-proto": "https" } },
    );
    expect(response.headers.get("set-cookie")).toMatch(/; Secure/);
  });

  it("gives https a cookie of its own, so http on the same name still works", async () => {
    const host = await testHost({ tokenFile: await tokenFile() });
    const base = `http://127.0.0.1:${host.port}`;
    const exchange = (headers: Record<string, string>) =>
      fetch(`${base}/?token=${TOKEN}`, { redirect: "manual", headers }).then(
        (response) => response.headers.get("set-cookie") ?? "",
      );
    const secure = await exchange({ "x-forwarded-proto": "https" });
    const plain = await exchange({});
    expect(secure).toMatch(/^__Secure-eta_session=/);
    expect(plain).toMatch(/^eta_session=/);
    for (const cookie of [secure, plain]) {
      const response = await fetch(`${base}/up-to-date`, {
        headers: { cookie: cookie.split(";")[0] ?? "" },
      });
      expect(response.status).not.toBe(401);
    }
  });

  it("still takes the plain name over https, from before it had its own", async () => {
    const host = await testHost({ tokenFile: await tokenFile() });
    const base = `http://127.0.0.1:${host.port}`;
    const plain = await fetch(`${base}/?token=${TOKEN}`, {
      redirect: "manual",
    });
    const cookie = (plain.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const response = await fetch(`${base}/up-to-date`, {
      headers: { cookie, "x-forwarded-proto": "https" },
    });
    expect(response.status).not.toBe(401);
  });

  it("does not take the token from the socket's URL", async () => {
    const host = await testHost({ tokenFile: await tokenFile() });
    expect(
      await handshake(`ws://127.0.0.1:${host.port}/ws?token=${TOKEN}`),
    ).toBe("refused");
  });

  it("still checks the Origin of a socket that has the token", async () => {
    const host = await testHost({ tokenFile: await tokenFile() });
    expect(
      await handshake(`ws://127.0.0.1:${host.port}/ws`, {
        authorization: `Bearer ${TOKEN}`,
        origin: "https://evil.example",
      }),
    ).toBe("refused");
  });

  it("exempts read-only GET/HEAD /.well-known/eta/host from the token gate, but not POST", async () => {
    const host = await testHost({ tokenFile: await tokenFile() });
    const base = `http://127.0.0.1:${host.port}/.well-known/eta/host`;
    const get = await fetch(base);
    expect(get.status).toBe(200);
    expect(await get.json()).toEqual({
      hostId: host.product.hub ? expect.any(String) : expect.any(String),
    });
    const head = await fetch(base, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    const post = await fetch(base, { method: "POST" });
    expect(post.status).toBe(401);
  });

  it("supports forceGate, dynamic gate toggling, and extra allowed origins on loopback", async () => {
    const dataDir = await tempDir();
    const events: Array<string | undefined> = [];
    const access = createAccess({
      hostname: "127.0.0.1",
      dataDir,
      onGateChange: ({ tokenFile }) => events.push(tokenFile),
    });
    expect(access.gated).toBe(false);
    expect(access.token).toBeUndefined();
    expect(
      access.authorize(new Request("http://127.0.0.1:8787/")),
    ).toBeUndefined();

    // Enabling dynamic gate turns on the Token Gate immediately and creates ~/.eta/access-token.
    const token = access.setDynamicGate(true);
    expect(token).toBeDefined();
    expect(access.gated).toBe(true);
    expect(access.tokenFile).toBe(join(dataDir, "access-token"));
    expect(events).toEqual([join(dataDir, "access-token")]);
    expect(
      access.authorize(new Request("http://127.0.0.1:8787/"))?.status,
    ).toBe(401);
    expect(
      access.authorize(
        new Request("http://127.0.0.1:8787/", {
          headers: { authorization: `Bearer ${token}` },
        }),
      ),
    ).toBeUndefined();

    // Extra allowed origin permits Tailscale HTTPS Origin on /ws even when Host is 127.0.0.1.
    access.setExtraAllowedOrigins(["https://box.tail1234.ts.net"]);
    expect(
      access.authorize(
        new Request("http://127.0.0.1:8787/ws", {
          headers: {
            host: "127.0.0.1:8787",
            origin: "https://box.tail1234.ts.net",
            authorization: `Bearer ${token}`,
          },
        }),
      ),
    ).toBeUndefined();
    expect(
      access.authorize(
        new Request("http://127.0.0.1:8787/ws", {
          headers: {
            host: "127.0.0.1:8787",
            origin: "https://other.tail1234.ts.net",
            authorization: `Bearer ${token}`,
          },
        }),
      )?.status,
    ).toBe(403);

    // Disabling dynamic gate restores ungated loopback access while preserving access-token on disk.
    access.setExtraAllowedOrigins([]);
    expect(access.setDynamicGate(false)).toBeUndefined();
    expect(access.gated).toBe(false);
    expect(access.token).toBeUndefined();
    expect(events).toEqual([join(dataDir, "access-token"), undefined]);
    expect(existsSync(join(dataDir, "access-token"))).toBe(true);
    expect((await readFile(join(dataDir, "access-token"), "utf8")).trim()).toBe(
      token,
    );
    // Re-enabling dynamic gate reuses the preserved token from disk.
    expect(access.setDynamicGate(true)).toBe(token);
    expect(access.setDynamicGate(false)).toBeUndefined();

    // A host with an explicit tokenFile stays gated even when dynamic gate is turned off.
    const gated = createAccess({
      hostname: "127.0.0.1",
      dataDir,
      tokenFile: await tokenFile(),
      forceGate: true,
    });
    expect(gated.gated).toBe(true);
    expect(gated.setDynamicGate(false)).toBe(TOKEN);
    expect(gated.gated).toBe(true);
  });

  it("keeps requireToken gated across setDynamicGate(true/false) on loopback", async () => {
    const dataDir = await tempDir();
    const events: Array<string | undefined> = [];
    const access = createAccess({
      hostname: "127.0.0.1",
      dataDir,
      requireToken: true,
      onGateChange: ({ tokenFile }) => events.push(tokenFile),
    });
    expect(access.gated).toBe(true);
    expect(access.tokenFile).toBe(join(dataDir, "access-token"));
    const token = access.token;
    expect(token).toBeDefined();
    expect(
      access.authorize(new Request("http://127.0.0.1:8787/"))?.status,
    ).toBe(401);

    // Toggling dynamic gate (e.g. Tailscale Serve on then off) must never drop requireToken.
    expect(access.setDynamicGate(true)).toBe(token);
    expect(access.setDynamicGate(false)).toBe(token);
    expect(access.gated).toBe(true);
    expect(access.token).toBe(token);
    expect(access.tokenFile).toBe(join(dataDir, "access-token"));
    expect(events).toEqual([]);
    expect(
      access.authorize(new Request("http://127.0.0.1:8787/"))?.status,
    ).toBe(401);
    expect(
      access.authorize(
        new Request("http://127.0.0.1:8787/", {
          headers: { authorization: `Bearer ${token}` },
        }),
      ),
    ).toBeUndefined();
  });

  it("keeps ref-counted allowOrigin grants independent from setExtraAllowedOrigins", async () => {
    const dataDir = await tempDir();
    const access = createAccess({
      hostname: "127.0.0.1",
      dataDir,
      requireToken: true,
    });
    const token = access.token!;
    const wsStatus = (origin: string) =>
      access.authorize(
        new Request("http://127.0.0.1:8787/ws", {
          headers: {
            host: "127.0.0.1:8787",
            origin,
            authorization: `Bearer ${token}`,
          },
        }),
      )?.status;

    const revoke1 = access.allowOrigin(
      "https://quick-1.trycloudflare.com/ignored",
    );
    const revoke2 = access.allowOrigin("https://quick-1.trycloudflare.com");
    access.setExtraAllowedOrigins(["https://box.tail1234.ts.net"]);

    expect(wsStatus("https://quick-1.trycloudflare.com")).toBeUndefined();
    expect(wsStatus("https://box.tail1234.ts.net")).toBeUndefined();

    // Clearing extraAllowed never revokes an allowOrigin grant.
    access.setExtraAllowedOrigins([]);
    expect(wsStatus("https://box.tail1234.ts.net")).toBe(403);
    expect(wsStatus("https://quick-1.trycloudflare.com")).toBeUndefined();

    // Revoking allowOrigin never clears setExtraAllowedOrigins, and ref-counts idempotently.
    access.setExtraAllowedOrigins(["https://box.tail1234.ts.net"]);
    revoke1();
    revoke1();
    expect(wsStatus("https://quick-1.trycloudflare.com")).toBeUndefined();
    revoke2();
    expect(wsStatus("https://quick-1.trycloudflare.com")).toBe(403);
    expect(wsStatus("https://box.tail1234.ts.net")).toBeUndefined();
  });

  it("exchanges a Bearer or X-Eta-Token for a session cookie via POST /auth/session", async () => {
    const host = await testHost({
      webDir: await fakeWeb(),
      tokenFile: await tokenFile(),
    });
    const origin = `http://127.0.0.1:${host.port}`;

    // HTTP exchange with Bearer token returns 204 + eta_session cookie + no-store.
    const httpRes = await fetch(`${origin}${AUTH_SESSION_PATH}`, {
      method: "POST",
      headers: {
        origin,
        authorization: `Bearer ${TOKEN}`,
      },
    });
    expect(httpRes.status).toBe(204);
    expect(httpRes.headers.get("cache-control")).toBe("no-store");
    const httpSetCookie = httpRes.headers.get("set-cookie") ?? "";
    expect(httpSetCookie).toMatch(/^eta_session=/);
    expect(httpSetCookie).toMatch(/HttpOnly/);
    expect(httpSetCookie).toMatch(/SameSite=Lax/);
    expect(httpSetCookie).toMatch(/Path=\//);
    expect(httpSetCookie).not.toMatch(/Secure/);
    const httpCookie = (httpSetCookie.split(";")[0] ?? "").trim();
    expect(httpCookie).not.toContain(TOKEN);

    // Issued cookie unlocks subsequent HTTP and WebSocket requests.
    const page = await fetch(`${origin}/version`, {
      headers: { cookie: httpCookie },
    });
    expect(page.status).toBe(200);
    expect(
      await handshake(`ws://127.0.0.1:${host.port}/ws`, {
        cookie: httpCookie,
        origin,
      }),
    ).toBe("open");

    // HTTPS exchange (behind TLS-terminating proxy) issues __Secure-eta_session; Secure.
    const httpsRes = await fetch(`${origin}${AUTH_SESSION_PATH}`, {
      method: "POST",
      headers: {
        origin: `https://127.0.0.1:${host.port}`,
        "x-forwarded-proto": "https",
        "x-eta-token": TOKEN,
      },
    });
    expect(httpsRes.status).toBe(204);
    expect(httpsRes.headers.get("cache-control")).toBe("no-store");
    const httpsSetCookie = httpsRes.headers.get("set-cookie") ?? "";
    expect(httpsSetCookie).toMatch(/^__Secure-eta_session=/);
    expect(httpsSetCookie).toMatch(/; Secure/);

    // Bad or missing token returns 401 with no cookie.
    for (const headers of [
      {} as Record<string, string>,
      { authorization: `Bearer ${TOKEN}x` },
      { authorization: "Bearer " },
      { authorization: TOKEN },
      { "x-eta-token": "wrong" },
    ]) {
      const bad = await fetch(`${origin}${AUTH_SESSION_PATH}`, {
        method: "POST",
        headers,
      });
      expect(bad.status).toBe(401);
      expect(bad.headers.get("set-cookie")).toBeNull();
    }

    // Disallowed Origin returns 403 even with a valid Bearer token.
    const badOrigin = await fetch(`${origin}${AUTH_SESSION_PATH}`, {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        authorization: `Bearer ${TOKEN}`,
      },
    });
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.headers.get("set-cookie")).toBeNull();

    // Non-POST requests fall through to normal authorize() checks (401 when unauthenticated).
    const getRes = await fetch(`${origin}${AUTH_SESSION_PATH}`);
    expect(getRes.status).toBe(401);
    expect(getRes.headers.get("set-cookie")).toBeNull();
  });

  it("returns 204 no-store from POST /auth/session when ungated, still enforcing Origin", async () => {
    const host = await testHost({ webDir: await fakeWeb() });
    const origin = `http://127.0.0.1:${host.port}`;

    const ok = await fetch(`${origin}${AUTH_SESSION_PATH}`, {
      method: "POST",
      headers: { origin },
    });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(ok.headers.get("set-cookie")).toBeNull();

    const badOrigin = await fetch(`${origin}${AUTH_SESSION_PATH}`, {
      method: "POST",
      headers: { origin: "https://evil.example" },
    });
    expect(badOrigin.status).toBe(403);
  });
});

describe("the HTML token gate page", () => {
  const EXPECTED_CSP =
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'";

  it("serves a self-contained bilingual Pure Graphite HTML gate for browser GETs without leaking host paths", async () => {
    const dataDir = await tempDir("eta-secret-data-dir-");
    const secretTokenFile = join(dataDir, "secret-token-file");
    await writeFile(secretTokenFile, `${TOKEN}\n`, { mode: 0o600 });
    const access = createAccess({
      hostname: "0.0.0.0",
      dataDir,
      tokenFile: secretTokenFile,
    });

    const enRes = access.authorize(
      new Request("http://eta.example/", {
        headers: {
          accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "accept-language": "en-US,en;q=0.9",
        },
      }),
    );
    expect(enRes?.status).toBe(401);
    expect(enRes?.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(enRes?.headers.get("cache-control")).toBe("no-store");
    expect(enRes?.headers.get("content-security-policy")).toBe(EXPECTED_CSP);

    const enHtml = await enRes!.text();
    expect(new TextEncoder().encode(enHtml).byteLength).toBeLessThan(10_240);
    expect(enHtml).toContain('<html lang="en-US">');
    expect(enHtml).toContain("Normal security protection");
    expect(enHtml).toContain("~/.eta/access-token");
    expect(enHtml).toContain("%USERPROFILE%\\.eta\\access-token");
    expect(enHtml).toContain(JSON.stringify(AUTH_SESSION_PATH));
    expect(enHtml).not.toContain(dataDir);
    expect(enHtml).not.toContain(secretTokenFile);
    expect(enHtml).not.toContain(TOKEN);

    const zhRes = access.authorize(
      new Request("http://eta.example/workspace", {
        headers: {
          accept: "text/html",
          "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
        },
      }),
    );
    expect(zhRes?.status).toBe(401);
    expect(zhRes?.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const zhHtml = await zhRes!.text();
    expect(zhHtml).toContain('<html lang="zh-CN">');
    expect(zhHtml).toContain("这是正常的安全保护");
    expect(zhHtml).not.toContain(dataDir);
    expect(zhHtml).not.toContain(secretTokenFile);
    expect(zhHtml).not.toContain(TOKEN);
  });

  it("keeps returning 401 text/plain for non-HTML, non-GET, and excluded API/asset paths", async () => {
    const access = createAccess({
      hostname: "0.0.0.0",
      dataDir: await tempDir(),
      tokenFile: await tokenFile(),
    });

    const cases: Array<Request> = [
      new Request("http://eta.example/", {
        headers: { accept: "application/json" },
      }),
      new Request("http://eta.example/", {
        method: "POST",
        headers: { accept: "text/html" },
      }),
      new Request("http://eta.example/ws", {
        headers: { accept: "text/html" },
      }),
      new Request("http://eta.example/trpc/health", {
        headers: { accept: "text/html" },
      }),
      new Request("http://eta.example/_eta/status", {
        headers: { accept: "text/html" },
      }),
      new Request("http://eta.example/attachments/file.png", {
        headers: { accept: "text/html" },
      }),
      new Request("http://eta.example/artifacts/report.html", {
        headers: { accept: "text/html" },
      }),
    ];

    for (const req of cases) {
      const res = access.authorize(req);
      expect(res?.status).toBe(401);
      expect(res?.headers.get("content-type")).toBe(
        "text/plain; charset=utf-8",
      );
      expect(res?.headers.get("content-security-policy")).toBeNull();
    }
  });

  it("renders the HTML gate with an inline invalid-token error for bad /?token= browser visits", async () => {
    const host = await testHost({
      webDir: await fakeWeb(),
      tokenFile: await tokenFile(),
    });
    const origin = `http://127.0.0.1:${host.port}`;

    const badBrowser = await fetch(`${origin}/?token=wrong-token`, {
      headers: {
        accept: "text/html",
        "accept-language": "zh-CN",
      },
      redirect: "manual",
    });
    expect(badBrowser.status).toBe(401);
    expect(badBrowser.headers.get("content-type")).toBe(
      "text/html; charset=utf-8",
    );
    expect(badBrowser.headers.get("set-cookie")).toBeNull();
    const html = await badBrowser.text();
    expect(html).toContain('class="err on"');
    expect(html).toContain("访问令牌无效");

    // Non-browser /?token=wrong still gets plain text 401.
    const badApi = await fetch(`${origin}/?token=wrong-token`, {
      headers: { accept: "*/*" },
      redirect: "manual",
    });
    expect(badApi.status).toBe(401);
    expect(badApi.headers.get("content-type")).toBe(
      "text/plain; charset=utf-8",
    );
    expect(await badApi.text()).toBe("unauthorized");
  });

  it("completes the browser HTML gate -> POST /auth/session -> clean reload flow end-to-end", async () => {
    const host = await testHost({
      webDir: await fakeWeb(),
      tokenFile: await tokenFile(),
    });
    const origin = `http://127.0.0.1:${host.port}`;

    // 1. Unauthenticated browser visit receives the HTML gate page.
    const gateRes = await fetch(`${origin}/workspace`, {
      headers: { accept: "text/html" },
    });
    expect(gateRes.status).toBe(401);
    expect(gateRes.headers.get("content-type")).toBe(
      "text/html; charset=utf-8",
    );
    const gateHtml = await gateRes.text();
    expect(gateHtml).toContain(JSON.stringify(AUTH_SESSION_PATH));

    // 2. Submitting the token via POST /auth/session returns 204 + session cookie.
    const authRes = await fetch(`${origin}${AUTH_SESSION_PATH}`, {
      method: "POST",
      headers: {
        origin,
        "x-eta-token": TOKEN,
      },
    });
    expect(authRes.status).toBe(204);
    const cookie = (authRes.headers.get("set-cookie") ?? "")
      .split(";")[0]
      ?.trim();
    expect(cookie).toBeTruthy();

    // 3. Reloading the page with the cookie opens the app.
    const reloadRes = await fetch(`${origin}/workspace`, {
      headers: {
        accept: "text/html",
        cookie: cookie!,
      },
    });
    expect(reloadRes.status).toBe(200);
  });
});

describe("the token file", () => {
  it("is created with mode 0600 when missing, and kept between starts", async () => {
    const dir = await tempDir("eta-token-");
    const path = join(dir, "state", "token");
    const first = await testHost({ tokenFile: path });
    expect(first.tokenFile).toBe(path);
    if (process.platform !== "win32")
      expect((await stat(path)).mode & 0o777).toBe(0o600);
    const token = (await readFile(path, "utf8")).trim();
    expect(token.length).toBeGreaterThanOrEqual(16);
    await first.close();

    const second = await testHost({ tokenFile: path });
    expect((await readFile(path, "utf8")).trim()).toBe(token);
    const response = await fetch(`http://127.0.0.1:${second.port}/`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(404);
  });

  it("is tightened to 0600 when it was looser", async () => {
    const path = await tokenFile();
    await chmod(path, 0o644);
    await testHost({ tokenFile: path });
    if (process.platform !== "win32")
      expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  it("refuses a token too short to be a secret, and stops the host from starting", async () => {
    const path = await tokenFile("short");
    await expect(testHost({ tokenFile: path })).rejects.toThrow(/shorter/);
  });
});

describe("a host beyond loopback", () => {
  it("turns the gate on by itself, with a token file in the data directory", async () => {
    const dataDir = await tempDir();
    const access = createAccess({ hostname: "0.0.0.0", dataDir });
    expect(access.tokenFile).toBe(join(dataDir, "access-token"));
    const token = (
      await readFile(join(dataDir, "access-token"), "utf8")
    ).trim();

    const page = (headers: Record<string, string> = {}) =>
      access.authorize(new Request("http://eta.example/", { headers }));
    expect(page()?.status).toBe(401);
    expect(page({ authorization: `Bearer ${token}` })).toBeUndefined();
    // /up is how a supervisor asks, and it has no token to send.
    expect(
      access.authorize(new Request("http://eta.example/up")),
    ).toBeUndefined();
    // The gateway has no route of its own: /llm is behind the gate like any other path.
    expect(
      access.authorize(new Request("http://eta.example/llm/v1/models"))?.status,
    ).toBe(401);
    // The GitHub App's old callbacks are gone, and behind the gate like any other path.
    for (const path of [
      "/github/manifest/callback?code=c&state=s",
      "/github/authorization/callback?code=c&state=s",
    ])
      expect(
        access.authorize(new Request(`http://eta.example${path}`))?.status,
      ).toBe(401);
  });

  it("trusts the origin it was asked for, because a rebound name has no cookie", async () => {
    const access = createAccess({
      hostname: "0.0.0.0",
      dataDir: await tempDir(),
    });
    const token = (await readFile(access.tokenFile as string, "utf8")).trim();
    const socket = (origin: string) =>
      access.authorize(
        new Request("http://eta.example/ws", {
          headers: { authorization: `Bearer ${token}`, origin },
        }),
      );
    expect(socket("http://eta.example")).toBeUndefined();
    expect(socket("http://other.example")?.status).toBe(403);
  });
});

describe("isLoopback", () => {
  it("knows the names only this machine can reach", () => {
    for (const name of [
      "127.0.0.1",
      "127.1.2.3",
      "localhost",
      "LOCALHOST",
      "::1",
      "[::1]",
    ]) {
      expect(isLoopback(name)).toBe(true);
    }
    for (const name of [
      "0.0.0.0",
      "::",
      "192.168.1.5",
      "eta.example.com",
      "127.0.0.1.evil.example",
    ]) {
      expect(isLoopback(name)).toBe(false);
    }
  });
});
