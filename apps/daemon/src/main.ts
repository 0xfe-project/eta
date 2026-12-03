/* oxlint-disable antfu/no-top-level-await, no-console -- the entry point of a program, not a module */
import type { ServiceCommand } from "./service";
import { existsSync } from "node:fs";
import { basename, resolve } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
/**
 * The daemon's command line.
 *
 *   eta-daemon setup <primary-url> <code> [--no-wait]
 *                                            trade an install code for a place on the primary
 *   eta-daemon run                           serve the primary (the default)
 *   eta-daemon install-service               run at login as a systemd user unit or launchd agent
 *   eta-daemon uninstall-service
 *   eta-daemon version | --version           print the build
 *   eta-daemon --help                        print this
 *
 * One file once built (JS bundle + Xmas.JS XMASPKG): the sessions, their journals and the one
 * credential live in `$HOME/.eta/daemon`. There is no web, no database and no provider
 * configuration here: models and product tools are the primary's.
 *
 * `$HOME` is the only thing that picks the location, on purpose. The daemon used to have a tree of
 * its own (`~/.eta-daemon`) while reading `~/.eta/mcp.json` and the user's persona cards out of
 * the other one — two roots on one machine, the shape that keeps making "where did my data go"
 * questions. It refuses to start on the old directory rather than treat it as empty: a machine
 * that moved silently would just be a machine with no sessions.
 */
import { runMcpBridge } from "@eta/runtime-oar";
import { shellQuote } from "@eta/ssh";
import { DaemonLink } from "./client";
import { enroll } from "./enroll";
import {
  defaultDataDir,
  groupFingerprint,
  legacyDataDir,
  loadIdentity,
} from "./identity";
import { DaemonNode } from "./node";
import { DAEMON_UNIT, installedEnv } from "./service";
import { serviceManager } from "./service-manager";
import { RESTART_EXIT, settleUpgrade, upgrade } from "./upgrade";
import { VERSION } from "./version";

const RUNTIME_BINS = new Set(["bun", "node", "xmas"]);

function isCompiledBinary(execPath: string = process.execPath): boolean {
  const name = basename(execPath.replaceAll("\\", "/")).toLowerCase();
  const bin = name.endsWith(".exe") ? name.slice(0, -4) : name;
  return !RUNTIME_BINS.has(bin);
}

/**
 * In Xmas.JS `XMASPKG` mode `pack.rs` runs `main.js` without inserting `"main.js"` at `argv[1]`,
 * so user CLI flags start at `argv[1]` instead of `argv[2]`.
 */
function cliArgs(): string[] {
  if (!isCompiledBinary()) return process.argv.slice(2);
  const first = process.argv[1];
  if (first === undefined) return [];
  if (
    first === import.meta.filename ||
    resolve(first) === resolve(import.meta.filename) ||
    first.startsWith("/$bunfs/") ||
    /^[A-Za-z]:[\\/]~BUN[\\/]/.test(first)
  ) {
    return process.argv.slice(2);
  }
  return process.argv.slice(1);
}

const USAGE = `Usage:
  eta-daemon setup <primary-url> <code> [--no-wait]   trade an install code for a place on the primary
  eta-daemon run                                     serve the primary (the default)
  eta-daemon install-service                         run at login as a user service
  eta-daemon uninstall-service                       remove the user service
  eta-daemon version | --version                     print the build
  eta-daemon --help                                  print this`;

const argv = cliArgs();

// Handle `mcp-bridge` before parseArgs and legacyDir checks so a compiled daemon binary always
// serves stdio ↔ HTTP MCP bridging regardless of dataDir state.
if (argv[0] === "mcp-bridge") {
  const controller = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.on(signal, () => controller.abort(signal));
  process.exit(
    await runMcpBridge({
      args: argv.slice(1),
      signal: controller.signal,
    }),
  );
}

