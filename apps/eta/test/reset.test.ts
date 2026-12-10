/** Starting over: what a reset moves aside, what it leaves, and putting it back. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";
import { openDiagnostics } from "../src/diagnostics/store";
import { claimHostProfile } from "../src/host-profile";
import { listResets, resetData, restoreReset } from "../src/reset";
import { resetCommand } from "../src/reset-command";
import { restoreCommand } from "../src/restore-command";
import { tempDir } from "./support/host";

/** A data directory with something of each kind in it. */
async function filled(): Promise<string> {
  const dataDir = await tempDir("eta-reset-");
  claimHostProfile(dataDir);
  for (const [path, text] of [
    ["eta.sqlite", "database"],
    ["config.json", "{}"],
    ["sessions/s1/meta.json", "{}"],
    ["access-token", "token"],
    ["secret.key", "key"],
    ["backups/daily-20261201T000000Z-1.0.0.sqlite", "copy"],
    ["worktrees/p1/task-1/README", "work"],
  ] as const) {
    mkdirSync(join(dataDir, path, ".."), { recursive: true });
    writeFileSync(join(dataDir, path), text);
  }
  openDiagnostics(dataDir).close();
  return dataDir;
}

const has = (dataDir: string, path: string): boolean =>
  existsSync(join(dataDir, path));

describe("a reset", () => {
  it("adopts a migrated custom database and keeps its instance identity across a factory reset and restore", async () => {
    const dataDir = await tempDir("eta existing # profile ");
    const db = openDatabase(databasePath(dataDir));
    try {
      applyMigrations(db, loadMigrations());
    } finally {
      db.close();
    }
    const id = claimHostProfile(dataDir);
    const archived = resetData(dataDir, { factory: true });
    expect(existsSync(databasePath(dataDir))).toBe(false);
    expect(claimHostProfile(dataDir)).toBe(id);
    restoreReset(dataDir, archived.name);
    expect(existsSync(databasePath(dataDir))).toBe(true);
    expect(claimHostProfile(dataDir)).toBe(id);
    expect(claimHostProfile(await tempDir())).not.toBe(id);
  });

  it("of the data moves the content aside and keeps the pairing", async () => {
    const dataDir = await filled();
    const archive = resetData(dataDir, { factory: false });
    for (const gone of ["eta.sqlite", "config.json", "sessions"])
      expect(has(dataDir, gone)).toBe(false);
    for (const kept of [
      "access-token",
      "secret.key",
      "backups/daily-20261201T000000Z-1.0.0.sqlite",
      "logs.sqlite",
      "worktrees/p1/task-1/README",
    ])
      expect(has(dataDir, kept)).toBe(true);
    expect(readFileSync(join(archive.path, "eta.sqlite"), "utf8")).toBe(
      "database",
    );
    expect(listResets(dataDir)).toMatchObject([
      { name: archive.name, factory: false },
    ]);
  });

  it("to factory takes the pairing as well", async () => {
    const dataDir = await filled();
    const archive = resetData(dataDir, { factory: true });
    expect(has(dataDir, "access-token")).toBe(false);
    expect(has(dataDir, "secret.key")).toBe(false);
    expect(archive.name).toMatch(/^reset-\d{8}T\d{6}Z-factory$/);
  });

  it("is put back whole, and what was there goes aside the same way", async () => {
    const dataDir = await filled();
    const archive = resetData(dataDir, { factory: false });
    writeFileSync(join(dataDir, "eta.sqlite"), "new database");
    const { kept } = restoreReset(dataDir, archive.name);
    expect(readFileSync(join(dataDir, "eta.sqlite"), "utf8")).toBe("database");
    expect(has(dataDir, "sessions/s1/meta.json")).toBe(true);
    expect(has(dataDir, `backups/${archive.name}`)).toBe(false);
    expect(readFileSync(join(kept.path, "eta.sqlite"), "utf8")).toBe(
      "new database",
    );
  });
});

describe("from the command line", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const quiet = () => {
    const lines: string[] = [];
    const keep = (line: string) => {
      lines.push(line);
    };
    vi.spyOn(console, "log").mockImplementation(keep);
    vi.spyOn(console, "error").mockImplementation(keep);
    return lines;
  };
  const none = () => Promise.resolve(undefined);

  it("a reset needs --yes, and no host on the data", async () => {
    const dataDir = await filled();
    const lines = quiet();
    expect(await resetCommand([], { dataDir, running: none })).toBe(1);
    expect(
      await resetCommand(["--yes"], {
        dataDir,
        running: () => Promise.resolve({}),
      }),
    ).toBe(1);
    expect(has(dataDir, "eta.sqlite")).toBe(true);
    expect(lines.join("\n")).toContain("stop it first");
  });

  it("resets, and restore lists the archive and puts it back", async () => {
    const dataDir = await filled();
    const lines = quiet();
    expect(await resetCommand(["--yes"], { dataDir, running: none })).toBe(0);
    expect(has(dataDir, "eta.sqlite")).toBe(false);
    await restoreCommand(["--json"], { dataDir, running: none });
    const [archive] = (
      JSON.parse(lines.at(-1)!) as { resets: { name: string }[] }
    ).resets;
    expect(
      await restoreCommand([archive!.name, "--yes"], {
        dataDir,
        running: none,
      }),
    ).toBe(0);
    expect(readFileSync(join(dataDir, "eta.sqlite"), "utf8")).toBe("database");
  });
});
