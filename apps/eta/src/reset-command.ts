/* eslint-disable no-console -- a command line */
/** `eta-host reset`: start over, with what was there moved aside to be put back. */
import { parseArgs } from "node:util";
import { parseFailure } from "./cli";
import { hostProgram } from "./program";
import { resetData } from "./reset";
import { logged } from "./restore-command";
import { findRunningHost } from "./running";

const USAGE = `Usage: eta-host reset [--factory] --yes

Start over. What the reset takes is moved to backups/reset-<time>/ in the data directory, on the
same disk, so it takes no room. The restore command puts it back. Stop that host first.

It takes the database, config.json, sessions, agents, attachments, artifacts, plugins and routines;
machines added as daemons are in the database, so they are added again. The backups, the log, the
task worktrees, the programs, the access token and secret.key stay: phones and browsers keep
connecting with the same token.

  --factory   take the access token and secret.key too: phones and browsers need the new token,
              and sign-ins sealed under the key have to be made again
  --yes       do it; without it, only say what it would do`;

const OPTIONS = {
  factory: { type: "boolean" },
  yes: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

/** Runs the command; the exit code. */
export async function resetCommand(
  args: string[],
  options: { dataDir: string; running?: () => Promise<unknown> },
): Promise<number> {
  const { dataDir } = options;
  let parsed;
  try {
    parsed = parseArgs({ args, options: OPTIONS, strict: true });
  } catch (error) {
    console.error(`eta-host reset: ${parseFailure(error)}\n\n${USAGE}`);
    return 2;
  }
  const { values } = parsed;
  if (values.help === true) {
    console.log(USAGE);
    return 0;
  }
  const factory = values.factory === true;
  if (values.yes !== true) {
    console.log(
      `This moves ${factory ? "everything but the backups, the log, the worktrees and the programs" : "the data, but not the access token and secret.key,"} to ${dataDir}/backups/reset-<time>/. Run again with --yes.`,
    );
    return 1;
  }
  const running = options.running ?? (() => findRunningHost({ dataDir }));
  if ((await running()) !== undefined) {
    console.error(
      "eta-host reset: a host is running on this data directory; stop it first",
    );
    return 1;
  }
  let archive;
  try {
    archive = resetData(dataDir, { factory });
  } catch (error) {
    console.error(
      `eta-host reset: ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  }
  console.log(
    `Moved ${archive.entries.length} items to ${archive.path}. \`${hostProgram({ dataDir })} restore ${archive.name} --yes\` puts them back.`,
  );
  logged(
    dataDir,
    factory ? "the host was reset to factory" : "the host's data was reset",
    { reset: archive.name },
  );
  return 0;
}
