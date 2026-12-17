import type { ChannelView } from "@eta/client-contracts";
import type { ChannelHttp } from "../src/channels/adapter";
import { egressFor } from "@searxng-js/sex-egress";
import { expect, it, onTestFinished, vi } from "vitest";
import { ChannelAuthError, ChannelTimeoutError } from "../src/channels/adapter";
import { directAdapters } from "../src/channels/direct";
import { directHttp } from "../src/channels/direct-network";
import { until } from "./support/client";
import { world } from "./support/world";

const adapter = directAdapters.find((entry) => entry.platform === "kook")!;
const token = "fixture-secret";
const gateway = "wss://gateway.kookapp.cn:443/socket?ticket=private";
const accountId = "12345678";
function response(data: unknown, status = 200) {
  const text = JSON.stringify({ code: 0, data, message: "private-body" });
  return {
    status,
    text,
    bytes: new TextEncoder().encode(text),
    headers: new Headers(),
  };
}

// Exercise the SDK, HTTP wrapper and real connector. Only resolution and the final socket are local.
function fixture(
  http: ChannelHttp,
  hello: number | null = 0,
  handshake = true,
) {
  vi.stubEnv("NO_PROXY", "*");
  const resolve = vi
    .spyOn(egressFor(false), "resolve")
    .mockResolvedValue(["192.0.2.1"]);
  const opened = Promise.withResolvers<void>();
  const sockets: {
    url: string;
    headers: Record<string, string>;
    tls: { serverName: string };
  }[] = [];
  const close = vi.fn();
  vi.stubGlobal(
    "WebSocket",
    class extends EventTarget {
      close = close;
      constructor(
        url: string,
        options: {
          headers: Record<string, string>;
          tls: { serverName: string };
        },
      ) {
        super();
        sockets.push({ url, ...options });
        setImmediate(() => {
          if (!handshake) {
            this.dispatchEvent(
              new ErrorEvent("error", { message: "private-handshake" }),
            );
            return;
          }
          this.dispatchEvent(new Event("open"));
          opened.resolve();
          if (hello !== null)
            setImmediate(() =>
              this.dispatchEvent(
                new MessageEvent("message", {
                  data: JSON.stringify({
                    s: 1,
                    d: { code: hello, message: "private-hello" },
                  }),
                }),
              ),
            );
        });
      }
    },
  );
  const warn = vi.fn();
  onTestFinished(() => {
    resolve.mockRestore();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    expect(warn).not.toHaveBeenCalled();
  });
  return {
    resolve,
    sockets,
    close,
    opened: opened.promise,
    open: () => adapter.open({ token, accountId, http, warn }),
  };
}

it.each(["gateway.kookapp.cn", "nws.kaiheila.cn"])(
  "pins KOOK WSS to %s and checks identity after HELLO",
  async (host) => {
    const paths: string[] = [];
    const f = fixture(async (url) => {
      const api = new URL(url);
      expect(api.origin).toBe("https://www.kookapp.cn");
      if (!paths.length) expect(api.searchParams.get("compress")).toBe("0");
      paths.push(api.pathname);
      return response(
        paths.length === 1
          ? { url: gateway.replace("gateway.kookapp.cn", host) }
          : { id: accountId },
      );
    });
    const session = await f.open();
    session.close?.();
    expect(paths).toEqual(["/api/v3/gateway/index", "/api/v3/user/me"]);
    expect(f.resolve).toHaveBeenCalledOnce();
    expect(f.sockets).toHaveLength(1);
    const socket = f.sockets[0]!;
    expect(new URL(socket.url).protocol).toBe("wss:");
    expect(new URL(socket.url).hostname).toBe("192.0.2.1");
    expect(socket.headers.Host).toBe(host);
    expect(socket.tls.serverName).toBe(host);
    expect(socket.headers.Authorization === `Bot ${token}`).toBe(true);
  },
);

it("does not grant the KOOK socket host access to REST credentials", async () => {
  const http = vi.fn<ChannelHttp>();
  const api = directHttp(
    "kook",
    { token, accountId, http, warn: vi.fn() },
    vi.fn(),
    vi.fn(),
  );
  await expect(
    api.get("https://nws.kaiheila.cn/api/v3/user/me"),
  ).rejects.toThrow("Unexpected API address");
  expect(http).not.toHaveBeenCalled();
});

