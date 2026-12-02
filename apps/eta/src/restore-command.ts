/* eslint-disable no-console -- a command line */
/** `eta-host restore`: list the database's backups, and put one back. */
import { parseArgs } from "node:util";
import { listBackups, restoreBackup } from "./backups";
import { parseFailure } from "./cli";
import { loadMigrations } from "./db";
import { openDiagnostics } from "./diagnostics/store";
import { findRunningHost } from "./running";
import { VERSION } from "./version";

const USAGE = `Usage: eta-host restore [--json]
       eta-host restore <backup> --yes

Without a backup, list the backups in ~/.eta/backups, newest first: when, why, which version made
it, how big, and whether it passed its check.

With one, put it back as the database. No host may be running on ~/.eta: stop the service or
quit the desktop app first. The database as it is now is kept as a backup of its own (restore-…),
or, when it cannot be read, moved to ~/.eta/backups/broken-<time>.sqlite. What was written after
the backup was made is not in it. Session files are not in the database: sessions newer than the
backup stay on disk but are not listed.

  --json   the list as JSON
  --yes    put the backup back; without it, only say what would happen`;

const OPTIONS = {
  json: { type: "boolean" },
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

  if (name === undefined) {
    const backups = listBackups(dataDir);
    if (values.json === true) console.log(JSON.stringify(backups));
    else if (backups.length === 0) console.log("No backups.");
    else
      for (const one of backups)
        console.log(
          `${one.name}  ${new Date(one.at).toISOString()}  ${one.reason}  ${one.version}  ${size(one.bytes)}  ${one.check ?? "not checked"}`,
        );
    return 0;
  }

  const backup = listBackups(dataDir).find((one) => one.name === name);
  if (backup === undefined) {
    console.error(
      `eta-host restore: there is no backup ${name}; \`eta-host restore\` lists them`,
    );
    return 1;
  }
  if (values.yes !== true) {
    console.log(
      `This puts back ${name}, made ${new Date(backup.at).toISOString()} by ${backup.version}. What was written since is not in it; the database as it is now is kept as a backup. Run again with --yes.`,
    );
    return 1;
  }
  const running = await (
    options.running ?? (() => findRunningHost({ dataDir }))
  )();
  if (running !== undefined) {
    console.error(
      "eta-host restore: a host is running on this data directory; stop it first",
    );
    return 1;
  }

  let done;
  try {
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
  const log = openDiagnostics(dataDir);
  log.log({
    level: "warn",
    source: "host",
    message: `the database was restored from ${name}`,
    attributes: {
      backup: name,
      ...(done.kept === undefined ? {} : { kept: done.kept.name }),
      ...(done.broken === undefined ? {} : { broken: done.broken }),
    },
  });
  log.close();
  return 0;
}
