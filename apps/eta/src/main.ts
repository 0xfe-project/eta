/**
 * The entry point: start the host, or register it as the user's service.
 *
 *   eta-host --version                 the version and commit it was built from, and nothing else
 *   eta-host install-service [flags]   run with these flags at login (systemd user unit, launchd
 *                                       agent) or boot (Windows service), and now; again replaces
 *                                       the flags and restarts
 *   eta-host uninstall-service
 *   eta-host upgrade [version]         replace this file with a release (`upgrade/command.ts`)
 *   eta-host running                   the host already serving ~/.eta, as one line of JSON, or
 *                                      `null` (`running.ts`): what the desktop app asks first
 *   eta-host --help                    the usage; a flag it does not know gets it too, on stderr
 *
 *   bun apps/eta/src/main.ts [--port 8787] [--host 127.0.0.1]
 *                            [--web-dir <built web>] [--token-file <path>]
 *                            [--allow-origin <origin>]... [--no-llm]
 *                            [--public-url <the address the browser uses>]
 *                            [--no-web] [--searxng-url <a SearXNG of your own>]
 *
 * A thin shell around `startHost`: flags, a startup summary on one line, and a signal handler.
 * Everything the host serves lives behind the one port; `--web-dir` adds the page, and a host
 * that listens beyond loopback (or is given a `--token-file`) asks for a token first.
 * `--host tailscale` listens on this computer's tailnet address, which is how the other computers
 * of the tailnet reach it (and the address they are told to dial when added as machines).
 *
 * A compiled host serves the page it carries (`resources.ts`) unless told another `--web-dir`.
 *
 * Eta-owned files share one root. Selecting another root never changes the home of Git or agents.
 */
import type { HostTunnelOption } from "./host";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { installedEnv } from "@eta/daemon";
import { runMcpBridge } from "@eta/runtime-oar";
import { parseFailure, RUN_OPTIONS, USAGE } from "./cli";
import { resolveDataDir } from "./data-dir";
import {
  DATABASE_EXIT,
  databaseFailure,
  failureHint,
} from "./database-failure";
import { RESTART_EXIT, serveDatabaseFailure } from "./database-stopped";
import { loadMigrations } from "./db";
import { diagnoseCommand } from "./diagnose-command";
import { captureConsole } from "./diagnostics/console";
import { crashReportOf } from "./diagnostics/crash-report";
import { startPulse } from "./diagnostics/pulse";
import { openDiagnostics } from "./diagnostics/store";
import { startHost } from "./host";
import { claimHostProfile } from "./host-profile";
import { Tailscale } from "./machines/tailscale";
import { keepForRestart, maintainCommand } from "./maintenance";
import { hostArgv, hostProgram } from "./program";
import { resetCommand } from "./reset-command";
import { COMPILED, embeddedFiles } from "./resources";
import { restoreCommand } from "./restore-command";
import { findRunningHost, recordRunning } from "./running";
import { listenForStop } from "./stop";
import { upgradeCommand } from "./upgrade/command";
import { takeDesktopShell } from "./upgrade/desktop";
import {
  checkAmbientServiceRoot,
  HOST_UNIT,
  hostManager,
  ownsHostUnit,
  runByInstalledService,
} from "./upgrade/service";
import { VERSION, VERSION_JSON, VERSION_LINE } from "./version";
import { webFetchCommand } from "./web/command";

// Capture and scrub before any subcommand or helper can spawn a child process.
const envTunnelToken = process.env.ETA_TUNNEL_TOKEN;
delete process.env.ETA_TUNNEL_TOKEN;
// A start the page asks for (`maintenance.ts`) has it again.
keepForRestart("ETA_TUNNEL_TOKEN", envTunnelToken);

// Keep the selector absolute in argv (for a restart) and the environment (for children
// with another cwd). It precedes all run flags and subcommands.
const args = process.argv.slice(2);
const hasSelector = args[0] === "--data-dir";
if (hasSelector && (args[1] === undefined || args[1].startsWith("--"))) {
  console.error("eta-host: --data-dir needs a directory");
  process.exit(2);
}
let dataDir: string;
try {
  dataDir = resolveDataDir(hasSelector ? args[1] : process.env.ETA_DATA_DIR);
} catch (error) {
  console.error(`eta-host: ${parseFailure(error)}`);
  process.exit(2);
}
if (hasSelector) {
  process.argv[3] = dataDir;
  args.splice(0, 2);
}
// Detached managers may themselves inherit ETA_DATA_DIR. Always hand on the root
// selected here, even when this invocation selected the default implicitly.
process.env.ETA_DATA_DIR = dataDir;
const [command, ...rest] = args;
if (command === "mcp-bridge") {
  const controller = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.on(signal, () => controller.abort(signal));
  process.exit(await runMcpBridge({ args: rest, signal: controller.signal }));
}

