/**
 * A database that went back to an older state is not started on as if nothing happened, and one
 * put back on purpose is not taken for it. The host runs as a process of its own and is killed, so
 * what it wrote is still in the write-ahead log, as after a crash or a power cut; then the log is
 * damaged, as a bad sector or a sync tool would.
 */
import type { ChildProcess } from "node:child_process";
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  closeSync,
  copyFileSync,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "xmas:test";
import { DATABASE_EXIT } from "../src/database-failure";
import { databasePath, openDatabase } from "../src/db";
import { resetData, restoreReset } from "../src/reset";
import { SettingStore } from "../src/settings/store";
import { connect } from "./support/client";
import { tempDir, testHost } from "./support/host";

const MAIN = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const children: ChildProcess[] = [];
afterEach(() => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
});

/** `eta-host` with `home` as its home directory, which Windows takes from USERPROFILE. */
function etaHost(home: string, args: string[]): ChildProcess {
  const child = spawn(process.execPath, [MAIN, ...args], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      ETA_TOKEN: "",
      DBUS_SESSION_BUS_ADDRESS: undefined,
      XDG_RUNTIME_DIR: undefined,
    },
  });
  children.push(child);
  return child;
}

interface Running {
  child: ChildProcess;
  port: number;
  stderr: () => string;
}

/** A host that came up, or the status and stderr of one that did not. */
async function start(
  home: string,
): Promise<Running | { code: number | null; stderr: string }> {
  const child = etaHost(home, ["--port", "0", "--no-llm", "--no-web"]);
  let stderr = "";
  child.stderr!.on("data", (chunk: unknown) => (stderr += String(chunk)));
  const lines = createInterface({ input: child.stdout! });
  const ready = new Promise<string>((resolve) => lines.once("line", resolve));
  // Once its pipes are read to the end: an exit can come before the last of stderr has.
  const exited = once(child, "close") as Promise<[number | null]>;
  const first = await Promise.race([ready, exited]);
  if (Array.isArray(first)) return { code: first[0], stderr };
  const { port } = JSON.parse(first) as { port: number };
  return { child, port, stderr: () => stderr };
}

async function started(home: string): Promise<Running> {
  const result = await start(home);
  if (!("port" in result))
    throw new Error(`the host did not start: ${result.stderr}`);
  return result;
}

/** Killed outright: nothing is folded from the log into the database. */
async function kill(running: Running): Promise<void> {
  const exited = once(running.child, "close");
  running.child.kill("SIGKILL");
  await exited;
}

async function run(
  home: string,
  args: string[],
): Promise<{ code: number | null; stdout: string }> {
  const child = etaHost(home, args);
  let stdout = "";
  child.stdout!.on("data", (chunk: unknown) => (stdout += String(chunk)));
  child.stderr!.resume();
  const [code] = (await once(child, "close")) as [number | null];
  return { code, stdout };
}

/** Writes over the log's first frame: SQLite reads none of it, as after a bad sector. */
function damageLog(dataDir: string): void {
  const file = openSync(`${databasePath(dataDir)}-wal`, "r+");
  writeSync(file, Buffer.alloc(8192, 0xab), 0, 8192, 32);
  closeSync(file);
}

const keepDailyOf = (dataDir: string): unknown => {
  const db = openDatabase(databasePath(dataDir));
  try {
    return new SettingStore(db).get("backup.keepDaily");
  } finally {
    db.close();
  }
};

async function call(port: number, method: string, args: object = {}) {
  const client = await connect(`ws://127.0.0.1:${port}/ws`);
  await client.hello();
  try {
    return await client.call("data", method, args);
  } finally {
    client.close();
  }
}

const setKeepDaily = (running: { port: number }, keepDaily: number) =>
  call(running.port, "setSettings", { keepDaily });

const backupNow = async (running: { port: number }): Promise<string> =>
  ((await call(running.port, "backupNow")) as { name: string }).name;

/** A data directory a host has run on and stopped normally: its marks are in the database file. */
async function established(
  home: string,
  during?: (host: { port: number }) => Promise<void>,
): Promise<string> {
  const dataDir = join(home, ".eta");
  const host = await testHost({ dataDir });
  await during?.(host);
  await host.close();
  return dataDir;
}

const logsKept = (dataDir: string): string[] =>
  readdirSync(join(dataDir, "backups")).filter((name) =>
    /^rolledback-\d+\.sqlite-wal$/.test(name),
  );

const LOST = "lost what was written";

