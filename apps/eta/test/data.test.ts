/** The `data` target: backups and reset archives, their settings, the space taken, a check. */
import type {
  BackupSettings,
  CheckResult,
  DataBackups,
  DatabaseCheck,
  DataPlace,
  DataSpace,
  DataWorktrees,
} from "@eta/client-contracts";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { databasePath, openDatabase } from "../src/db";
import { claimHostProfile } from "../src/host-profile";
import { revealCommand } from "../src/places";
import { resetData } from "../src/reset";
import { until } from "./support/client";
import { tempDir, testHost } from "./support/host";
import { world } from "./support/world";

async function data(options: Parameters<typeof world>[0] = {}) {
  const w = await world(options);
  w.client.subscribe("data");
  const section = <T>(name: string) => w.client.section<T>("data", name);
  await until(() => section<DataBackups>("backups") !== undefined);
  return { w, section, dataDir: w.host.dataDir };
}

describe("where the host keeps things", () => {
  it("is said in full paths", async () => {
    const { section, dataDir } = await data();
    await until(() => section<DataPlace[]>("places") !== undefined);
    expect(section<DataPlace[]>("places")).toEqual([
      { key: "data", path: dataDir, kind: "folder" },
      { key: "database", path: join(dataDir, "eta.sqlite"), kind: "file" },
      { key: "logs", path: join(dataDir, "logs.sqlite"), kind: "file" },
      { key: "backups", path: join(dataDir, "backups"), kind: "folder" },
      { key: "worktrees", path: join(dataDir, "worktrees"), kind: "folder" },
    ]);
  });

  it("opens only the places it names, never a path it is given", async () => {
    const { w } = await data();
    await expect(
      w.client.call("data", "reveal", { place: "/etc" }),
    ).rejects.toThrow("there is no place");
  });

  it("is shown by each desktop's file manager: a folder opened, a file selected", () => {
    const folder = { path: "/d/backups", kind: "folder" } as const;
    const file = { path: "/d/eta.sqlite", kind: "file" } as const;
    expect(revealCommand(folder, "darwin")).toEqual(["open", "/d/backups"]);
    expect(revealCommand(file, "darwin")).toEqual([
      "open",
      "-R",
      "/d/eta.sqlite",
    ]);
    expect(revealCommand(file, "win32")).toEqual([
      "explorer.exe",
      "/select,/d/eta.sqlite",
    ]);
    expect(revealCommand(file, "linux")).toEqual(["xdg-open", "/d"]);
  });
});

describe("over the wire", () => {
  it("makes a backup now, lists it, and deletes it", async () => {
    const { w, section } = await data();
    const { name } = (await w.client.call("data", "backupNow")) as {
      name: string;
    };
    await until(() =>
      section<DataBackups>("backups")!.backups.some((one) => one.name === name),
    );
    expect(section<DataBackups>("backups")!.backups[0]).toMatchObject({
      name,
      reason: "manual",
      check: "ok",
      sameKey: true,
    });
    await w.client.call("data", "delete", { name });
    await until(() => section<DataBackups>("backups")!.backups.length === 0);
  });

  it("counts a backup that passed its check as a check of the database", async () => {
    const { w, section } = await data();
    await until(() => section<DatabaseCheck>("check") !== undefined);
    const before = Date.now();
    await w.client.call("data", "backupNow");
    await until(() => (section<DatabaseCheck>("check")!.at ?? 0) >= before);
  });

  it("lists what a reset moved aside, and deletes it for good", async () => {
    const { w, section, dataDir } = await data();
    // As \`eta-host reset\` leaves one, while no host ran.
    const elsewhere = await tempDir("eta-reset-");
    claimHostProfile(elsewhere);
    writeFileSync(join(elsewhere, "config.json"), "{}");
    const moved = resetData(elsewhere, { factory: false });
    const here = { name: moved.name };
    mkdirSync(join(dataDir, "backups"), { recursive: true });
    renameSync(moved.path, join(dataDir, "backups", moved.name));
    await w.client.call("data", "backupNow");
    await until(
      () => section<DataBackups>("backups")!.resets[0]?.name === here.name,
    );
    await w.client.call("data", "delete", { name: here.name });
    await until(() => section<DataBackups>("backups")!.resets.length === 0);
  });

  it("changes the daily backup settings, and refuses what is not one", async () => {
    const { w, section } = await data();
    expect(section<BackupSettings>("settings")).toEqual({
      auto: true,
      keepDaily: 7,
      maxBytes: 1024 * 1024 * 1024,
      copyTo: null,
    });
    await w.client.call("data", "setSettings", {
      auto: false,
      keepDaily: 14,
      maxBytes: null,
    });
    await until(() => section<BackupSettings>("settings")!.auto === false);
    expect(section<BackupSettings>("settings")).toEqual({
      auto: false,
      keepDaily: 14,
      maxBytes: null,
      copyTo: null,
    });
    await expect(
      w.client.call("data", "setSettings", { keepDaily: 0 }),
    ).rejects.toThrow("invalid_setting: keepDaily");
  });

  it("says what the data directory holds at once, and the tasks' checkouts when asked", async () => {
    const { w, section, dataDir } = await data();
    mkdirSync(join(dataDir, "worktrees", "p1", "task-7"), { recursive: true });
    writeFileSync(
      join(dataDir, "worktrees", "p1", "task-7", "big.txt"),
      "x".repeat(4096),
    );
    const space = (await w.client.call("data", "space")) as DataSpace;
    expect(space.entries.map(({ name }) => name)).toContain("eta.sqlite");
    expect(space.entries.find(({ name }) => name === "worktrees")!.bytes).toBe(
      null,
    );
    expect(space.total).toBe(
      space.entries.reduce((sum, { bytes }) => sum + (bytes ?? 0), 0),
    );

    await w.client.call("data", "measureWorktrees");
    await until(() => section<DataWorktrees>("worktrees") !== null);
    expect(section<DataWorktrees>("worktrees")!.entries).toEqual([
      { name: "task-7", bytes: expect.any(Number) },
    ]);
    expect(section<DataWorktrees>("worktrees")!.total).toBeGreaterThanOrEqual(
      4096,
    );
  });

  it("checks the database when asked, and says when", async () => {
    const { w, section } = await data();
    expect(section<DatabaseCheck>("check")).toEqual({ at: null });
    const result = (await w.client.call("data", "check")) as CheckResult;
    expect(result.ok).toBe(true);
    await until(() => section<DatabaseCheck>("check")!.at !== null);
  });

  it("runs on a database another build wrote, and says which migrations it does not carry", async () => {
    const dataDir = await tempDir("eta-ahead-");
    await (await testHost({ dataDir })).close();
    const db = openDatabase(databasePath(dataDir));
    db.query("INSERT INTO eta_migrations (id, applied_at) VALUES (?, ?)").run(
      "9999-from-another-build",
      new Date().toISOString(),
    );
    db.close();
    const warned: string[] = [];
    const { section } = await data({
      dataDir,
      warn: (message) => warned.push(message),
    });
    await until(() => section<DatabaseCheck>("check") !== undefined);
    expect(section<DatabaseCheck>("check")!.ahead).toEqual([
      "9999-from-another-build",
    ]);
    expect(warned.join("\n")).toContain("9999-from-another-build");
  });
});
