import type { TailscaleServeStatusView } from "@eta/client-contracts";
import { AUTH_SESSION_PATH } from "@eta/client-contracts";
import { expect, open, test } from "nsh/test";
import {
  alternateTailscalePort,
  syncLocalSessionAuth,
  tailscaleDiagnosticText,
} from "../src/pages/settings/machines/remote-access";

test("loopback-only host hides broken QR code and enables Tailscale HTTPS in one click", async () => {
  const app = await open("./fixtures/phone-pairing.tsx", {
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/loopback",
  });

  await app.press("label:Connect phone");
  await app.waitFor("label:Enable Tailscale HTTPS");

  // Never render a broken 127.0.0.1 QR code in the loopback-only setup state.
  expect(app.count("label:Eta pairing code")).toBe(0);
  expect(app.texts()).toContain(
    "This host listens only on 127.0.0.1:8787, so your phone can't reach it.",
  );
  // No address form while nothing forwards to this host: it could only make a code that fails.
  expect(app.count("label:Phone host address")).toBe(0);

  await app.press("label:Enable Tailscale HTTPS");
  await app.waitFor("label:Eta pairing code");

  expect(app.texts()).toContain("https://mac.tail.ts.net");
  expect(app.texts()[0]).toContain(
    'machines.setTailscaleServe {"enabled":true}',
  );
  expect(app.texts()[0]).toContain(
    'machines.phoneLink {"url":"https://mac.tail.ts.net"}',
  );
});

test("port 443 occupied offers one-click retry on port 8443", async () => {
  const app = await open("./fixtures/phone-pairing.tsx", {
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/port-busy",
  });

  await app.press("label:Connect phone");
  await app.waitFor("label:Enable Tailscale HTTPS");
  await app.press("label:Enable Tailscale HTTPS");

  await app.waitFor("label:Scan with your phone >> label:Retry on port 8443");
  expect(app.count("label:Eta pairing code")).toBe(0);
  expect(app.texts()).toContain(
    "Port 443 is already used by another Tailscale service.",
  );

  await app.press("label:Scan with your phone >> label:Retry on port 8443");
  await app.waitFor("label:Eta pairing code");

  expect(app.texts()).toContain("https://mac.tail.ts.net:8443");
  expect(app.texts()[0]).toContain(
    'machines.setTailscaleServe {"enabled":true,"port":8443}',
  );
});

test("multi-route host auto-selects best route, switches routes, and supports custom URL", async () => {
  const app = await open("./fixtures/phone-pairing.tsx", {
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/multi-route",
  });

  await app.press("label:Connect phone");
  await app.waitFor("label:Eta pairing code");

  expect(app.texts()).toContain("https://mac.tail.ts.net");
  expect(app.count("label:Tailscale HTTPS")).toBeGreaterThan(0);
  expect(app.count("label:LAN")).toBe(1);
  expect(app.count("label:Custom URL")).toBe(1);

  // Switch to LAN route
  await app.press("label:LAN");
  await app.waitFor("text:http://192.168.1.10:8787");
  expect(app.texts()[0]).toContain(
    'machines.phoneLink {"url":"http://192.168.1.10:8787"}',
  );

  // Switch to Custom URL: reject loopback, then accept reachable URL
  await app.press("label:Custom URL");
  await app.type("label:Phone host address", "http://127.0.0.1:8787");
  await app.press("label:Generate code");
  await app.waitFor("text:A phone can't reach a local loopback address.");

  await app.clear("label:Phone host address");
  await app.type("label:Phone host address", "https://eta.example.com");
  await app.press("label:Generate code");
  await app.waitFor("text:https://eta.example.com");
  expect(app.texts()[0]).toContain(
    'machines.phoneLink {"url":"https://eta.example.com"}',
  );
});

