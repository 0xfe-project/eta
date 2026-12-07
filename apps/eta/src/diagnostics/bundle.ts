/**
 * A diagnostics bundle: one JSON file with what it takes to tell what went wrong, for the user to
 * send where they choose. It is made the same way with the host up (`diagnostics.bundle`) and
 * down (`eta-host diagnose --bundle`), from the log, the data directory and the sessions.
 *
 * The user picks what goes in (`BundleChoice`). Picked unless they say otherwise: the build and
 * the system, the report and the log (scrubbed when it was written), the runs with their timings,
 * the database's migrations and last check, the backups, the data directory's space, the names of
 * the model services, on macOS the host's crash reports, and the session ids that tie them
 * together. What was said goes in only when picked: the sessions' titles, and the trajectory of a
 * chosen session. Never in it: the database, files and `config.json`'s values.
 *
 * Unless the user turns them off (`BundleChoice.redactions`), the trajectories are scrubbed of
 * keys and tokens as they are read, and the home directory is written `~`, so the user's name is
 * not in it.
 */
import type {
  BundleChoice,
  BundlePart,
  BundleRedaction,
  BundleSession,
  DiagnosticAttributes,
  LogEntry,
  RunTrace,
} from "@eta/client-contracts";
import type { DiagnosticsStore } from "./store";
import { Buffer } from "node:buffer";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import {
  BUNDLE_PARTS,
  BUNDLE_REDACTIONS,
  DEFAULT_BUNDLE_PARTS,
} from "@eta/client-contracts";
import { JOURNAL_FILE } from "@eta/server";
import { Database } from "bun:sqlite";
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
/** The runs a bundle times, newest first. */
const MAX_RUNS = 100;
/** The runs read to find the sessions they belong to. */
const MAX_LISTED_RUNS = 2000;
/** What the trajectories of one bundle take at most; the newest lines of each are kept. */
const MAX_TRAJECTORY_BYTES = 8 * 1024 * 1024;
/** How far back a bundle reaches when nobody chose. */
export const DEFAULT_BUNDLE_DAYS = 3;
/** A session's id names its directory: no separators, and not `.` or `..`. */
const SESSION_ID = /^[\w-][\w.-]{0,199}$/;
/** The keys a session's id can be under. */
const SESSION_KEYS = [
  "sessionId",
  "session.id",
  "session",
  "gen_ai.conversation.id",
];
const TITLE_KEY = "eta.session.title";
const NO_SESSION = "[session]";

export interface BundleInput {
  dataDir: string;
  store: DiagnosticsStore;
  /** The build and the system, as the report says them. */
  about: string[];
  now?: number;
  /** What goes in; the default parts of the last `DEFAULT_BUNDLE_DAYS` days when absent. */
  choice?: BundleChoice;
  /** Where macOS keeps crash reports; for a test. */
  crashReports?: string;
  platform?: NodeJS.Platform;
}

const journalPath = (dataDir: string, sessionId: string): string =>
  join(dataDir, "sessions", sessionId, JOURNAL_FILE);

/** The choice a call or a command line asked for, checked once, here. */
export function bundleChoiceOf(
  input: {
    parts?: string[];
    since?: number;
    sessions?: string[];
    redactions?: string[];
  },
  dataDir: string,
  now: number = Date.now(),
): BundleChoice {
  const parts = (input.parts ?? DEFAULT_BUNDLE_PARTS).map((part) => {
    const known = BUNDLE_PARTS.find((one) => one === part);
    if (known === undefined) throw new Error(`no such part: ${part}`);
    return known;
  });
  const redactions = (input.redactions ?? BUNDLE_REDACTIONS).map(
    (redaction) => {
      const known = BUNDLE_REDACTIONS.find((one) => one === redaction);
      if (known === undefined)
        throw new Error(`no such redaction: ${redaction}`);
      return known;
    },
  );
  const sessions = [...new Set(input.sessions ?? [])];
  for (const id of sessions)
    if (!SESSION_ID.test(id) || !existsSync(journalPath(dataDir, id)))
      throw new Error(`no such session: ${id}`);
  return {
    parts: [...new Set(parts)],
    since: input.since ?? now - DEFAULT_BUNDLE_DAYS * DAY_MS,
    sessions,
    redactions: [...new Set(redactions)],
  };
}

