/**
 * The `data` plugin: the database's backups, what a reset moved aside, the daily backup settings,
 * and the data directory's space, for the settings page.
 *
 * The lists are read from `backups/` each time they are published, so a backup made from the
 * command line shows the next time anything changes. Putting a backup back or resetting stops the host
 * and starts it again, which a worker of its own does (`maintenance.ts`).
 */
import type {
  BackupSettings,
  BackupView,
  CheckResult,
  DataBackups,
  DatabaseCheck,
  DataPlace,
  DataSpace,
  DataWorktrees,
  MaintenanceAction,
  MaintenanceStatus,
} from "@eta/client-contracts";
import type { Database } from "bun:sqlite";
import type { SettingStore } from "./settings/store";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { inBackupThread } from "./backup-thread";
import {
  backupFailure,
  backupSettings,
  copyBackups,
  keyFingerprint,
  listBackups,
  removeBackup,
  setBackupSettings,
} from "./backups";
import { checkedAt, noteChecked } from "./database-failure";
import { loadMigrations, migrationsAhead } from "./db";
import { readMaintenance, startMaintenance } from "./maintenance";
import { placesOf, revealPlace } from "./places";
import { hostProgram } from "./program";
import { listResets, removeReset } from "./reset";
import { Args, productPlugin, publish } from "./wire";

export interface DataPluginDeps {
  dataDir: string;
  db: Database;
  settings: Pick<SettingStore, "get" | "set">;
  version: string;
  /** Hands a restore or reset to its worker; the id. A test stands in for it. */
  maintain?: (action: MaintenanceAction) => Promise<string>;
}

/** How far a long walk has got, and what stops it. */
interface Walk {
  files: number;
  signal?: AbortSignal;
}

/** The size of a file, or of a directory and everything in it; links are not followed. */
async function sizeOf(path: string, walk?: Walk): Promise<number> {
  walk?.signal?.throwIfAborted();
  const stat = await lstat(path).catch(() => undefined);
  if (stat === undefined) return 0;
  if (walk !== undefined) walk.files += 1;
  if (!stat.isDirectory()) return stat.size;
  const names = await readdir(path).catch(() => []);
  let total = 0;
  for (const name of names) total += await sizeOf(join(path, name), walk);
  return total;
}

/** The tasks' checkouts: on a busy machine millions of files, so walked only when asked. */
const WORKTREES = "worktrees";

/**
 * What the data directory holds, biggest first, in a few seconds: the worktrees are listed with
 * no size (`worktreesOf` walks them) and left out of the total.
 */
export async function spaceOf(dataDir: string): Promise<DataSpace> {
  const names = await readdir(dataDir).catch(() => []);
  const entries = await Promise.all(
    names.map(async (name) => ({
      name,
      bytes: name === WORKTREES ? null : await sizeOf(join(dataDir, name)),
    })),
  );
  entries.sort((a, b) => (b.bytes ?? -1) - (a.bytes ?? -1));
  return {
    at: Date.now(),
    total: entries.reduce((sum, { bytes }) => sum + (bytes ?? 0), 0),
    entries,
  };
}

/** Each task's checkout under `worktrees/<project>/<task>`, biggest first. */
async function worktreesOf(
  dataDir: string,
  walk: Walk,
): Promise<DataWorktrees> {
  const root = join(dataDir, WORKTREES);
  const entries: DataWorktrees["entries"] = [];
  for (const project of await readdir(root).catch(() => []))
    for (const task of await readdir(join(root, project)).catch(() => []))
      entries.push({
        name: task,
        bytes: await sizeOf(join(root, project, task), walk),
      });
  entries.sort((a, b) => b.bytes - a.bytes);
  return {
    at: Date.now(),
    total: entries.reduce((sum, { bytes }) => sum + bytes, 0),
    entries,
  };
}

