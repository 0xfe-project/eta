/**
 * An upgrade is its own process: the proxy settings must be in its environment before it reads a
 * release or downloads an asset, not only in the host that started it.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { initializeUpgradeNetwork } from "../src/upgrade/network";
import { tempDir } from "./support/host";

describe("upgrade network settings", () => {
  it("detects the system proxy when the saved config leaves the choice to the system", async () => {
    const dataDir = await tempDir("eta-upgrade-network-");
    await writeFile(
      join(dataDir, "config.json"),
      JSON.stringify({ network: { mode: "system" } }),
    );
    const env: Record<string, string | undefined> = {};
    const status = await initializeUpgradeNetwork(dataDir, env, async () => ({
      http: "http://127.0.0.1:7890",
      https: "http://127.0.0.1:7890",
      bypass: ".internal",
    }));
    expect(status).toEqual({ source: "system" });
    expect(env.HTTP_PROXY).toBe("http://127.0.0.1:7890");
    expect(env.HTTPS_PROXY).toBe("http://127.0.0.1:7890");
    expect(env.NO_PROXY).toBe("localhost,127.0.0.1,::1,.internal");
  });

  it("honours a saved manual proxy without asking the operating system", async () => {
    const dataDir = await tempDir("eta-upgrade-network-");
    await writeFile(
      join(dataDir, "config.json"),
      JSON.stringify({
        network: {
          mode: "manual",
          proxyUrl: "http://127.0.0.1:7891",
          noProxy: "corp.internal",
        },
      }),
    );
    const env: Record<string, string | undefined> = {};
    const status = await initializeUpgradeNetwork(dataDir, env, async () => {
      throw new Error("the saved manual mode must not detect the system proxy");
    });
    expect(status).toEqual({ source: "manual" });
    expect(env.HTTPS_PROXY).toBe("http://127.0.0.1:7891");
    expect(env.NO_PROXY).toBe("localhost,127.0.0.1,::1,corp.internal");
  });

  it("falls back to system detection when the config is unreadable", async () => {
    const dataDir = await tempDir("eta-upgrade-network-");
    await writeFile(join(dataDir, "config.json"), "{ half");
    const env: Record<string, string | undefined> = {};
    const status = await initializeUpgradeNetwork(dataDir, env, async () => ({
      https: "http://127.0.0.1:7892",
    }));
    expect(status).toEqual({ source: "system" });
    expect(env.HTTPS_PROXY).toBe("http://127.0.0.1:7892");
  });
});