/** The migrations the database has, and when it last passed its check; read apart from the host. */
function databaseOf(dataDir: string): Record<string, unknown> {
  if (!existsSync(databasePath(dataDir))) return { exists: false };
  try {
    // Not read-only: that cannot open a database whose -shm is gone, as after a copy.
    const db = new Database(databasePath(dataDir), {
      readwrite: true,
      create: false,
    });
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
  since: number,
): { name: string; text: string }[] {
  if ((input.platform ?? process.platform) !== "darwin") return [];
  const dir =
    input.crashReports ??
    join(homedir(), "Library", "Logs", "DiagnosticReports");
  try {
    return readdirSync(dir)
      .filter((name) => name.startsWith("eta-host") && name.endsWith(".ips"))
      .map((name) => ({ name, at: statSync(join(dir, name)).mtimeMs }))
      .filter(({ at }) => at >= since)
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

/** The runs that started at or after `since`, newest first. */
function runsSince(
  store: DiagnosticsStore,
  since: number,
  max: number,
): RunTrace[] {
  const runs: RunTrace[] = [];
  for (let before: number | undefined; runs.length < max; ) {
    const page = store.runs({ limit: 200, before });
    runs.push(...page.runs.filter((run) => run.startedAt >= since));
    const last = page.runs.at(-1);
    if (!page.more || last === undefined || last.startedAt < since) break;
    before = last.id;
  }
  return runs.slice(0, max);
}

/** The sessions that ran from `since` on and still have a trajectory, the latest first. */
export function bundleSessions(
  store: DiagnosticsStore,
  dataDir: string,
  since: number,
): BundleSession[] {
  const sessions = new Map<string, BundleSession>();
  for (const run of runsSince(store, since, MAX_LISTED_RUNS)) {
    if (sessions.has(run.sessionId) || !SESSION_ID.test(run.sessionId))
      continue;
    try {
      const { size } = statSync(journalPath(dataDir, run.sessionId));
      sessions.set(run.sessionId, {
        sessionId: run.sessionId,
        title: run.title,
        lastRunAt: run.startedAt,
        bytes: size,
      });
    } catch {
      // Deleted since it ran: there is nothing of it to send.
    }
  }
  return [...sessions.values()];
}

/** Every string in a value, cleaned. */
function cleanStrings(
  value: unknown,
  clean: (text: string) => string,
): unknown {
  if (typeof value === "string") return clean(value);
  if (Array.isArray(value))
    return value.map((item) => cleanStrings(item, clean));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      cleanStrings(item, clean),
    ]),
  );
}

/**
 * A session's journal, an entry a line, with every string in it cleaned: the strings and not the
 * line, so a shape that runs past a value cannot break the JSON. The newest lines that fit in
 * `budget`; `cut` says how many older ones did not. A line still being written is left out.
 */
function trajectoryOf(
  dataDir: string,
  sessionId: string,
  clean: (text: string) => string,
  budget: number,
): { sessionId: string; cut: number; entries: unknown[]; bytes: number } {
  const lines = readFileSync(journalPath(dataDir, sessionId), "utf8")
    .split("\n")
    .filter((line) => line !== "");
  const entries: unknown[] = [];
  let bytes = 0;
  let index = lines.length - 1;
  for (; index >= 0; index -= 1) {
    const line = lines[index]!;
    const size = Buffer.byteLength(line);
    if (bytes + size > budget) break;
    try {
      entries.unshift(cleanStrings(JSON.parse(line), clean));
      bytes += size;
    } catch {
      // Half a line, from a session that was writing it.
    }
  }
  return { sessionId, cut: index + 1, entries, bytes };
}

/** The session an entry was written about, under the keys it has had. */
const sessionsIn = (attributes: DiagnosticAttributes): string[] =>
  SESSION_KEYS.flatMap((key) => {
    const value = attributes[key];
    return typeof value === "string" ? [value] : [];
  });