const { positionals, values } = parseArgs({
  args: argv,
  options: {
    // `setup` returns once registered instead of waiting for the approval: the service that is
    // installed next waits instead (the primary's one-step install does this).
    "no-wait": { type: "boolean", default: false },
    version: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
  allowPositionals: true,
  strict: true,
});
const dataDir = resolve(defaultDataDir());
const legacyDir = resolve(legacyDataDir());
const [command = "run", ...rest] = positionals;

if (values.help === true) {
  process.stdout.write(`${USAGE}\n`);
  process.exit(0);
}

// What an upgrade runs to see that a new build starts: nothing else is touched.
if (values.version === true || command === "version") {
  process.stdout.write(`${VERSION}\n`);
  process.exit(0);
}

// An older daemon kept its identity and sessions here. Starting on an empty directory instead
// would look like a machine that had never been set up — and the sessions would be gone from the
// primary's point of view while still sitting on disk.
if (existsSync(legacyDir) && !existsSync(dataDir)) {
  process.stderr.write(
    `${[
      `${legacyDir} is where an older eta-daemon kept its data.`,
      `This one uses ${dataDir}. Move it before starting:`,
      "",
      `  mkdir -p "$HOME/.eta" && mv "$HOME/.eta-daemon" "$HOME/.eta/daemon"`,
      "",
      "A service registered by an older version points at the old directory:",
      "uninstall it with that version first (`eta-daemon uninstall-service`),",
      "then register again with this one.",
    ].join("\n")}\n`,
  );
  process.exit(2);
}

/** How this process was started, for a service that has to start it again. */
function selfCommand(): ServiceCommand {
  // A compiled binary is its own program; run from source it is the runtime and a script.
  return isCompiledBinary()
    ? { program: process.execPath, args: [] }
    : { program: process.execPath, args: [import.meta.filename] };
}

async function setup(): Promise<void> {
  const [url, code] = rest;
  if (url === undefined || code === undefined) {
    process.stderr.write("usage: eta-daemon setup <primary-url> <code>\n");
    process.exit(2);
  }
  const { identity, fingerprint } = await enroll({ dataDir, url, code });
  process.stdout.write(
    `${[
      `Registered with ${identity.url}.`,
      "",
      "Fingerprint (compare it with the one shown in the primary's settings):",
      `  ${groupFingerprint(fingerprint)}`,
      "",
    ].join("\n")}\n`,
  );
  if (values["no-wait"] === true) return;
  process.stdout.write("Waiting for the primary to approve this machine...\n");
  await new Promise<void>((done) => {
    const link = new DaemonLink({
      identity,
      server: undefined,
      onState: (state) => {
        if (state.state === "online") {
          process.stdout.write("Approved.\n");
          void link.stop().then(done);
        } else if (state.state === "revoked") {
          process.stderr.write("The primary refused this machine.\n");
          process.exit(1);
        }
      },
    });
    link.start();
  });
  process.stdout.write(
    "Run `eta-daemon run`, or `eta-daemon install-service` to keep it running.\n",
  );
}

async function run(): Promise<void> {
  const identity = loadIdentity(dataDir);
  if (identity === undefined) {
    process.stderr.write(
      `${dataDir} has no identity: run \`eta-daemon setup <primary-url> <code>\` first\n`,
    );
    process.exit(2);
  }
  let closing = false;
  let node: DaemonNode | undefined;
  let link: DaemonLink | undefined;
  let settled: ReturnType<typeof settleUpgrade> | undefined;
  // Stop serving and leave; a code other than 0 is a request for the service manager to start
  // this file again (which, after an upgrade or a roll-back, is another build).
  const leave = (code: number): void => {
    if (closing) return;
    closing = true;
    settled?.dispose();
    void Promise.resolve(link?.stop())
      .then(() => node?.close())
      .then(() => process.exit(code));
  };
  // A build that was just swapped in has to get back in, or the old one is put back.
  settled = settleUpgrade({
    dataDir,
    version: VERSION,
    rollBack: () => leave(RESTART_EXIT),
    warn: (message) => process.stderr.write(`${message}\n`),
  });
  if (closing) return;
  node = new DaemonNode({
    dataDir,
    version: VERSION,
    upgrade: async (wanted) => {
      const done = await upgrade(wanted, {
        identity,
        dataDir,
        version: VERSION,
      });
      // The answer has to reach the primary before the link goes.
      if (done.ok) setTimeout(leave, 500, RESTART_EXIT);
      return done;
    },
  });
  await node.start();
  link = new DaemonLink({
    identity,
    server: node,
    onState: (state) => {
      if (state.state === "online") settled?.admitted();
      process.stdout.write(
        `${JSON.stringify({
          link: state.state,
          ...("reason" in state ? { reason: state.reason } : {}),
        })}\n`,
      );
    },
  });
  link.start();
  process.stdout.write(
    `${JSON.stringify({
      pid: process.pid,
      dataDir,
      primary: identity.url,
      version: VERSION,
    })}\n`,
  );
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.on(signal, () => leave(0));
}

switch (command) {
  case "setup":
    await setup();
    break;
  case "run":
    await run();
    break;
  case "install-service": {
    const command = selfCommand();
    try {
      const definition = await (
        await serviceManager({ ...DAEMON_UNIT, env: installedEnv() })
      ).install(command);
      process.stdout.write(
        `Installed ${definition.name} (${definition.path}).\n`,
      );
    } catch (error) {
      if (process.platform !== "linux") throw error;
      process.stderr.write(
        `${error instanceof Error ? error.message : String(error)}\n`,
      );
      const executable = [command.program, ...command.args]
        .map(shellQuote)
        .join(" ");
      process.stderr.write(
        `The ${DAEMON_UNIT.name} user unit may be left installed, and starts as soon as the user's service manager works. Run one daemon per machine: stop a manual one before that, or remove the unit with \`${executable} uninstall-service\` to keep running it by hand.\n`,
      );
      process.stderr.write(
        `To start the daemon manually on this machine, run:\n  ${executable} run\n`,
      );
      process.exitCode = 1;
    }
    break;
  }
  case "uninstall-service": {
    const definition = await (
      await serviceManager(DAEMON_UNIT)
    ).uninstall(selfCommand());
    process.stdout.write(`Removed ${definition.name}.\n`);
    break;
  }
  default:
    process.stderr.write(`unknown command: ${command}\n`);
    process.exit(2);
}
