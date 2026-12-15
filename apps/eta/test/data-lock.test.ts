/**
 * Exclusive OS-level locking on `dataDir`: unit, `startHost`, and real-process tests for
 * concurrent host rejection, clean exit release, and `SIGKILL` recovery.
 */
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { acquireDataDirLock, DataDirLockedError } from "../src/data-lock";
import { databasePath, openDatabase } from "../src/db";
import { until } from "./support/client";
import { tempDir, testHost } from "./support/host";

const MAIN = fileURLToPath(new URL("../src/main.ts", import.meta.url));

const children: ChildProcess[] = [];
afterEach(() => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
});

function spawnHost(home: string) {
  const child = spawn(
    process.execPath,
    [MAIN, "--port", "0", "--no-llm", "--no-web"],
    {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        HOME: home,
        ETA_RELEASES_URL: "http://127.0.0.1:9/releases",
        ETA_TOKEN: "",
      },
    },
  );
  children.push(child);
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: unknown) => (stdout += String(chunk)));
  child.stderr.on("data", (chunk: unknown) => (stderr += String(chunk)));
  return { child, stdout: () => stdout, stderr: () => stderr };
}

async function waitReady(home: string) {
  const proc = spawnHost(home);
  await until(
    () =>
      (proc.stdout().includes("\n") && proc.stdout().includes('"port":')) ||
      proc.child.exitCode !== null,
    45_000,
  );
  expect(proc.child.exitCode).toBeNull();
  return proc;
}

describe("acquireDataDirLock", () => {
  it("acquires the lock, records the PID, rejects a second lock, and releases cleanly", async () => {
    const dir = await tempDir("eta-lock-unit-");
    const first = acquireDataDirLock(dir);
    try {
      expect(readFileSync(join(dir, "host.lock"), "utf8").trim()).toBe(
        String(process.pid),
      );
      let caught: unknown;
      try {
        acquireDataDirLock(dir);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(DataDirLockedError);
      const message = (caught as Error).message;
      expect(message).toContain(String(process.pid));
      expect(message).toContain("--data-dir");
      expect(message).toContain("ETA_DATA_DIR");
    } finally {
      first.release();
    }

    const second = acquireDataDirLock(dir);
    second.release();
  });

  it("rejects a second startHost on the same dataDir without touching eta.sqlite", async () => {
    const dataDir = await tempDir("eta-lock-host-");
    const first = await testHost({ dataDir });
    try {
      // Seed a running task_run row; a rejected second startHost must not run failStaleRuns on it.
      const now = Date.now();
      first.db.exec("PRAGMA foreign_keys = OFF");
      first.db
        .query(
          `INSERT INTO task_run (id, task_id, status, created_at, started_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run("r1", "t1", "running", now, now);
      first.db.exec("PRAGMA foreign_keys = ON");

      await expect(testHost({ dataDir })).rejects.toBeInstanceOf(
        DataDirLockedError,
      );

      const row = first.db
        .query<{ status: string }, [string]>(
          "SELECT status FROM task_run WHERE id = ?",
        )
        .get("r1");
      expect(row?.status).toBe("running");
    } finally {
      await first.close();
    }

    const after = await testHost({ dataDir });
    await after.close();
  });
});

// Windows has no POSIX signals and does not derive homedir() from HOME.
describe.skipIf(process.platform === "win32")("eta-host process lock", () => {
  it("rejects a concurrent eta-host immediately with holding PID and --data-dir / ETA_DATA_DIR", async () => {
    const home = await tempDir("eta-proc-lock-");
    const dataDir = join(home, ".eta");
    const first = await waitReady(home);

    // Seed a running task_run row in eta.sqlite to prove the second host never runs failStaleRuns.
    const db = openDatabase(databasePath(dataDir));
    const now = Date.now();
    db.exec("PRAGMA foreign_keys = OFF");
    db.query(
      `INSERT INTO task_run (id, task_id, status, created_at, started_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run("r1", "t1", "running", now, now);
    db.exec("PRAGMA foreign_keys = ON");
    db.close();

    const second = spawnHost(home);
    const [code] = (await once(second.child, "exit")) as [number | null];
    expect(code).not.toBe(0);
    expect(second.stderr()).toContain(String(first.child.pid));
    expect(second.stderr()).toContain("--data-dir");
    expect(second.stderr()).toContain("ETA_DATA_DIR");

    const verifyDb = openDatabase(databasePath(dataDir));
    const row = verifyDb
      .query<{ status: string }, [string]>(
        "SELECT status FROM task_run WHERE id = ?",
      )
      .get("r1");
    verifyDb.close();
    expect(row?.status).toBe("running");

    const exited = once(first.child, "exit");
    first.child.kill("SIGTERM");
    await exited;
  }, 60_000);

  it("releases the lock on clean exit (SIGTERM) so a subsequent eta-host starts normally", async () => {
    const home = await tempDir("eta-proc-term-");
    const first = await waitReady(home);
    const exited = once(first.child, "exit");
    first.child.kill("SIGTERM");
    await exited;

    const second = await waitReady(home);
    const secondExited = once(second.child, "exit");
    second.child.kill("SIGTERM");
    await secondExited;
  }, 60_000);

  it("releases the lock on SIGKILL (no stuck stale lock file) so a subsequent eta-host starts normally", async () => {
    const home = await tempDir("eta-proc-kill-");
    const first = await waitReady(home);
    const exited = once(first.child, "exit");
    first.child.kill("SIGKILL");
    await exited;

    const second = await waitReady(home);
    const secondExited = once(second.child, "exit");
    second.child.kill("SIGTERM");
    await secondExited;
  }, 60_000);
});
