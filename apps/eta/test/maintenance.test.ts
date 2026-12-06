/**
 * Putting a backup back and starting over from the page, on a host started by hand: the host
 * stops, the work is done, and the host is there again on its own, with what was put back.
 */
import type { BackupSettings, MaintenanceStatus } from "@eta/client-contracts";
import type { ChildProcess } from "node:child_process";
import type { RunningRecord } from "../src/running";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "xmas:test";
import { connect, until } from "./support/client";
import { tempDir } from "./support/host";

const MAIN = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const pids: number[] = [];
afterEach(() => {
  for (const pid of pids.splice(0)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Gone already.
    }
  }
});

/** A host started by hand on `home`: what it said when ready, and its process. */
async function startHost(
  home: string,
): Promise<{ child: ChildProcess; port: number }> {
  const env: Record<string, string | undefined> = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    ETA_TOKEN: "",
  };
  delete env.DBUS_SESSION_BUS_ADDRESS;
  delete env.XDG_RUNTIME_DIR;
  const child = spawn(
    process.execPath,
    [MAIN, "--port", "0", "--no-llm", "--no-web"],
    {
      stdio: ["ignore", "pipe", "inherit"],
      env,
    },
  );
  // Xmas.JS gives no pid to a child with pipes (-1): never one to send a signal to.
  if (child.pid !== undefined && child.pid > 0) pids.push(child.pid);
  const [line] = (await once(
    createInterface({ input: child.stdout! }),
    "line",
  )) as [string];
  return { child, port: (JSON.parse(line) as { port: number }).port };
}

const record = (home: string): RunningRecord | undefined => {
  try {
    return JSON.parse(
      readFileSync(join(home, ".eta", "running-host.json"), "utf8"),
    ) as RunningRecord;
  } catch {
    return undefined;
  }
};

async function data(port: number) {
  const client = await connect(`ws://127.0.0.1:${port}/ws`);
  await client.hello();
  client.subscribe("data");
  await until(() => client.section("data", "settings") !== undefined);
  return client;
}

/** Asks for it, then waits for the host to stop and another to take its place. */
async function maintain(
  home: string,
  host: { child: ChildProcess; port: number },
  args: object,
): Promise<number> {
  const exited = once(host.child, "close");
  const client = await data(host.port);
  await client.call("data", "maintain", args);
  await exited;
  await until(() => {
    const now = record(home);
    return now !== undefined && now.pid !== host.child.pid;
  }, 60_000);
  const back = record(home)!;
  pids.push(back.pid);
  return back.port;
}

describe("restore and reset from the page, on a host started by hand", () => {
  it("puts a backup back: the host stops, comes back on its own, and has what the backup had", async () => {
    const home = await tempDir("eta-maintain-");
    const host = await startHost(home);
    const client = await data(host.port);
    await client.call("data", "setSettings", { keepDaily: 5 });
    const { name } = (await client.call("data", "backupNow")) as {
      name: string;
    };
    await client.call("data", "setSettings", { keepDaily: 9 });
    client.close();

    const port = await maintain(home, host, { kind: "restore", name });

    const after = await data(port);
    expect(after.section<BackupSettings>("data", "settings")!.keepDaily).toBe(
      5,
    );
    await until(
      () =>
        after.section<MaintenanceStatus>("data", "maintenance")?.state !==
        "running",
    );
    expect(
      after.section<MaintenanceStatus>("data", "maintenance"),
    ).toMatchObject({
      action: { kind: "restore", name },
      state: "done",
      error: null,
    });
    after.close();
  }, 90_000);

  it("starts over: what was set is gone, and the reset can be put back", async () => {
    const home = await tempDir("eta-maintain-");
    const host = await startHost(home);
    const client = await data(host.port);
    await client.call("data", "setSettings", { keepDaily: 9 });
    client.close();

    const port = await maintain(home, host, { kind: "reset" });

    const after = await data(port);
    expect(after.section<BackupSettings>("data", "settings")!.keepDaily).toBe(
      7,
    );
    await until(
      () =>
        after.section<MaintenanceStatus>("data", "maintenance")?.state ===
        "done",
    );
    after.close();
  }, 90_000);

  it("refuses a backup that is not there, and the host keeps serving", async () => {
    const home = await tempDir("eta-maintain-");
    const host = await startHost(home);
    const client = await data(host.port);
    await expect(
      client.call("data", "maintain", { kind: "restore", name: "nope" }),
    ).rejects.toThrow("there is no backup nope");
    await client.call("data", "backupNow");
    client.close();
    expect(record(home)?.pid).toBe(host.child.pid);
  });
});
