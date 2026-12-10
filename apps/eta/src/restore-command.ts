/* eslint-disable no-console -- a command line */
import type { DatabaseMark } from "./database-mark";
/** `eta-host restore`: list the database's backups and the reset archives, and put one back. */
import { parseArgs } from "node:util";
import { Database } from "bun:sqlite";
import { listBackups, restoreBackup } from "./backups";
import { parseFailure } from "./cli";
import { holdsMore, markOf, stampPutBack } from "./database-mark";
import { databasePath, loadMigrations } from "./db";
import { openDiagnostics } from "./diagnostics/store";
import { claimHostProfile } from "./host-profile";
import { hostProgram } from "./program";
import { listResets, restoreReset } from "./reset";
import { findRunningHost } from "./running";
import { VERSION } from "./version";

const USAGE = `Usage: eta-host restore [--json]
       eta-host restore <backup> --yes
       eta-host restore --keep-current --yes

Without a backup, list the backups in the data directory, newest first: when, why, which version made
it, how big, whether it passed its check, what the database had been written up to, and whether it
holds more than the database now; then what \`eta-host reset\` moved aside.

With one, put it back as the database. No host may be running on this directory: stop the host or
quit the desktop app first. The database as it is now is kept as a backup of its own (restore-…),
or, when it cannot be read, moved to backups/broken-<time>.sqlite. What was written after
the backup was made is not in it. Session files are not in the database: sessions newer than the
backup stay on disk but are not listed.

A reset archive (reset-…) is put back whole; what is there now is moved aside the same way first.

  --json          the list as JSON: { backups, resets }
  --keep-current  after the database went back: start from it as it is, putting nothing back
  --yes           do it; without it, only say what would happen`;

