import { EgressPolicy } from "@searxng-js/sex-egress";
import { expect, onTestFinished, vi } from "vitest";

/** Keep the platform checks and pinning in connectDirect. Only DNS and the final dial are local. */
export function localGateway(server: (url: URL) => number) {
  vi.stubEnv("NO_PROXY", "*");
  const resolve = vi
    .spyOn(EgressPolicy.prototype, "resolve")
    .mockResolvedValue(["192.0.2.1"]);
  const hosts: string[] = [];
  vi.stubGlobal(
    "WebSocket",
    class extends WebSocket {
      constructor(
        raw: string,
        options: {
          headers: Record<string, string>;
          tls: { serverName: string };
        },
      ) {
        const url = new URL(raw);
        if (url.protocol === "ws:" && url.hostname === "127.0.0.1") {
          super(raw);
          return;
        }
        const { Host, ...headers } = options.headers;
        if (url.hostname === "msg-frontier.feishu.cn") {
          expect(url.origin).toBe("wss://msg-frontier.feishu.cn");
          expect(options.tls).toBeUndefined();
          hosts.push(url.hostname);
        } else {
          expect(url.origin).toBe("wss://192.0.2.1");
          expect(options.tls.serverName).toBe(Host);
          hosts.push(options.tls.serverName);
        }
        super(`ws://127.0.0.1:${server(url)}${url.pathname}`, { headers });
      }
    },
  );
  onTestFinished(() => {
    resolve.mockRestore();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  return hosts;
}