it("rejects unsupported KOOK addresses before DNS or sending any headers", async () => {
  let url = "";
  const f = fixture(async () => response({ url }));
  for (const [raw, stage] of [
    ["not-a-url", "address"],
    ["ws://gateway.kookapp.cn", "address"],
    ["wss://user:password@gateway.kookapp.cn", "address"],
    ["wss://gateway.kookapp.cn:8888", "port"],
    ["wss://test.kookapp.com:8888", "host"],
    ["wss://gateway.kookapp.cn.invalid", "host"],
    ["ws://nws.kaiheila.cn", "address"],
    ["wss://nws.kaiheila.cn:8888", "port"],
    ["wss://nws.kaiheila.cn.invalid", "host"],
    ["wss://other.kaiheila.cn", "host"],
    ["wss://fake.nws.kaiheila.cn", "host"],
    ["wss://127.0.0.1", "host"],
    ["wss://gateway.kookapp.cn/#private", "address"],
  ]) {
    url = `${raw}/?ticket=private`;
    await expect(f.open()).rejects.toThrow(
      new RegExp(
        `^KOOK gateway ${stage} [^.]+[.] Report this stage without the URL[.]$`,
      ),
    );
  }
  expect(f.resolve).not.toHaveBeenCalled();
  expect(f.sockets).toHaveLength(0);
});

it.each([
  ["gateway", "KOOK gateway request failed"],
  ["gateway timeout", "Timed out"],
  ["gateway auth", "KOOK gateway rejected authentication"],
  ["resolution", "gateway resolution failed"],
  ["handshake", "WebSocket handshake"],
  ["identity", "KOOK Bot ID lookup failed"],
  ["empty identity", "KOOK Bot ID lookup failed"],
  ["identity auth", "KOOK Bot ID lookup rejected authentication"],
  ["mismatch", "KOOK Bot ID does not match"],
])(
  "reports the KOOK %s stage without forwarding private data",
  async (stage, reason) => {
    const f = fixture(
      async (url) => {
        if (stage === "gateway timeout") throw new ChannelTimeoutError(gateway);
        const gettingGateway = url.includes("/gateway/");
        if (gettingGateway && !stage.startsWith("gateway"))
          return response({ url: gateway });
        if (stage.endsWith("auth")) return response({}, 401);
        if (stage === "empty identity") return response({});
        if (stage === "mismatch") return response({ id: "87654321" });
        throw new Error([token, gateway, accountId, "private-body"].join(" "));
      },
      0,
      stage !== "handshake",
    );
    if (stage === "resolution") f.resolve.mockRejectedValue(new Error(gateway));
    const error = await f.open().then(
      () => null,
      (e: Error) => e,
    );
    expect(error?.message).toContain(reason);
    expect(error?.message).not.toMatch(
      /private|ticket|secret|12345678|87654321|kookapp|wss:|https:/,
    );
    expect(error instanceof ChannelAuthError).toBe(
      stage.endsWith("auth") || stage === "mismatch",
    );
    if (stage === "resolution") expect(f.sockets).toHaveLength(0);
  },
);

it.each([40100, 40101, 40102, 40103])(
  "does not request a Bot ID for a rejected HELLO (%i)",
  async (code) => {
    const http = vi.fn(async () => response({ url: gateway }));
    const f = fixture(http, code);
    const error = await f.open().then(
      () => null,
      (e: Error) => e,
    );
    expect(error?.message).toMatch(/^KOOK HELLO/);
    expect(error?.message).not.toContain("private");
    expect(error instanceof ChannelAuthError).toBe(
      code === 40101 || code === 40102,
    );
    expect(http).toHaveBeenCalledOnce();
    expect(f.close).toHaveBeenCalled();
  },
);

it("publishes only a fixed KOOK address diagnostic to the channel view and log", async () => {
  const warnings: string[] = [];
  const { client, host } = await world({
    captain: true,
    warn: (message) => warnings.push(message),
    channels: {
      timer: false,
      fetch: async () =>
        Response.json({
          code: 0,
          message: "private-body",
          data: {
            url: `wss://gateway.kookapp.cn:8888/${accountId}?ticket=private`,
          },
        }),
    },
  });
  client.subscribe("channels");
  await client.call("channels", "add", {
    platform: "kook",
    accountId,
    token,
    name: "Demo",
    target: { kind: "captain" },
    allowedSenders: ["654321"],
    enabled: true,
  });
  await host.product.channels.tick();
  const row = () => client.section<ChannelView[]>("channels", "list")?.[0];
  await until(() => row()?.status === "error", 3000);
  const reason =
    "KOOK gateway port not supported. Report this stage without the URL.";
  expect(row()?.lastError).toBe(reason);
  expect(row()?.retryAt).not.toBeNull();
  expect(warnings.some((line) => line.endsWith(reason))).toBe(true);
  expect(warnings.join(" ")).not.toMatch(
    /ticket|private|secret|kookapp|wss:|12345678|654321/,
  );
});

it("closes KOOK after six seconds without HELLO", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const f = fixture(async () => response({ url: gateway }), null);
  const result = expect(f.open()).rejects.toThrow(/KOOK HELLO.*Timed out/);
  await f.opened;
  await vi.advanceTimersByTimeAsync(5999);
  expect(f.close).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await result;
  expect(f.close).toHaveBeenCalled();
});
