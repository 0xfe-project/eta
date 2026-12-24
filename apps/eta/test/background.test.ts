/**
 * The switch from a host started in a window to one a scheduled task runs. The task is made up here;
 * the host that has to come back when it does not hold is a real one.
 */
import type { ServiceStatus } from "@eta/daemon";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  backgroundCommand,
  readBackground,
  runInBackground,
} from "../src/upgrade/background";
import { until } from "./support/client";
import { tempDir } from "./support/host";

const MAIN = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const status: ServiceStatus = {
  running: true,
  crashed: false,
  restarting: false,
  pid: 7,
};

let dataDir: string;
let calls: string[];
beforeEach(async () => {
  dataDir = await tempDir("eta-background-");
  calls = [];
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const manager = {
  register: () => {
    calls.push("register");
    return Promise.resolve({ name: "", path: "", content: "" });
  },
  start: () => {
    calls.push("start");
    return Promise.resolve();
  },
  status: () => Promise.resolve(status),
  uninstall: () => {
    calls.push("uninstall");
    return Promise.resolve({ name: "", path: "", content: "" });
  },
};

/** A process that has ended: the host, once it has stopped. */
async function gone(): Promise<number> {
  const child = spawn(process.execPath, ["--version"], { stdio: "ignore" });
  await new Promise((resolve) => child.once("close", resolve));
  return child.pid!;
}

const switching = (change: Parameters<typeof runInBackground>[0] | object) =>
  runInBackground({
    dataDir,
    args: ["--port", "8790"],
    compiled: true,
    platform: "win32",
    serviceInstalled: () => Promise.resolve(false),
    ownHome: () => true,
    manager,
    work: () => {
      calls.push("work");
    },
    stopHost: () => {
      calls.push("stop");
    },
    ...change,
  });

describe("asking for it", () => {
  it("registers the tasks first, and only then has the host stop", async () => {
    await switching({});
    expect(calls).toEqual(["register", "work"]);
    await until(() => calls.includes("stop"));
    expect(readBackground(dataDir)).toMatchObject({ state: "running" });
  });

  it.each([
    ["off Windows", { platform: "linux" }, /on Windows/],
    ["a checkout", { compiled: false }, /from source/],
    [
      "one with the service",
      { serviceInstalled: () => Promise.resolve(true) },
      /installed already/,
    ],
    ["another home", { ownHome: () => false }, /another home/],
    ["any free port", { args: ["--port", "0"] }, /any free port/],
  ])("changes nothing for a host it is not for: %s", async (_, change, why) => {
    await expect(switching(change)).rejects.toThrow(why);
    expect(calls).toEqual([]);
  });

  it.each([
    ["HTTPS_PROXY", "http://me:secret@proxy.example:8080"],
    ["HTTP_PROXY", "me:secret@proxy.example:8080"],
    ["ETA_RELEASES_URL", "https://me:secret@releases.example"],
  ])("keeps a credential in %s off the disk: %s", async (name, value) => {
    vi.stubEnv(name, value);
    await expect(switching({})).rejects.toThrow(name);
    expect(calls).toEqual([]);
  });

  it("takes a proxy without a credential along", async () => {
    vi.stubEnv("HTTPS_PROXY", "http://proxy.example:8080");
    await switching({});
    expect(calls).toContain("register");
  });

  it("leaves the host running when Windows refuses the tasks", async () => {
    const refuses = {
      ...manager,
      register: () => Promise.reject(new Error("access denied")),
    };
    await expect(switching({ manager: refuses })).rejects.toThrow(
      "access denied",
    );
    expect(calls).toEqual(["uninstall"]);
    expect(readBackground(dataDir)).toBeNull();
  });
});

describe("the worker", () => {
  const pids: number[] = [];
  afterEach(() => {
    for (const pid of pids.splice(0)) process.kill(pid, "SIGKILL");
  });
  const quick = { upMs: 200, holdMs: 1 };

  it("starts the task once the host is gone, and has nothing to tell when it holds", async () => {
    const host = { argv: ["eta-host"], cwd: dataDir, pid: await gone() };
    await switching({ host });
    const code = await backgroundCommand(["--worker", dataDir], {
      manager,
      up: () => Promise.resolve(true),
      ...quick,
    });
    expect(code).toBe(0);
    expect(calls).toContain("start");
    expect(calls).not.toContain("uninstall");
    expect(readBackground(dataDir)).toBeNull();
  });

  it("puts the host back the way it was when the task does not hold", async () => {
    const port = await new Promise<number>((resolve) => {
      const server = createServer().listen(0, "127.0.0.1", () => {
        const { port: free } = server.address() as { port: number };
        server.close(() => resolve(free));
      });
    });
    const args = [
      "--port",
      String(port),
      "--data-dir",
      dataDir,
      "--no-llm",
      "--no-web",
    ];
    await switching({
      args,
      host: {
        argv: [process.execPath, MAIN, ...args],
        cwd: dataDir,
        pid: await gone(),
      },
    });
    const code = await backgroundCommand(["--worker", dataDir], {
      manager: { ...manager, start: () => Promise.reject(new Error("no")) },
      upMs: 60_000,
    });
    const back = JSON.parse(
      readFileSync(join(dataDir, "running-host.json"), "utf8"),
    ) as { pid: number; port: number };
    pids.push(back.pid);
    expect(code).toBe(1);
    expect(back.port).toBe(port);
    expect(calls).toContain("uninstall");
    expect(readBackground(dataDir)).toMatchObject({
      state: "failed",
      error: "no",
    });
    expect(
      readFileSync(join(dataDir, "background-status.json"), "utf8"),
    ).not.toContain(String(port));
  }, 90_000);
});