describe("a database that lost its last writes", () => {
  it(
    "with a backup made since, stops, names it, and is put back from it",
    async () => {
      const home = await tempDir("eta-rollback-");
      const dataDir = await established(home);
      let host = await started(home);
      await setKeepDaily(host, 14);
      const backup = await backupNow(host);
      await setKeepDaily(host, 30);
      await kill(host);
      damageLog(dataDir);

      const refused = await start(home);
      expect(refused).toMatchObject({ code: DATABASE_EXIT });
      const lines = (refused as { stderr: string }).stderr.trim().split("\n");
      expect(JSON.parse(lines.at(-1)!)).toMatchObject({
        failure: "database",
        kind: "rolledback",
        backup,
      });
      expect(lines.at(-2)).toContain("eta-host restore --keep-current --yes");
      expect(await start(home)).toMatchObject({ code: DATABASE_EXIT });
      expect(logsKept(dataDir)).toHaveLength(1);

      const listed = (await run(home, ["restore"])).stdout
        .split("\n")
        .find((line) => line.startsWith(backup));
      expect(listed).toContain("holds more than the database now");
      expect((await run(home, ["restore", backup, "--yes"])).code).toBe(0);
      host = await started(home);
      await kill(host);
      expect(host.stderr()).not.toContain(LOST);
      expect(keepDailyOf(dataDir)).toBe(14);
    },
    process.platform === "win32" ? 240_000 : 120_000,
  );

  it("with only older backups, starts, says so in the log, and keeps the log it read", async () => {
    const home = await tempDir("eta-rollback-");
    const dataDir = await established(home, async (host) => {
      await backupNow(host);
    });
    let host = await started(home);
    await setKeepDaily(host, 14);
    await kill(host);
    damageLog(dataDir);

    host = await started(home);
    expect(host.stderr()).toContain(LOST);
    expect(logsKept(dataDir)).toHaveLength(1);
    await kill(host);
    host = await started(home);
    await kill(host);
    expect(host.stderr()).not.toContain(LOST);
  }, 120_000);

  it("on a new host that lost even its first mark, starts and says so", async () => {
    const home = await tempDir("eta-rollback-");
    let host = await started(home);
    await backupNow(host);
    await kill(host);
    damageLog(join(home, ".eta"));
    host = await started(home);
    await kill(host);
    expect(host.stderr()).toContain(LOST);
  }, 120_000);
});

describe("a database put back by hand or by an older build", () => {
  /** Puts `copy` in the database's place as a build without marks does: no new mark. */
  function putBack(dataDir: string, copy: string): void {
    copyFileSync(copy, databasePath(dataDir));
    for (const suffix of ["-wal", "-shm"])
      rmSync(`${databasePath(dataDir)}${suffix}`, { force: true });
  }

  it("without a mark of its own, is started on even when a backup holds more", async () => {
    const home = await tempDir("eta-rollback-");
    const dataDir = await established(home);
    const copy = join(home, "old.sqlite");
    copyFileSync(databasePath(dataDir), copy);
    const db = openDatabase(copy);
    db.run("DELETE FROM setting WHERE key = 'database.mark'");
    new SettingStore(db).set("backup.keepDaily", 3);
    db.close();
    await established(home, async (host) => {
      await backupNow(host);
    });
    putBack(dataDir, copy);

    const host = await started(home);
    await kill(host);
    expect(keepDailyOf(dataDir)).toBe(3);
  }, 120_000);

  it("with an older mark, stops, and is started on as it is with --keep-current", async () => {
    const home = await tempDir("eta-rollback-");
    const dataDir = await established(home);
    const copy = join(home, "old.sqlite");
    copyFileSync(databasePath(dataDir), copy);
    await established(home, async (host) => {
      await setKeepDaily(host, 14);
      await backupNow(host);
    });
    putBack(dataDir, copy);

    expect(await start(home)).toMatchObject({ code: DATABASE_EXIT });
    expect((await run(home, ["restore", "--keep-current", "--yes"])).code).toBe(
      0,
    );
    const host = await started(home);
    await kill(host);
    expect(host.stderr()).not.toContain(LOST);
    expect(keepDailyOf(dataDir)).not.toBe(14);
  }, 120_000);
});

describe("a database that lost nothing", () => {
  it("is started on after a kill, with what was written", async () => {
    const home = await tempDir("eta-rollback-");
    let host = await started(home);
    await setKeepDaily(host, 14);
    await kill(host);
    host = await started(home);
    await kill(host);
    expect(host.stderr()).not.toContain("lost what was written");
    expect(keepDailyOf(join(home, ".eta"))).toBe(14);
  }, 120_000);

  it("is started on after a reset and after the reset is undone", async () => {
    const dataDir = await tempDir("eta-rollback-");
    const said = vi.spyOn(console, "error");
    await (await testHost({ dataDir })).close();
    const archive = resetData(dataDir, { factory: false });
    expect(existsSync(join(dataDir, "database-mark.json"))).toBe(false);
    await (await testHost({ dataDir })).close();
    restoreReset(dataDir, archive.name);
    await (await testHost({ dataDir })).close();
    expect(
      JSON.parse(readFileSync(join(dataDir, "database-mark.json"), "utf8")),
    ).toMatchObject({ count: expect.any(Number) });
    expect(
      said.mock.calls.some((args) =>
        String(args[0]).includes("lost what was written"),
      ),
    ).toBe(false);
    said.mockRestore();
  });
});