function backupsOf(
  dataDir: string,
  settings: Pick<SettingStore, "get">,
): DataBackups {
  const key = keyFingerprint(dataDir);
  return {
    backups: listBackups(dataDir).map(
      ({
        path: _path,
        key: theirs,
        mark: _mark,
        sha256: _sha256,
        ...backup
      }): BackupView => ({
        ...backup,
        sameKey: key === null || theirs === null ? null : key === theirs,
      }),
    ),
    resets: listResets(dataDir).map(({ path: _path, ...reset }) => reset),
    failed: backupFailure(settings),
    copyFailed: backupFailure(settings, "copy"),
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
  const copyTo = args.nullableString("copyTo");
  if (copyTo !== undefined) change.copyTo = copyTo;
  return change;
}

export function dataPlugin(deps: DataPluginDeps, applied: () => void) {
  const { dataDir, db, settings, version } = deps;
  const program = hostProgram({ dataDir });
  return productPlugin(
    "data",
    ({ wire }) => {
      const changed = () => wire.pushNow("data");
      const ahead = migrationsAhead(db, loadMigrations());
      // Measuring walks the whole data directory, worktrees and all, so it is kept, and asked
      // for again only when someone does.
      let space: DataSpace | null = null;
      let measuring: Promise<DataSpace> | undefined;
      let worktrees: DataWorktrees | null = null;
      let walking: { walk: Walk; stop: AbortController } | undefined;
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
          backups: (): DataBackups => backupsOf(dataDir, settings),
          settings: (): BackupSettings => backupSettings(settings),
          check: (): DatabaseCheck => ({
            at: checkedAt(db) ?? null,
            ...(ahead.length === 0 ? {} : { ahead }),
          }),
          space: (): DataSpace | null => space,
          worktrees: (): DataWorktrees | null => worktrees,
          walking: (): { files: number } | null =>
            walking === undefined ? null : { files: walking.walk.files },
          program: (): string => program,
          places: (): DataPlace[] => placesOf(dataDir),
          maintenance: (): MaintenanceStatus | null =>
            readMaintenance(dataDir) ?? null,
        }),
        wire.handle("data", "maintain", async (call) => {
          const args = new Args(call);
          const kind = args.string("kind");
          const action: MaintenanceAction =
            kind === "restore"
              ? { kind, name: args.string("name") }
              : kind === "reset"
                ? { kind, factory: args.optionalBoolean("factory") === true }
                : (() => {
                    throw new Error(`data.maintain: there is no ${kind}`);
                  })();
          const id = await (
            deps.maintain ??
            ((wanted) => startMaintenance({ dataDir, action: wanted }))
          )(action);
          changed();
          return { result: { id } };
        }),
        wire.handle("data", "backupNow", async () => {
          const made = await inBackupThread({
            do: "backup",
            dataDir,
            reason: "manual",
            version,
            now: Date.now(),
          });
          // The copy read every page and passed its check: the database is whole as of now.
          if (made !== undefined) noteChecked(settings, Date.now());
          void copyBackups(dataDir, settings).then(changed);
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
          const next = setBackupSettings(
            settings,
            settingsOf(new Args(call)),
            dataDir,
          );
          void copyBackups(dataDir, settings).then(changed);
          changed();
          return { result: next };
        }),
        wire.handle("data", "space", async () => ({
          result: await measure(),
        })),
        wire.handle("data", "measureWorktrees", async () => {
          if (walking !== undefined) return { result: {} };
          const stop = new AbortController();
          walking = { walk: { files: 0, signal: stop.signal }, stop };
          // How far it has got, a few times a second while it walks.
          const progress = setInterval(changed, 500);
          try {
            worktrees = await worktreesOf(dataDir, walking.walk);
          } catch (error) {
            if (!stop.signal.aborted) throw error;
          } finally {
            clearInterval(progress);
            walking = undefined;
            changed();
          }
          return { result: {} };
        }),
        wire.handle("data", "reveal", async (call) => {
          await revealPlace(dataDir, new Args(call).string("place"));
          return { result: {} };
        }),
        wire.handle("data", "stopWorktrees", () => {
          walking?.stop.abort();
          return { result: {} };
        }),
        wire.handle(
          "data",
          "check",
          async (): Promise<{
            result: CheckResult;
          }> => {
            const now = Date.now();
            const said = await inBackupThread({ do: "check", dataDir, now });
            if (!said.ok) return { result: said };
            noteChecked(settings, now);
            changed();
            return { result: { ok: true, at: now } };
          },
        ),
      ];
      // A host started again by the worker comes up before the worker says it is done.
      const finishing = setInterval(() => {
        if (readMaintenance(dataDir)?.state === "running") return;
        clearInterval(finishing);
        changed();
      }, 500);
      return () => {
        clearInterval(finishing);
        for (const off of offs.splice(0)) off();
      };
    },
    applied,
  );
}
