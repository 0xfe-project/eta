/* eslint-disable no-console -- a command line */
/** `eta-host diagnose --bundle`: the diagnostics bundle, with or without a host running. */
import { writeFileSync } from "node:fs";
import { arch, platform, release } from "node:os";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { parseFailure } from "./cli";
import { diagnosticBundle } from "./diagnostics/bundle";
import { openDiagnostics } from "./diagnostics/store";
import { claimHostProfile } from "./host-profile";
import { VERSION_LINE } from "./version";

const USAGE = `Usage: eta-host diagnose --bundle [file]

Write a diagnostics bundle: one JSON file with the build and the system, the log's newest entries,
failed runs, the database's migrations and last check, the backups, the space the data directory
takes, the names of the model services and, on macOS, the host's crash reports. Not the database,
conversations, files, keys or tokens; the home directory is written ~. It works whether a host
runs or not, and is sent nowhere: the file is for you to send.

  --bundle [file]   where to write it; eta-diagnostics-<time>.json here by default`;

const OPTIONS = {
  bundle: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

/** Runs the command; the exit code. */
export async function diagnoseCommand(
  args: string[],
  options: { dataDir: string; cwd?: string },
): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: OPTIONS,
      strict: true,
      allowPositionals: true,
    });
  } catch (error) {
    console.error(`eta-host diagnose: ${parseFailure(error)}\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (
    values.help === true ||
    values.bundle !== true ||
    positionals.length > 1
  ) {
    console.log(USAGE);
    return values.help === true ? 0 : 2;
  }
  claimHostProfile(options.dataDir);
  const store = openDiagnostics(options.dataDir);
  try {
    const bundle = await diagnosticBundle({
      dataDir: options.dataDir,
      store,
      about: [
        VERSION_LINE,
        `${platform()} ${release()} ${arch()}, Bun ${Bun.version}`,
      ],
    });
    const path = resolve(options.cwd ?? ".", positionals[0] ?? bundle.name);
    try {
      writeFileSync(path, bundle.text, { mode: 0o600 });
    } catch (error) {
      // One line: the desktop app shows the last of stderr as the reason.
      console.error(
        `eta-host diagnose: could not write ${path}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return 1;
    }
    console.log(`Wrote ${path}.`);
    return 0;
  } finally {
    store.close();
  }
}