test("Settings › Machines exposes Tailscale HTTPS status and toggle", async () => {
  const app = await open("./fixtures/phone-pairing.tsx", {
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/loopback",
  });

  await app.waitFor("label:Tailscale HTTPS");
  await app.press("label:Tailscale HTTPS");
  await app.waitFor("text:https://mac.tail.ts.net");
  expect(app.texts()[0]).toContain(
    'machines.setTailscaleServe {"enabled":true}',
  );
  const enabledText = app.texts().join("\n");
  expect(enabledText).toContain("Token protection is active");
  expect(enabledText).toContain("~/.eta/access-token");
  expect(enabledText).toContain(
    "pauses remote access without rotating the token",
  );

  await app.press("label:Tailscale HTTPS");
  await app.waitFor(
    'text:machines.addresses {}\nmachines.setTailscaleServe {"enabled":true}\nmachines.setTailscaleServe {"enabled":false}',
  );
  expect(app.texts().join("\n")).not.toContain("Token protection is active");
});

test("Chinese locale renders concise zh copy in setup and port-occupied retry", async () => {
  const app = await open("./fixtures/phone-pairing.tsx", {
    width: 390,
    height: 844,
    locale: "zh-CN",
    urlScheme: "eta://fixture/port-busy",
  });

  await app.press("label:连接手机");
  await app.waitFor("label:开启 Tailscale HTTPS");
  expect(app.count("label:Eta 配对码")).toBe(0);
  expect(app.texts()).toContain(
    "主机只监听本机地址 127.0.0.1:8787，手机连不上。",
  );

  await app.press("label:开启 Tailscale HTTPS");
  await app.waitFor("label:改用端口 8443 重试");
  expect(app.texts()).toContain("端口 443 已被其他 Tailscale 服务占用。");
});

test("probe-failed after rollback keeps toggle OFF, passes 90s RPC timeout, and never claims started in EN", async () => {
  const app = await open("./fixtures/phone-pairing.tsx", {
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/probe-failed",
  });

  await app.waitFor("label:Tailscale HTTPS");
  await app.press("label:Tailscale HTTPS");
  await app.waitFor("id:tailscale-https-error");

  expect(app.texts()).toContain("timeoutMs=90000");
  expect(app.count("label:Turn off")).toBe(0);
  const joined = app.texts().join("\n");
  expect(joined).toContain(
    "Tailscale HTTPS is not active: HTTPS verification on port 443 failed, so Tailscale Serve was rolled back.",
  );
  expect(joined.toLowerCase()).not.toContain("tailscale https started");

  // Toggle remained OFF, so pressing it again sends enabled:true (and succeeds on retry).
  await app.press("label:Tailscale HTTPS");
  await app.waitFor("id:tailscale-https-error", { state: "gone" });
  expect(app.texts()[0]).toBe(
    'machines.addresses {}\nmachines.setTailscaleServe {"enabled":true}\nmachines.setTailscaleServe {"enabled":true}',
  );
});

test("probe-failed after rollback renders rolled-back ZH copy without 已启动", async () => {
  const app = await open("./fixtures/phone-pairing.tsx", {
    width: 390,
    height: 844,
    locale: "zh-CN",
    urlScheme: "eta://fixture/probe-failed",
  });

  await app.press("label:连接手机");
  await app.waitFor("label:开启 Tailscale HTTPS");
  await app.press("label:开启 Tailscale HTTPS");
  await app.waitFor("text:/Tailscale Serve 已回滚/");

  const joined = app.texts().join("\n");
  expect(joined).toContain("Tailscale HTTPS 未开启");
  expect(joined).toContain(
    "端口 443 的 HTTPS 验证未通过，Tailscale Serve 已回滚",
  );
  expect(joined).not.toContain("已启动");
  expect(app.count("label:关闭 Tailscale HTTPS")).toBe(0);
});

