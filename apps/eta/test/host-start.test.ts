/** A host process as it starts: what it says while migrations run, and a stop asked for then. */
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "xmas:test";
import { listBackups } from "../src/backups";
import { databasePath, openDatabase } from "../src/db";
import { openDiagnostics } from "../src/diagnostics/store";
import { tempDir, testHost } from "./support/host";

const fixture = (path: string): string =>
  fileURLToPath(new URL(path, import.meta.url));

const children: ChildProcess[] = [];
afterEach(() => {
  for (const child of children.splice(0))
    // Xmas.JS throws on a child that has exited already.
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGKILL");
});

/** A home whose data directory a host has migrated, with one migration left to run again. */
async function homeWithAMigration(): Promise<string> {
  const home = await tempDir("eta-start-");
  const dataDir = join(home, ".eta");
  await (await testHost({ dataDir })).close();
  const db = openDatabase(databasePath(dataDir));
  // 0063 makes only what is missing, so it runs again as it would the first time.
  db.query("DELETE FROM eta_migrations WHERE id = '0063-plugins'").run();
  db.close();
  return home;
}

function start(home: string, before: readonly string[] = [], phases = true) {
  const child = spawn(
    process.execPath,
    [
      ...before,
      fixture("../src/main.ts"),
      "--port",
      "0",
      "--no-llm",
      "--no-web",
    ],
    {
      stdio: ["ignore", "pipe", "ignore"],
      env: {
        ...process.env,
        HOME: home,
        ETA_TOKEN: "",
        ...(phases ? { ETA_HOST_PHASES: "1" } : {}),
      },
    },
  );
  children.push(child);
  let stdout = "";
  child.stdout.on("data", (chunk: unknown) => (stdout += String(chunk)));
  return { child, stdout: () => stdout };
}

// Windows has no signals to send, and does not take the home directory from HOME.
describe.skipIf(process.platform === "win32")("a host process", () => {
  it("says that its migrations run before it says it is ready", async () => {
    const home = await homeWithAMigration();
    const { child, stdout } = start(home);
    const exited = once(child, "exit");
    for (;;) {
      if (stdout().includes('"port":')) break;
      if (child.exitCode !== null) break;
      await sleep(50);
    }
    const [first, second] = stdout().split("\n");
    expect(JSON.parse(first!)).toEqual({ phase: "migrating" });
    expect(JSON.parse(second!)).toHaveProperty("port");
    expect(
      listBackups(join(home, ".eta")).map(({ reason }) => reason),
    ).toContain("migration");
    child.kill("SIGTERM");
    await exited;
  }, 60_000);

  it("says nothing before the ready line to a launcher that did not ask", async () => {
    const home = await homeWithAMigration();
    const { child, stdout } = start(home, [], false);
    const exited = once(child, "exit");
    for (;;) {
      if (stdout().includes("\n") || child.exitCode !== null) break;
      await sleep(50);
    }
    expect(JSON.parse(stdout().split("\n")[0]!)).toHaveProperty("port");
    child.kill("SIGTERM");
    await exited;
  }, 60_000);

  it("told to stop while its migrations run, finishes them and stops normally", async () => {
    const home = await homeWithAMigration();
    const { child } = start(home, [
      "--preload",
      fixture("fixtures/stop-at-start.ts"),
    ]);
    const [code, signal] = (await once(child, "exit")) as [
      number | null,
      string | null,
    ];
    expect({ code, signal }).toEqual({ code: 0, signal: null });
    const db = openDatabase(databasePath(join(home, ".eta")));
    expect(
      db.query("SELECT 1 FROM eta_migrations WHERE id = '0063-plugins'").get(),
    ).not.toBeNull();
    db.close();
    const log = openDiagnostics(join(home, ".eta"));
    expect(log.logs({ search: "stopped (SIGTERM)" }).entries).toHaveLength(1);
    log.close();
  }, 60_000);
});