// One page as web_fetch reads it, for checking a build (`web/command.ts`). Not in the usage.
if (command === "web-fetch") process.exit(await webFetchCommand(rest));

// Before anything can start a process that would inherit it.
takeDesktopShell(process.env, args.includes("--desktop-owned"));

if (command === "upgrade") process.exit(await upgradeCommand(rest, dataDir));
if (command === "restore")
  process.exit(await restoreCommand(rest, { dataDir }));
if (command === "reset") process.exit(await resetCommand(rest, { dataDir }));
if (command === "diagnose")
  process.exit(await diagnoseCommand(rest, { dataDir }));
// The page's restore and reset, with the host stopped and started around it. Not in the usage.
if (command === "maintain")
  process.exit(await maintainCommand(rest, { dataDir }));
if (command === "running") {
  if (rest.length > 1 || (rest.length === 1 && rest[0] !== "--connection")) {
    console.error("Usage: eta-host [--data-dir <dir>] running [--connection]");
    process.exit(2);
  }
  const running = await findRunningHost({ dataDir });
  if (running && rest[0] === "--connection") {
    const token = running.tokenFile
      ? readFileSync(running.tokenFile, "utf8").trim()
      : undefined;
    console.log(
      JSON.stringify({
        address: running.address,
        token,
        ...(running.tunnelUrl === undefined
          ? {}
          : { tunnelUrl: running.tunnelUrl }),
      }),
    );
  } else {
    console.log(JSON.stringify(running ?? null));
  }
  process.exit(0);
}
const serviceCommand =
  command === "install-service" || command === "uninstall-service"
    ? command
    : undefined;
const flags = serviceCommand === undefined ? args : rest;

function parseFlags() {
  try {
    return parseArgs({ args: flags, options: RUN_OPTIONS, strict: true });
  } catch (error) {
    console.error(`eta-host: ${parseFailure(error)}\n\n${USAGE}`);
    process.exit(2);
  }
}

const { values } = parseFlags();

if (values.help === true) {
  console.log(USAGE);
  process.exit(0);
}

if (values.version === true) {
  console.log(values.json === true ? VERSION_JSON : VERSION_LINE);
  process.exit(0);
}

if (values.migrations === true) {
  for (const { id } of loadMigrations()) console.log(id);
  process.exit(0);
}

const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65_535) {
  console.error(`--port: not a port: ${values.port}`);
  process.exit(2);
}

if (
  values["tunnel-token"] !== undefined &&
  values["tunnel-token"].trim() === ""
) {
  console.error("--tunnel-token: must not be empty");
  process.exit(2);
}

const tailscaleServe = values["tailscale-serve"] === true;
let tailscaleServePort: number | undefined;
if (values["tailscale-serve-port"] !== undefined) {
  const parsed = Number(values["tailscale-serve-port"]);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) {
    console.error(
      `--tailscale-serve-port: not a port: ${values["tailscale-serve-port"]}`,
    );
    process.exit(2);
  }
  tailscaleServePort = parsed;
}