/** The database's mark; undefined when it has none or does not open. */
function currentMark(dataDir: string): DatabaseMark | undefined {
  try {
    const db = new Database(databasePath(dataDir), { readonly: true });
    try {
      return markOf(db);
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
}

const OPTIONS = {
  json: { type: "boolean" },
  "keep-current": { type: "boolean" },
  yes: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

const size = (bytes: number): string =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.ceil(bytes / 1024)} KB`;

export interface RestoreCommandOptions {
  dataDir: string;
  /** The host on `dataDir`, if one runs; a test says. */
  running?: () => Promise<unknown>;
}

/** Runs the command; the exit code. */
export async function restoreCommand(
  args: string[],
  options: RestoreCommandOptions,
): Promise<number> {
  const { dataDir } = options;
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: OPTIONS,
      strict: true,
      allowPositionals: true,
    });
  } catch (error) {
    console.error(`eta-host restore: ${parseFailure(error)}\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.help === true) {
    console.log(USAGE);
    return 0;
  }
  const [name, ...extra] = positionals;
  if (extra.length > 0) {
    console.error(`eta-host restore: one backup at a time\n\n${USAGE}`);
    return 2;
  }

  if (values["keep-current"] === true) {
    if (name !== undefined) {
      console.error(
        `eta-host restore: a backup or --keep-current, not both\n\n${USAGE}`,
      );
      return 2;
    }
    return keepCurrent(dataDir, values.yes === true, options.running);
  }

  if (name === undefined) {
    const backups = listBackups(dataDir);
    const resets = listResets(dataDir);
    if (values.json === true) console.log(JSON.stringify({ backups, resets }));
    else if (backups.length + resets.length === 0) console.log("No backups.");
    else {
      const current = currentMark(dataDir);
      for (const one of backups)
        console.log(
          [
            one.name,
            new Date(one.at).toISOString(),
            one.reason,
            one.version,
            size(one.bytes),
            one.check ?? "not checked",
            ...(one.mark === null
              ? []
              : [`written up to ${new Date(one.mark.at).toISOString()}`]),
            ...(current !== undefined && holdsMore(one, current)
              ? ["holds more than the database now"]
              : []),
          ].join("  "),
        );
      for (const one of resets)
        console.log(
          `${one.name}  ${new Date(one.at).toISOString()}  ${one.factory ? "factory reset" : "reset"}  ${one.entries.length} items`,
        );
    }
    return 0;
  }

  const running = options.running ?? (() => findRunningHost({ dataDir }));
  if (name.startsWith("reset-")) {
    const archive = listResets(dataDir).find((one) => one.name === name);
    if (archive === undefined) {
      console.error(
        `eta-host restore: there is no reset ${name}; \`${hostProgram({ dataDir })} restore\` lists them`,
      );
      return 1;
    }
    if (values.yes !== true) {
      console.log(
        `This puts back what the reset at ${new Date(archive.at).toISOString()} moved aside; what is there now is moved aside first. Run again with --yes.`,
      );
      return 1;
    }
    if ((await running()) !== undefined) {
      console.error(
        "eta-host restore: a host is running on this data directory; stop it first",
      );
      return 1;
    }
    const { kept } = restoreReset(dataDir, name);
    console.log(`Restored ${name}. What was there is in ${kept.name}.`);
    logged(dataDir, `the data directory was restored from ${name}`, {
      reset: name,
      kept: kept.name,
    });
    return 0;
  }

  const backup = listBackups(dataDir).find((one) => one.name === name);
  if (backup === undefined) {
    console.error(
      `eta-host restore: there is no backup ${name}; \`${hostProgram({ dataDir })} restore\` lists them`,
    );
    return 1;
  }
  if (values.yes !== true) {
    console.log(
      `This puts back ${name}, made ${new Date(backup.at).toISOString()} by ${backup.version}. What was written since is not in it; the database as it is now is kept as a backup. Run again with --yes.`,
    );
    return 1;
  }
  if ((await running()) !== undefined) {
    console.error(
      "eta-host restore: a host is running on this data directory; stop it first",
    );
    return 1;
  }

  let done;
  try {
    claimHostProfile(dataDir);
    done = restoreBackup(dataDir, name, {
      version: VERSION,
      migrations: loadMigrations(),
    });
  } catch (error) {
    console.error(
      `eta-host restore: ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  }
  console.log(`Restored ${name}.`);
  if (done.kept !== undefined)
    console.log(`The database before is kept as ${done.kept.name}.`);
  if (done.broken !== undefined)
    console.log(
      `The database before could not be read; it was moved to ${done.broken}.`,
    );
  if (done.keyChanged)
    console.log(
      "The backup was made under another secret.key: sign-ins and headers it sealed do not open, and need to be set again.",
    );
  if (done.ahead)
    console.log(
      `The backup has migrations ${VERSION} does not carry: run the version that made it, ${backup.version}.`,
    );
  logged(dataDir, `the database was restored from ${name}`, {
    backup: name,
    ...(done.kept === undefined ? {} : { kept: done.kept.name }),
    ...(done.broken === undefined ? {} : { broken: done.broken }),
  });
  return 0;
}

/** A warning in the host's log: what was put back, for whoever reads it later. */
/** Start from the database as it is, after it went back: what it lost stays lost. */
async function keepCurrent(
  dataDir: string,
  yes: boolean,
  running: (() => Promise<unknown>) | undefined,
): Promise<number> {
  if (!yes) {
    console.log(
      "This keeps the database as it is, and the host starts from it; what it lost stays lost, and the backups stay. Run again with --yes.",
    );
    return 1;
  }
  if (
    (await (running ?? (() => findRunningHost({ dataDir })))()) !== undefined
  ) {
    console.error(
      "eta-host restore: a host is running on this data directory; stop it first",
    );
    return 1;
  }
  claimHostProfile(dataDir);
  stampPutBack(dataDir, listBackups(dataDir), Date.now());
  console.log("The database stays as it is; the host starts from it.");
  logged(dataDir, "the database was kept as it is after it went back", {});
  return 0;
}

export function logged(
  dataDir: string,
  message: string,
  attributes: Record<string, string>,
): void {
  const log = openDiagnostics(dataDir);
  log.log({ level: "warn", source: "host", message, attributes });
  log.close();
}