/** Attributes without the keys left out. */
const without = (
  attributes: DiagnosticAttributes,
  keys: readonly string[],
): DiagnosticAttributes =>
  Object.fromEntries(
    Object.entries(attributes).filter(([key]) => !keys.includes(key)),
  );

/** The bundle's file name and text. */
export async function diagnosticBundle(
  input: BundleInput,
): Promise<{ name: string; text: string }> {
  const { dataDir, store, about } = input;
  const now = input.now ?? Date.now();
  const choice = input.choice ?? bundleChoiceOf({}, dataDir, now);
  const has = (part: BundlePart): boolean => choice.parts.includes(part);
  const redacts = (redaction: BundleRedaction): boolean =>
    choice.redactions.includes(redaction);
  /** Keys that name a session or say what it was about, when those are not picked. */
  const hidden = [
    ...(has("sessionIds") ? [] : SESSION_KEYS),
    ...(has("titles") ? [] : [TITLE_KEY]),
  ];
  const entries: LogEntry[] = [];
  for (let before: number | undefined; entries.length < MAX_ENTRIES; ) {
    const page = store.logs({
      limit: 200,
      since: choice.since,
      ...(before === undefined ? {} : { before }),
    });
    entries.push(...page.entries);
    if (!page.more || page.entries.length === 0) break;
    before = page.entries.at(-1)!.id;
  }
  let budget = MAX_TRAJECTORY_BYTES;
  const trajectories = choice.sessions.map((sessionId) => {
    const { bytes, ...trajectory } = trajectoryOf(
      dataDir,
      sessionId,
      redacts("credentials") ? (text) => store.scrub(text) : (text) => text,
      budget,
    );
    budget -= bytes;
    return trajectory;
  });
  const bundle = {
    made: new Date(now).toISOString(),
    since: new Date(choice.since).toISOString(),
    parts: choice.parts,
    ...(has("system") ? { about, providers: providersOf(dataDir) } : {}),
    ...(has("log")
      ? {
          report: reportOf({ store, about: () => about }),
          log: entries.slice(0, MAX_ENTRIES).map((entry) => ({
            ...entry,
            attributes: without(entry.attributes, hidden),
          })),
        }
      : {}),
    ...(has("runs")
      ? {
          runs: runsSince(store, choice.since, MAX_RUNS).map(
            ({ title, sessionId, ...run }) => ({
              ...run,
              ...(has("sessionIds") ? { sessionId } : {}),
              ...(has("titles") ? { title } : {}),
              spans: store.trace(run.traceId).spans.map((span) => ({
                ...span,
                attributes: without(span.attributes, hidden),
              })),
            }),
          ),
        }
      : {}),
    ...(has("database")
      ? {
          database: databaseOf(dataDir),
          backups: listBackups(dataDir).map(
            ({ path: _path, ...backup }) => backup,
          ),
          resets: listResets(dataDir).map(({ path: _path, ...reset }) => reset),
          space: await spaceOf(dataDir),
        }
      : {}),
    ...(has("crashReports")
      ? { crashReports: crashReportsOf(input, choice.since) }
      : {}),
    ...(trajectories.length === 0 ? {} : { trajectories }),
  };
  const home = redacts("home") ? homedir() : "";
  // Without their ids the sessions are named nowhere, inside no text either: a report line has an
  // entry's attributes in it.
  const sessionIds = has("sessionIds")
    ? []
    : [
        ...new Set([
          ...runsSince(store, 0, MAX_LISTED_RUNS).map((run) => run.sessionId),
          ...entries.flatMap(({ attributes }) => sessionsIn(attributes)),
          ...choice.sessions,
        ]),
      ].filter((id) => id !== "");
  const text = JSON.stringify(
    bundle,
    (_key, value: unknown) => {
      if (typeof value !== "string") return value;
      let clean = home === "" ? value : value.split(home).join("~");
      for (const id of sessionIds) clean = clean.split(id).join(NO_SESSION);
      return clean;
    },
    2,
  );
  const stamp = new Date(now).toISOString().replace(/[-:]|\.\d+/g, "");
  return { name: `eta-diagnostics-${stamp}.json`, text: `${text}\n` };
}
