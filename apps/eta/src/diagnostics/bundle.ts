/**
 * A diagnostics bundle: one JSON file with what it takes to tell what went wrong, for the user to
 * send where they choose. It is made the same way with the host up (`diagnostics.bundle`) and
 * down (`eta-host diagnose --bundle`), from the log and the data directory.
 *
 * In it: the build and the system, the report, the log's newest entries (scrubbed when they were
 * written), failed runs, the database's migrations and last check, the backups, the data
 * directory's space, the names of the model services, and on macOS the host's crash reports. Not
 * in it: the database, conversations, files, `config.json`'s values, keys and tokens. The home
 * directory is written `~`, so the user's name is not.
 */
import type { Platform } from "node:process";
import type { LogEntry } from "@eta/client-contracts";
import type { DiagnosticsStore } from "./store";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { Database } from "xmas:sqlite";
import { listBackups } from "../backups";
import { spaceOf } from "../data-plugin";
import { markOf, readMarkFile } from "../database-mark";
import { databasePath } from "../db";
import { listResets } from "../reset";
import { reportOf } from "./plugin";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Enough of the log to read around a problem, small enough to send. */
const MAX_ENTRIES = 2000;
const MAX_CRASH_REPORTS = 5;

export interface BundleInput {
  dataDir: string;
  store: DiagnosticsStore;
  /** The build and the system, as the report says them. */
  about: string[];
  now?: number;
  /** Where macOS keeps crash reports; for a test. */
  crashReports?: string;
  platform?: Platform;
}

/** The migrations the database has, and when it last passed its check; read apart from the host. */
function databaseOf(dataDir: string): Record<string, unknown> {
  if (!existsSync(databasePath(dataDir))) return { exists: false };
  try {
    const db = new Database(databasePath(dataDir), { readonly: true });
    try {
      db.run("PRAGMA busy_timeout = 2000");
      const migrations = db
        .query<{ id: string }, []>("SELECT id FROM eta_migrations ORDER BY id")
        .all()
        .map((row) => row.id);
      const checked = db
        .query<{ value: string }, []>(
          "SELECT value FROM setting WHERE key = 'database.checkedAt'",
        )
        .get();
      return {
        exists: true,
        migrations: migrations.length,
        lastMigration: migrations.at(-1) ?? null,
        checkedAt: checked === null ? null : Number(JSON.parse(checked.value)),
        mark: markOf(db) ?? null,
        markBeside: readMarkFile(dataDir) ?? null,
      };
    } finally {
      db.close();
    }
  } catch (error) {
    return {
      exists: true,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** The model services in `config.json`, by name only. */
function providersOf(dataDir: string): string[] {
  try {
    const config = JSON.parse(
      readFileSync(join(dataDir, "config.json"), "utf8"),
    ) as { providers?: { id?: unknown }[] };
    return (config.providers ?? []).flatMap(({ id }) =>
      typeof id === "string" ? [id] : [],
    );
  } catch {
    return [];
  }
}

function crashReportsOf(
  input: BundleInput,
  now: number,
): { name: string; text: string }[] {
  if ((input.platform ?? process.platform) !== "darwin") return [];
  const dir =
    input.crashReports ??
    join(homedir(), "Library", "Logs", "DiagnosticReports");
  try {
    return readdirSync(dir)
      .filter((name) => name.startsWith("eta-host") && name.endsWith(".ips"))
      .map((name) => ({ name, at: statSync(join(dir, name)).mtimeMs }))
      .filter(({ at }) => at >= now - 14 * DAY_MS)
      .sort((a, b) => b.at - a.at)
      .slice(0, MAX_CRASH_REPORTS)
      .map(({ name }) => ({
        name,
        text: readFileSync(join(dir, name), "utf8"),
      }));
  } catch {
    return [];
  }
}

/** The bundle's file name and text. */
export async function diagnosticBundle(
  input: BundleInput,
): Promise<{ name: string; text: string }> {
  const { dataDir, store, about } = input;
  const now = input.now ?? Date.now();
  const entries: LogEntry[] = [];
  for (let before: number | undefined; entries.length < MAX_ENTRIES;) {
    const page = store.logs({
      limit: 200,
      ...(before === undefined ? {} : { before }),
    });
    entries.push(...page.entries);
    if (!page.more || page.entries.length === 0) break;
    before = page.entries.at(-1)!.id;
  }
  const bundle = {
    made: new Date(now).toISOString(),
    about,
    report: reportOf({ store, about: () => about }),
    database: databaseOf(dataDir),
    backups: listBackups(dataDir).map(({ path: _path, ...backup }) => backup),
    resets: listResets(dataDir).map(({ path: _path, ...reset }) => reset),
    space: await spaceOf(dataDir),
    providers: providersOf(dataDir),
    failedRuns: store
      .runs({ limit: 200 })
      .runs.filter((run) => run.status !== "completed" || run.toolErrors > 0)
      // A conversation's title can be its first words, and the bundle holds none of what was said.
      .map(({ title: _title, ...run }) => run),
    log: entries.slice(0, MAX_ENTRIES),
    crashReports: crashReportsOf(input, now),
  };
  const home = homedir();
  const text = JSON.stringify(
    bundle,
    (_key, value: unknown) =>
      typeof value === "string" && home !== ""
        ? value.split(home).join("~")
        : value,
    2,
  );
  const stamp = new Date(now).toISOString().replace(/[-:]|\.\d+/g, "");
  return { name: `eta-diagnostics-${stamp}.json`, text: `${text}\n` };
}