test("probe-failed when holderStatus is ours reports active Serve and offers Turn off in Machines and PhonePairing", async () => {
  const app = await open("./fixtures/phone-pairing.tsx", {
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/probe-failed-ours",
  });

  await app.waitFor("label:Tailscale HTTPS");
  await app.press("label:Tailscale HTTPS");
  await app.waitFor("label:Turn off");

  expect(app.texts().join("\n")).toContain(
    "Tailscale Serve is still active on port 443, but HTTPS verification failed",
  );
  expect(app.texts().join("\n")).toContain("Token protection is active");

  // Also exposed in PhonePairing popover, where Turn off Tailscale HTTPS disables it cleanly.
  await app.press("label:Connect phone");
  await app.waitFor("label:Turn off Tailscale HTTPS");
  expect(app.texts().join("\n")).toContain(
    "Tailscale Serve is still active on port 443, but HTTPS verification failed",
  );

  await app.press("label:Turn off Tailscale HTTPS");
  await app.waitFor("label:Turn off Tailscale HTTPS", { state: "gone" });
  expect(app.texts()[0]).toContain(
    'machines.setTailscaleServe {"enabled":false}',
  );
  await app.press("label:Close");
  await app.waitFor("id:tailscale-https-error", { state: "gone" });
});

test("without Tailscale installed, the dialog says what to install and shows no code", async () => {
  const app = await open("./fixtures/phone-pairing.tsx", {
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/not-installed",
  });

  await app.press("label:Connect phone");
  await app.waitFor(
    "text:Install Tailscale to reach this host from your phone",
  );

  expect(app.count("label:Eta pairing code")).toBe(0);
  expect(app.count("label:Phone host address")).toBe(0);
  expect(app.count("label:Download Tailscale")).toBe(1);
  expect(app.texts()).toContain(
    "Install Tailscale on this computer and on your phone, signed in to the same account.",
  );
  expect(app.texts()).toContain(
    "In the Tailscale admin DNS page, turn on MagicDNS and HTTPS Certificates.",
  );
  expect(app.count("label:Check again")).toBe(1);
});

test("with Tailscale installed but not running, the dialog asks for tailscale up and shows no code", async () => {
  const app = await open("./fixtures/phone-pairing.tsx", {
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/not-running",
  });

  await app.press("label:Connect phone");
  await app.waitFor("text:Tailscale is installed but not connected");

  expect(app.count("label:Eta pairing code")).toBe(0);
  expect(app.count("label:Download Tailscale")).toBe(0);
  expect(app.texts()).toContain(
    "Connect this computer: open the Tailscale app, or run tailscale up.",
  );
  expect(app.count("label:Check again")).toBe(1);
});

test("a LAN route shows the code with where the phone has to be, and the token it carries", async () => {
  const app = await open("./fixtures/phone-pairing.tsx", {
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/lan",
  });

  await app.press("label:Connect phone");
  await app.waitFor("label:Eta pairing code");

  expect(app.texts()).toContain("http://192.168.1.10:8787");
  expect(app.texts()).toContain(
    "LAN address: works only while your phone is on the same Wi-Fi or network as this computer. On mobile data or another network, it can't connect.",
  );
  expect(app.texts()).toContain(
    "The link carries the access token from ~/.eta/access-token. Keep the code to yourself.",
  );
  expect(app.count("label:Check again")).toBe(1);
});

test("a ready Tailscale HTTPS route shows the code at preferredUrl with the token", async () => {
  const app = await open("./fixtures/phone-pairing.tsx", {
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/multi-route",
  });

  await app.press("label:Connect phone");
  await app.waitFor("label:Eta pairing code");

  expect(app.texts()).toContain("https://mac.tail.ts.net");
  expect(app.texts()).toContain(
    "Works while Tailscale is on in your phone, in the same tailnet.",
  );
  expect(app.texts()).toContain(
    "The link carries the access token from ~/.eta/access-token. Keep the code to yourself.",
  );
  expect(app.count("label:Check again")).toBe(1);
});