if (serviceCommand !== undefined) {
  if (!ownsHostUnit(dataDir)) {
    console.error(
      `eta-host ${serviceCommand}: the account service is only for its default data directory`,
    );
    process.exit(1);
  }
  // How this process was started, for a service that has to start it again: a compiled host is
  // its own program; from source it is bun and this file. The flags were checked above.
  const runFlags = ["--data-dir", dataDir, ...flags];
  const self = COMPILED
    ? { program: process.execPath, args: runFlags }
    : { program: process.execPath, args: [Bun.main, ...runFlags] };
  if (process.platform === "win32" && !COMPILED) {
    console.error(
      `eta-host ${serviceCommand}: a Windows service runs a compiled host, and this one runs from source`,
    );
    process.exit(1);
  }
  try {
    if (serviceCommand === "uninstall-service") {
      const definition = await hostManager().uninstall(self);
      console.log(`Removed ${definition.name}.`);
    } else {
      const manager = hostManager({ ...HOST_UNIT, env: installedEnv() });
      const definition = await manager.install(self);
      const serviceHasTunnel =
        values.tunnel === true ||
        (values["tunnel-token"] !== undefined &&
          values["tunnel-token"].trim() !== "");
      const tokenPath =
        values["token-file"] !== undefined
          ? resolve(values["token-file"])
          : join(dataDir, "access-token");
      console.log(`Installed ${definition.name} (${definition.path}).`);
      console.log(
        !tailscaleServe &&
          !serviceHasTunnel &&
          values["token-file"] === undefined &&
          (values.host === "127.0.0.1" || values.host === "localhost")
          ? `It listens on http://127.0.0.1:${port}.`
          : `It asks for a token: open the page once with ?token=<the token in ${tokenPath}>.`,
      );
    }
  } catch (error) {
    console.error(
      `eta-host ${serviceCommand}: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
  process.exit(0);
}

// `tailscale` is not an interface: it is this computer's address on its tailnet, asked for now.
let listen = values.host;
if (listen === "tailscale") {
  const address = await new Tailscale().address();
  if (address === undefined) {
    console.error(
      "--host tailscale: Tailscale is not installed or not up here",
    );
    process.exit(2);
  }
  listen = address;
}

const publicUrl = values["public-url"] ?? process.env.ETA_PUBLIC_URL;
const searxngUrl = values["searxng-url"] ?? process.env.ETA_SEARXNG_URL;
const rawTunnelToken = values["tunnel-token"] ?? envTunnelToken;
const tunnelToken =
  rawTunnelToken === undefined || rawTunnelToken.trim() === ""
    ? undefined
    : rawTunnelToken.trim();
const tunnel: HostTunnelOption | undefined =
  tunnelToken !== undefined
    ? {
        mode: "named",
        token: tunnelToken,
        ...(publicUrl === undefined || publicUrl === "" ? {} : { publicUrl }),
      }
    : values.tunnel === true
      ? { mode: "quick" }
      : undefined;

// Before anything of the host runs: a start that fails is in the log as well.
let profileId: string | undefined;
try {
  if (!hasSelector) await checkAmbientServiceRoot(dataDir);
  profileId = claimHostProfile(dataDir);
} catch (error) {
  console.error(
    `eta-host: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}
const diagnostics = openDiagnostics(dataDir);
captureConsole(diagnostics);
/** The launcher reads `{"phase":"migrating"}` before the ready line: `ETA_HOST_PHASES=1`. */
const migratingNotice = process.env.ETA_HOST_PHASES === "1";
delete process.env.ETA_HOST_PHASES;
/**
 * A stop asked for while the host starts waits for it to be up, so a migration is never cut short:
 * the stop handlers below take it then. A second one ends the process at once.
 */
let stopAsked: "SIGINT" | "SIGTERM" | undefined;
const askToStop = (signal: "SIGINT" | "SIGTERM"): void => {
  if (stopAsked !== undefined) process.exit(signal === "SIGINT" ? 130 : 143);
  stopAsked = signal;
};
process.on("SIGINT", askToStop);
process.on("SIGTERM", askToStop);
// On Windows a stop comes over a pipe, as a SIGTERM.
listenForStop();
// A host that is running beside this one has not stopped, and its place is not taken.
const beside = await findRunningHost({
  dataDir,
  installed: () => Promise.resolve(undefined),
});
// After a host that did not stop normally, the database is checked before it is used.
const unclean = beside === undefined && diagnostics.begin(crashReportOf);
if (beside === undefined) startPulse(diagnostics);

let updateRunningToken: ((tokenFile: string | undefined) => void) | undefined;

const host = await startHost({
  dataDir,
  profileId,
  diagnostics,
  checkDatabase: unclean,
  // The first line on stdout while migrations run, for a launcher that asked for it: an older one
  // takes the first line for the ready one. Whoever started the host then waits longer.
  onMigrating: () => {
    if (migratingNotice) console.log(JSON.stringify({ phase: "migrating" }));
  },
  port,
  hostname: listen,
  // The tailnet's computers can be found and added as machines, and the user's own let in.
  tailscale: true,
  ...(tailscaleServe ? { tailscaleServe: true } : {}),
  ...(tailscaleServePort === undefined ? {} : { tailscaleServePort }),
  onGateChange: ({ tokenFile }) => updateRunningToken?.(tokenFile),
  // The daemon builds this host carries (or the checkout's): daemons are kept at them.
  daemonBuilds: true,
  ...(values["web-dir"] === undefined
    ? {}
    : { webDir: resolve(values["web-dir"]) }),
  ...(values["token-file"] === undefined
    ? {}
    : { tokenFile: resolve(values["token-file"]) }),
  allowOrigins: values["allow-origin"] ?? [],
  // Subscriptions and Gemini keys, through the LLM gateway (CLIProxyAPI in a child process).
  llm: values["no-llm"] !== true,
  // Reading the web, in this process; an empty SearXNG address means the host's own.
  web:
    values["no-web"] === true
      ? false
      : searxngUrl === undefined || searxngUrl === ""
        ? true
        : { searxngUrl },
  // The flag wins over the environment; an empty value means none.
  ...(publicUrl === undefined || publicUrl === "" ? {} : { publicUrl }),
  ...(tunnel === undefined ? {} : { tunnel }),
}).catch(async (error: unknown) => {
  const failure = databaseFailure(error);
  if (failure === undefined) throw error;
  const program = hostProgram({ dataDir });
  console.error(`eta-host: ${failureHint(failure, program)}`);
  // The last line, for whoever started the host.
  console.error(
    failure.statusLine(program, [...hostArgv(), "--data-dir", dataDir]),
  );
  /** It stopped on purpose: the next start does not take it for a crash. */
  const leave = (code: number): never => {
    diagnostics.end();
    diagnostics.close();
    process.exit(code);
  };
  // Nobody reads that line from a host its service runs, and the service would only start it
  // again: it stays on its port and says why to whoever connects (`database-stopped.ts`).
  if (
    port === 0 ||
    stopAsked !== undefined ||
    !(await runByInstalledService(dataDir))
  )
    return leave(DATABASE_EXIT);
  try {
    serveDatabaseFailure({
      dataDir,
      hostname: listen,
      port,
      tokenFile:
        values["token-file"] === undefined
          ? undefined
          : resolve(values["token-file"]),
      exposed: tailscaleServe || tunnel !== undefined,
      allowOrigins: values["allow-origin"] ?? [],
      failure,
      program,
      // Non-zero, so the service starts the host again, on the database as it is now.
      onChanged: () => leave(RESTART_EXIT),
    });
  } catch {
    // The port is taken: nothing to stay for.
    return leave(DATABASE_EXIT);
  }
  console.error(
    `eta-host: staying on ${listen}:${port} to say so, until the database file changes`,
  );
  const stop = (): never => leave(0);
  process.off("SIGINT", askToStop).on("SIGINT", stop);
  process.off("SIGTERM", askToStop).on("SIGTERM", stop);
  // Never settles: what follows is the host that started.
  return new Promise<never>(() => {});
});

// Said where another start looks before it opens the same database (`running.ts`).
let forget = recordRunning(dataDir, {
  pid: process.pid,
  hostname: host.hostname,
  port: host.port,
  tokenFile: host.tokenFile ?? null,
  ...(host.tunnelUrl === undefined ? {} : { tunnelUrl: host.tunnelUrl }),
  version: VERSION,
});
updateRunningToken = (tokenFile) => {
  forget = recordRunning(dataDir, {
    pid: process.pid,
    hostname: host.hostname,
    port: host.port,
    tokenFile: tokenFile ?? null,
    ...(host.tunnelUrl === undefined ? {} : { tunnelUrl: host.tunnelUrl }),
    version: VERSION,
  });
};
process.on("exit", () => forget());

/**
 * A signal is a shutdown, not a crash: the sessions flush, the files close. Handled before the
 * summary says the host is ready: whoever started it may ask it to stop as soon as it reads that
 * line, and a SIGTERM with no handler yet ends the process on the spot.
 */
let closing = false;
process.off("SIGINT", askToStop);
process.off("SIGTERM", askToStop);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    forget();
    void host.close().then(() => {
      diagnostics.log({
        level: "info",
        source: "host",
        message: `stopped (${signal})`,
      });
      diagnostics.end();
      diagnostics.close();
      process.exit(0);
    });
  });
}
if (stopAsked !== undefined) process.emit(stopAsked, stopAsked);

