/** The `data` target: the database's backups, what a reset moved aside, and the data directory. */

export type BackupReason =
  | "upgrade"
  | "migration"
  | "daily"
  | "restore"
  | "manual";

export interface BackupView {
  /** Its file's name in `backups/`, which says what it is. */
  name: string;
  reason: BackupReason;
  /** Epoch milliseconds. */
  at: number;
  /** The host's version that made it. */
  version: string;
  /** The last migration it has; null when an older host made it. */
  migration: string | null;
  bytes: number;
  /** `ok`, or what is wrong with its file; null when an older host made it and none has read it. */
  check: string | null;
  /** When its file was last read and found as `check` says; absent from a host older than this. */
  checkedAt?: number | null;
  /** Whether what it sealed opens under this host's key; null when that is not known. */
  sameKey: boolean | null;
}

/** What `eta-host reset` moved aside, to be put back whole. */
export interface ResetView {
  name: string;
  at: number;
  /** The access token and `secret.key` went too. */
  factory: boolean;
  /** What it holds, as named in the data directory. */
  entries: string[];
}

/** The `backups` section, newest first. */
export interface DataBackups {
  backups: BackupView[];
  resets: ResetView[];
  /** The last daily backup that failed, until one succeeds; absent from a host older than this. */
  failed?: BackupFailure | null;
  /** The last copy to the `copyTo` folder that failed, until all are there. */
  copyFailed?: BackupFailure | null;
}

export interface BackupFailure {
  /** Epoch milliseconds. */
  at: number;
  /** The error as the host had it. */
  message: string;
}

/** The `settings` section: the daily backups. */
export interface BackupSettings {
  auto: boolean;
  keepDaily: number;
  /** What the daily backups may take together; null is no limit. */
  maxBytes: number | null;
  /**
   * A folder on the host's computer that also gets the daily backups and the ones the user made;
   * null is none. Absent from a host older than this.
   */
  copyTo?: string | null;
}

/** The `check` section. */
export interface DatabaseCheck {
  /** When `quick_check` last said the database is whole; null before the first time. */
  at: number | null;
  /** The migrations the database has that the host's build does not carry, when it has any. */
  ahead?: string[];
}

/** What `check` answers. */
export type CheckResult =
  | { ok: true; at: number }
  | { ok: false; result: string };

/** What `space` answers: the data directory, each entry at its top level. */
export interface DataSpace {
  /** When it was measured, epoch milliseconds. */
  at: number;
  /** Without the worktrees. */
  total: number;
  /** Biggest first; the worktrees have no size here (`DataWorktrees`). */
  entries: { name: string; bytes: number | null }[];
}

/** The tasks' checkouts, measured when asked. */
export interface DataWorktrees {
  at: number;
  total: number;
  /** One per task, biggest first. */
  entries: { name: string; bytes: number }[];
}

/** What the host keeps, by name. */
export type DataPlaceKey =
  | "data"
  | "database"
  | "logs"
  | "backups"
  | "worktrees";

/** Where the host keeps one of them, on the machine it runs on. */
export interface DataPlace {
  key: DataPlaceKey;
  path: string;
  kind: "folder" | "file";
}

/** What the page can do with the host stopped: put a backup or a reset back, or start over. */
export type MaintenanceAction =
  | { kind: "restore"; name: string }
  | { kind: "reset"; factory: boolean };

/** Where it is: stopping the host, doing it, starting the host again. */
export type MaintenancePhase = "stopping" | "working" | "starting";

/** The `maintenance` section: the last one, as the worker that did it wrote it. */
export interface MaintenanceStatus {
  id: string;
  action: MaintenanceAction;
  state: "running" | "done" | "failed";
  phase: MaintenancePhase;
  /** Why it failed; null when it did not. */
  error: string | null;
  startedAt: number;
  endedAt: number | null;
  /** What the command said. */
  output: string[];
}

export const DATA_ACTIONS = [
  "maintain",
  "backupNow",
  "delete",
  "setSettings",
  "space",
  "measureWorktrees",
  "stopWorktrees",
  "reveal",
  "check",
] as const;

export type DataAction = (typeof DATA_ACTIONS)[number];

export interface DataArgs {
  maintain: MaintenanceAction;
  backupNow: Record<string, never>;
  delete: { name: string };
  setSettings: Partial<BackupSettings>;
  space: Record<string, never>;
  measureWorktrees: Record<string, never>;
  stopWorktrees: Record<string, never>;
  reveal: { place: DataPlaceKey };
  check: Record<string, never>;
}

export interface DataResults {
  maintain: { id: string };
  backupNow: { name: string | null };
  delete: Record<string, never>;
  setSettings: BackupSettings;
  space: DataSpace;
  measureWorktrees: Record<string, never>;
  stopWorktrees: Record<string, never>;
  reveal: Record<string, never>;
  check: CheckResult;
}