test("a link without a token says why the host has none", async () => {
  const app = await open("./fixtures/phone-pairing.tsx", {
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/public-no-token",
  });

  await app.press("label:Connect phone");
  await app.waitFor("label:Eta pairing code");

  expect(app.texts()).toContain("https://eta.example.com");
  expect(app.texts()).toContain(
    "The link carries no access token. This host listens only on this computer with Tailscale HTTPS off, so it has no token gate and ~/.eta/access-token isn't created: anyone who reaches this address gets in. The token is created once the host listens beyond this computer or Tailscale HTTPS is on.",
  );
});

test("Check again asks the host anew and moves from local-only to a code", async () => {
  const app = await open("./fixtures/phone-pairing.tsx", {
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/recheck",
  });

  await app.press("label:Connect phone");
  await app.waitFor("label:Enable Tailscale HTTPS");
  expect(app.count("label:Eta pairing code")).toBe(0);

  await app.press("label:Check again");
  await app.waitFor("label:Eta pairing code");

  expect(app.texts()).toContain("https://mac.tail.ts.net");
  expect(app.texts()[0]).toContain(
    'machines.discover {}\nmachines.addresses {}\nmachines.phoneLink {"url":"https://mac.tail.ts.net"}',
  );
});

test("Chinese locale renders the not-running guidance and Check again", async () => {
  const app = await open("./fixtures/phone-pairing.tsx", {
    width: 390,
    height: 844,
    locale: "zh-CN",
    urlScheme: "eta://fixture/not-running",
  });

  await app.press("label:连接手机");
  await app.waitFor("text:Tailscale 已安装，但没有连上");
  expect(app.count("label:Eta 配对码")).toBe(0);
  expect(app.texts()).toContain(
    "让这台电脑连上：打开 Tailscale 应用，或运行 tailscale up。",
  );
  expect(app.count("label:重新检查")).toBe(1);
});

test("Chinese locale renders token protection and pause guidance when Tailscale HTTPS is enabled", async () => {
  const app = await open("./fixtures/phone-pairing.tsx", {
    width: 1440,
    height: 900,
    locale: "zh-CN",
    urlScheme: "eta://fixture/multi-route",
  });

  await app.waitFor("text:https://mac.tail.ts.net");
  const machinesText = app.texts().join("\n");
  expect(machinesText).toContain("访问令牌保护已开启");
  expect(machinesText).toContain("~/.eta/access-token");
  expect(machinesText).toContain("暂停远程访问但不会轮换令牌");

  await app.press("label:连接手机");
  await app.waitFor("label:Eta 配对码");
  expect(app.texts().join("\n")).toContain("访问令牌保护已开启");
});

test("syncLocalSessionAuth posts Bearer token to /auth/session on web with retries and swallows final failure", async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const delays: number[] = [];
  let attempt = 0;

  const host = {
    address: () => ({ origin: "http://127.0.0.1:8787" }),
    setToken: () => {
      throw new Error("setToken should not be called on web");
    },
  };

  const ok = await syncLocalSessionAuth(host, "tok-web-1", {
    os: "web",
    fetchFn: (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      attempt += 1;
      if (attempt === 1) throw new Error("network blip");
      if (attempt === 2) return new Response(null, { status: 503 });
      return new Response(null, { status: 204 });
    }) as typeof fetch,
    sleep: async (ms) => {
      delays.push(ms);
    },
  });

  expect(ok).toBe(true);
  expect(calls).toHaveLength(3);
  expect(calls[0]?.url).toBe(`http://127.0.0.1:8787${AUTH_SESSION_PATH}`);
  expect(calls[0]?.init).toEqual({
    method: "POST",
    credentials: "same-origin",
    headers: { Authorization: "Bearer tok-web-1" },
  });
  expect(delays).toEqual([200, 200]);

  // Swallows persistent failures gracefully without throwing.
  let failAttempts = 0;
  const failed = await syncLocalSessionAuth(host, "tok-fail-closed", {
    os: "web",
    fetchFn: (async () => {
      failAttempts += 1;
      return new Response(null, { status: 500 });
    }) as typeof fetch,
    sleep: async () => {},
  });
  expect(failed).toBe(false);
  expect(failAttempts).toBe(3);

  // Missing token is a no-op.
  expect(
    await syncLocalSessionAuth(host, undefined, {
      os: "web",
      fetchFn: (() => {
        throw new Error("should not fetch without token");
      }) as unknown as typeof fetch,
    }),
  ).toBe(false);
});

