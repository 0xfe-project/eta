/* eslint-disable no-console -- a command line */
import type { Database } from "bun:sqlite";
/** `eta-host diagnose --bundle`: the diagnostics bundle, with or without a host running. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { arch, platform, release } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  BUNDLE_PARTS,
  BUNDLE_REDACTIONS,
  DEFAULT_BUNDLE_PARTS,
} from "@eta/client-contracts";
import { parseFailure } from "./cli";
import { EncryptedCredentialTable } from "./credentials/table";
import { databasePath, openToRead } from "./db";
import {
  bundleChoiceOf,
  DEFAULT_BUNDLE_DAYS,
  diagnosticBundle,
} from "./diagnostics/bundle";
import {
  configSecrets,
  hostSecrets,
  savedPluginSecrets,
} from "./diagnostics/secrets";
import { openDiagnostics } from "./diagnostics/store";
import { loadSecretKey } from "./secret";
import { VERSION_LINE } from "./version";

const USAGE = `Usage: eta-host diagnose --bundle [file] [options]

Write a diagnostics bundle: one JSON file to send when something went wrong. It works whether a
host runs or not, and is sent nowhere: the file is for you to send. The database, files and
config.json's values are never in it.

  --bundle [file]      where to write it; eta-diagnostics-<time>.json here by default
  --parts <list>       what goes in, separated by commas; ${DEFAULT_BUNDLE_PARTS.join(",")} by default
                       system        the build, the system and the model services' names
                       log           the report and the log, scrubbed of credentials
                       runs          the runs with their timings, token counts and cache use
                       database      migrations, last check, backups and the space taken
                       crashReports  on macOS, the host's crash reports
                       sessionIds    the ids that tie entries and runs to their session
                       titles        the sessions' titles, which can be what was said
  --days <n>           the log, runs and crash reports of the last n days; ${DEFAULT_BUNDLE_DAYS} by default
  --session <id>       also the trajectory of this session: what was said, the tool calls and
                       what they answered; repeat for more
  --keep-credentials   leave the keys and tokens in the trajectories as they are; they are
                       written [redacted] by default
  --keep-home          leave the home directory as it is; it is written ~ by default`;

const DAY_MS = 24 * 60 * 60 * 1000;

const OPTIONS = {
  bundle: { type: "boolean" },
  parts: { type: "string" },
  days: { type: "string" },
  session: { type: "string", multiple: true },
  "keep-credentials": { type: "boolean" },
  "keep-home": { type: "boolean" },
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
  const days = values.days === undefined ? undefined : Number(values.days);
  let choice;
  try {
    if (days !== undefined && !(days > 0))
      throw new Error(`--days needs a number of days above 0`);
    choice = bundleChoiceOf(
      {
        ...(values.parts === undefined
          ? {}
          : { parts: values.parts.split(",").map((part) => part.trim()) }),
        ...(days === undefined ? {} : { since: Date.now() - days * DAY_MS }),
        ...(values.session === undefined ? {} : { sessions: values.session }),
        redactions: BUNDLE_REDACTIONS.filter(
          (redaction) =>
            values[
              redaction === "credentials" ? "keep-credentials" : "keep-home"
            ] !== true,
        ),
      },
      options.dataDir,
    );
  } catch (error) {
    console.error(
      `eta-host diagnose: ${error instanceof Error ? error.message : String(error)} (parts: ${BUNDLE_PARTS.join(", ")})`,
    );
    return 2;
  }
  const store = openDiagnostics(options.dataDir);
  const secrets = offlineSecrets(options.dataDir);
  store.setSecrets(() => secrets);
  try {
    const bundle = await diagnosticBundle({
      dataDir: options.dataDir,
      store,
      choice,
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

/**
 * The secrets a host would scrub, read without one: the model services' keys, the credentials
 * sealed in the database, the plugins' saved secrets, and the access token. Nothing is made:
 * without `secret.key` nothing sealed can be read, and none is written. A database that cannot be
 * read leaves the model services' keys and the shapes of credentials, and says so.
 */
function offlineSecrets(dataDir: string): string[] {
  const tokenPath = join(dataDir, "access-token");
  const token = existsSync(tokenPath)
    ? [readFileSync(tokenPath, "utf8").trim()]
    : [];
  const configPath = join(dataDir, "config.json");
  if (
    !existsSync(databasePath(dataDir)) ||
    !existsSync(join(dataDir, "secret.key"))
  )
    return [...token, ...configSecrets(configPath)];
  let db: Database | undefined;
  try {
    db = openToRead(databasePath(dataDir));
    const key = loadSecretKey(dataDir);
    return [
      ...token,
      ...savedPluginSecrets(db, key),
      ...hostSecrets(new EncryptedCredentialTable(db, key), configPath)(),
    ];
  } catch (error) {
    console.error(
      `eta-host diagnose: the sealed credentials and the plugins' secrets could not be read (${error instanceof Error ? error.message : String(error)}); the model services' keys and the shapes of credentials are still taken out`,
    );
    return [...token, ...configSecrets(configPath)];
  } finally {
    db?.close();
  }
}