// Before the summary: whoever reads that may end the process at once.
diagnostics.log({
  level: "info",
  source: "host",
  message: `${VERSION_LINE} listening on ${host.hostname}:${String(host.port)}`,
  attributes: { pid: process.pid },
});

console.log(
  JSON.stringify({
    pid: process.pid,
    host: host.hostname,
    port: host.port,
    dataDir: host.dataDir,
    webDir:
      host.webDir ?? (embeddedFiles("web") === undefined ? null : "(embedded)"),
    tokenFile: host.tokenFile ?? null,
    ...(host.tunnelUrl === undefined ? {} : { tunnelUrl: host.tunnelUrl }),
    plugins: host.server
      .mounted()
      .map((plugin) =>
        plugin.error === undefined
          ? plugin.name
          : `${plugin.name} (${plugin.error})`,
      ),
  }),
);

if (tunnel !== undefined) {
  const tokenHint = host.tokenFile ?? join(dataDir, "access-token");
  if (host.tunnelUrl !== undefined) {
    const encodedAddress = encodeURIComponent(host.tunnelUrl);
    console.error(
      [
        `Tunnel ready: ${host.tunnelUrl}`,
        `Access token file: ${tokenHint}`,
        `Browser: ${host.tunnelUrl}/?token=$(cat '${tokenHint}')`,
        `Phone link: eta://connect?address=${encodedAddress}&token=$(cat '${tokenHint}')`,
      ].join("\n"),
    );
  } else {
    console.error(
      `Tunnel running (named). Access token file: ${tokenHint}\nSet --public-url <https://your-domain> (or ETA_PUBLIC_URL) to include your external URL in pairing links.`,
    );
  }
}