test("syncLocalSessionAuth calls host.setToken on non-web without fetching", async () => {
  const tokens: string[] = [];
  const host = {
    address: () => ({ origin: "http://127.0.0.1:8787" }),
    setToken: (token: string) => tokens.push(token),
  };

  const ok = await syncLocalSessionAuth(host, "tok-native-1", {
    os: "macos",
    fetchFn: (() => {
      throw new Error("fetch should not be called on non-web");
    }) as unknown as typeof fetch,
  });

  expect(ok).toBe(true);
  expect(tokens).toEqual(["tok-native-1"]);
});

test("attemptedPort overrides configured port in diagnostics and alternateTailscalePort", () => {
  const base: TailscaleServeStatusView = {
    installed: true,
    running: true,
    magicDnsName: "mac.tail.ts.net",
    httpsCapable: true,
    enabled: false,
    activeUrl: null,
    port: 443,
    holderStatus: "none",
  };

  const occupied8443: TailscaleServeStatusView = {
    ...base,
    port: 443,
    attemptedPort: 8443,
    diagnostic: "port-occupied",
  };
  expect(tailscaleDiagnosticText(occupied8443)).toContain("8443");
  expect(alternateTailscalePort(occupied8443)).toBeUndefined();

  const occupied443: TailscaleServeStatusView = {
    ...base,
    port: 8443,
    attemptedPort: 443,
    diagnostic: "port-occupied",
  };
  expect(tailscaleDiagnosticText(occupied443)).toContain("443");
  expect(alternateTailscalePort(occupied443)).toBe(8443);

  const probeFailedRolledBack: TailscaleServeStatusView = {
    ...base,
    port: 443,
    attemptedPort: 8443,
    diagnostic: "probe-failed",
    holderStatus: "none",
  };
  expect(tailscaleDiagnosticText(probeFailedRolledBack)).toContain("8443");

  const probeFailedActive: TailscaleServeStatusView = {
    ...base,
    port: 443,
    attemptedPort: 8443,
    diagnostic: "probe-failed",
    holderStatus: "ours",
  };
  expect(tailscaleDiagnosticText(probeFailedActive)).toContain("8443");
});

// A host that answers `machines.addresses` with its tailnet address alone, as 0.5.0 does, or has
// no such call: the code is all it gives.
for (const scenario of ["old-host", "no-addresses"]) {
  test(`a host without routes still gives its code (${scenario})`, async () => {
    const app = await open("./fixtures/phone-pairing.tsx", {
      width: 1440,
      height: 900,
      locale: "en-US",
      urlScheme: `eta://fixture/${scenario}-lan`,
    });
    await app.press("label:Connect phone");
    await app.waitFor("label:Eta pairing code");
    expect(app.texts()).toContain("http://192.168.1.10:8787");
  });

  test(`a host without routes that listens locally says so, with no code (${scenario})`, async () => {
    const app = await open("./fixtures/phone-pairing.tsx", {
      width: 1440,
      height: 900,
      locale: "en-US",
      urlScheme: `eta://fixture/${scenario}`,
    });
    await app.press("label:Connect phone");
    await app.waitFor(
      "text:This host listens only on 127.0.0.1:8787, so your phone can't reach it.",
    );
    expect(app.count("label:Eta pairing code")).toBe(0);
    expect(app.count("label:Check again")).toBe(1);
  });
}
