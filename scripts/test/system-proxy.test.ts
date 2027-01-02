import type { SystemProxy } from "../../packages/eta-server/src/network";
import { describe, expect, it } from "vitest";
import { applySystemProxyToDownload } from "../host-launcher/system-proxy";

const system: SystemProxy = {
  http: "http://127.0.0.1:7897",
  https: "http://127.0.0.1:7897",
  bypass: ".local,10.0.0.0/8",
};

describe("applySystemProxyToDownload", () => {
  it("puts the macOS system proxy into the environment Bun's fetch reads", async () => {
    const env: NodeJS.ProcessEnv = {};
    let asked = 0;
    await applySystemProxyToDownload("darwin", env, async () => {
      asked++;
      return system;
    });
    expect(asked).toBe(1);
    expect(env.HTTP_PROXY).toBe("http://127.0.0.1:7897");
    expect(env.http_proxy).toBe("http://127.0.0.1:7897");
    expect(env.HTTPS_PROXY).toBe("http://127.0.0.1:7897");
    expect(env.https_proxy).toBe("http://127.0.0.1:7897");
    expect(env.NO_PROXY).toBe("localhost,127.0.0.1,::1,.local,10.0.0.0/8");
  });

  it("keeps a proxy the environment already names", async () => {
    const env: NodeJS.ProcessEnv = { HTTPS_PROXY: "http://127.0.0.1:8888" };
    let asked = 0;
    await applySystemProxyToDownload("darwin", env, async () => {
      asked++;
      return system;
    });
    expect(asked).toBe(0);
    expect(env.HTTPS_PROXY).toBe("http://127.0.0.1:8888");
    expect(env.HTTP_PROXY).toBeUndefined();
  });

  it("leaves other platforms to their own environment", async () => {
    for (const platform of ["linux", "win32"] as const) {
      const env: NodeJS.ProcessEnv = {};
      await applySystemProxyToDownload(platform, env, async () => {
        throw new Error("must not detect");
      });
      expect(env).toEqual({});
    }
  });

  it("stays direct when the system has no HTTP(S) proxy to offer", async () => {
    const env: NodeJS.ProcessEnv = {};
    await applySystemProxyToDownload("darwin", env, async () => ({
      warning: "pac_unsupported",
    }));
    expect(env.HTTP_PROXY).toBeUndefined();
    expect(env.HTTPS_PROXY).toBeUndefined();
    expect(env.NO_PROXY).toBe("localhost,127.0.0.1,::1");
  });
});
