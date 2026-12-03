/**
 * The `data` plugin: the database's backups, what a reset moved aside, the daily backup settings,
 * and the data directory's space, for the settings page.
 *
 * The lists are read from `backups/` each time they are published, so a backup made from the
 * command line shows the next time anything changes. Putting a backup back stops the host, so it
 * is the command line's (`eta-host restore`).
 */
import type {
  BackupSettings,
  BackupView,
  CheckResult,
  DataBackups,
  DatabaseCheck,
  DataSpace,
} from "@eta/client-contracts";
import type { Database } from "bun:sqlite";
import type { SettingStore } from "./settings/store";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  backupDatabase,
  backupSettings,
  keyFingerprint,
  listBackups,
  removeBackup,
  setBackupSettings,
} from "./backups";
import { checkDatabaseIfDue, checkedAt, noteChecked } from "./database-failure";
import { hostProgram } from "./program";
import { listResets, removeReset } from "./reset";
import { Args, productPlugin, publish } from "./wire";

export interface DataPluginDeps {
  dataDir: string;
  db: Database;
  settings: Pick<SettingStore, "get" | "set">;
  version: string;
}

/** The size of a file, or of a directory and everything in it; links are not followed. */
async function sizeOf(path: string): Promise<number> {
  const stat = await lstat(path).catch(() => undefined);
  if (stat === undefined) return 0;
  if (!stat.isDirectory()) return stat.size;
  const names = await readdir(path).catch(() => []);
  let total = 0;
  for (const name of names) total += await sizeOf(join(path, name));
  return total;
}

export async function spaceOf(dataDir: string): Promise<DataSpace> {
  const names = await readdir(dataDir).catch(() => []);
  const entries = await Promise.all(
    names.map(async (name) => ({
      name,
      bytes: await sizeOf(join(dataDir, name)),
    })),
  );
  entries.sort((a, b) => b.bytes - a.bytes);
  return {
    at: Date.now(),
    total: entries.reduce((sum, { bytes }) => sum + bytes, 0),
    entries,
  };
}

function backupsOf(dataDir: string): DataBackups {
  const key = keyFingerprint(dataDir);
  return {
    backups: listBackups(dataDir).map(
      ({ path: _path, key: theirs, mark: _mark, ...backup }): BackupView => ({
        ...backup,
        sameKey: key === null || theirs === null ? null : key === theirs,
      }),
    ),
    resets: listResets(dataDir).map(({ path: _path, ...reset }) => reset),
  };
}

function settingsOf(args: Args): Partial<BackupSettings> {
  const change: Partial<BackupSettings> = {};
  const auto = args.optionalBoolean("auto");
  if (auto !== undefined) change.auto = auto;
  const keepDaily = args.optionalInteger("keepDaily");
  if (keepDaily !== undefined) change.keepDaily = keepDaily;
  const maxBytes = args.nullableInteger("maxBytes");
  if (maxBytes !== undefined) change.maxBytes = maxBytes;
  return change;
}

export function dataPlugin(deps: DataPluginDeps, applied: () => void) {
  const { dataDir, db, settings, version } = deps;
  const program = hostProgram();
  return productPlugin(
    "data",
    ({ wire }) => {
      const changed = () => wire.pushNow("data");
      // Measuring walks the whole data directory, worktrees and all, so it is kept, and asked
      // for again only when someone does.
      let space: DataSpace | null = null;
      let measuring: Promise<DataSpace> | undefined;
      const measure = (): Promise<DataSpace> =>
        (measuring ??= spaceOf(dataDir)
          .then((measured) => {
            space = measured;
            changed();
            return measured;
          })
          .finally(() => {
            measuring = undefined;
          }));
      const offs = [
        publish(wire, "data", {
          backups: (): DataBackups => backupsOf(dataDir),
          settings: (): BackupSettings => backupSettings(settings),
          check: (): DatabaseCheck => ({ at: checkedAt(db) ?? null }),
          space: (): DataSpace | null => space,
          program: (): string => program,
        }),
        wire.handle("data", "backupNow", () => {
          const made = backupDatabase(dataDir, "manual", version);
          changed();
          return { result: { name: made?.name ?? null } };
        }),
        wire.handle("data", "delete", (call) => {
          const name = new Args(call).string("name");
          const backup = listBackups(dataDir).find((one) => one.name === name);
          const reset = listResets(dataDir).find((one) => one.name === name);
          if (backup !== undefined) removeBackup(backup.path);
          else if (reset !== undefined) removeReset(reset.path);
          else throw new Error(`data.delete: there is no backup ${name}`);
          changed();
          return { result: {} };
        }),
        wire.handle("data", "setSettings", (call) => {
          const next = setBackupSettings(settings, settingsOf(new Args(call)));
          changed();
          return { result: next };
        }),
        wire.handle("data", "space", async () => ({
          result: await measure(),
        })),
        wire.handle("data", "check", (): { result: CheckResult } => {
          const now = Date.now();
          try {
            checkDatabaseIfDue(db, { force: true, now });
          } catch (error) {
            return {
              result: {
                ok: false,
                result: error instanceof Error ? error.message : String(error),
              },
            };
          }
          noteChecked(settings, now);
          changed();
          return { result: { ok: true, at: now } };
        }),
      ];
      return () => {
        for (const off of offs.splice(0)) off();
      };
    },
    applied,
  );
}
