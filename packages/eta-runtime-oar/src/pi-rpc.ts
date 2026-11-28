/**
 * How Pi runs: the SDK inside this process, or one native RPC process per session.
 *
 * OAR's Pi runtime runs in this process by default (`execution: "in-process"`), which is what a
 * host embedding the SDK wants. With `execution: "subprocess"` it runs one native Pi RPC process
 * per session instead: the agent's own extensions, skills and commands are the ones that process
 * has, and the process lives no longer than the session it belongs to. The Pi CLI it runs must
 * support `--version` and `--mode rpc`, and be Pi 1.4.0 or newer.
 *
 * eta picks the mode from the environment of the machine that runs the session, so a host that
 * ships Pi as its own CLI can have its agents run in it without a setting anywhere else:
 *
 * - `ETA_PI_RPC=1`: Pi runs as a native RPC process, with oar's bundled entry. That entry starts
 *   with the host's own executable, so it needs a Node host: eta runs on Bun, where it does not
 *   start, and Pi stays in this process.
 * - `ETA_PI_RPC_COMMAND=<command>`: the same, with that Pi CLI (a path or a PATH name). This is
 *   the way to run Pi as an RPC process on eta.
 * - `ETA_PI_RPC_ARGS=<args>`: prefix arguments for that CLI (whitespace separated), for a host
 *   binary's own `pi` subcommand. They need a command: oar's bundled entry takes none.
 */
import type { RuntimeRegistry } from "@botiverse/oar";
import process from "node:process";
import { createPiRuntime, createRuntimeRegistry } from "@botiverse/oar";

/** How Pi runs as a native RPC process: the CLI to run, and the arguments before it. */
export interface PiRpcOptions {
  /** The Pi CLI to run: a path or a PATH name. OAR's bundled entry when none is given. */
  command?: string | undefined;
  /** Prefix arguments for that CLI. They need a command of their own. */
  args?: readonly string[] | undefined;
}

/** The environment that says Pi runs as a native RPC process. */
export const PI_RPC_ENV = "ETA_PI_RPC";
export const PI_RPC_COMMAND_ENV = "ETA_PI_RPC_COMMAND";
export const PI_RPC_ARGS_ENV = "ETA_PI_RPC_ARGS";

/** What a value says yes to. */
const YES: ReadonlySet<string> = new Set(["1", "true", "on", "yes"]);

/**
 * The RPC options the environment says, or undefined when Pi runs in this process. A command says
 * so by itself: naming the Pi CLI to run is asking for its RPC process.
 */
export function piRpcOptions(
  env: Record<string, string | undefined> = process.env,
): PiRpcOptions | undefined {
  const command = env[PI_RPC_COMMAND_ENV]?.trim();
  const named = command !== undefined && command !== "";
  const args = env[PI_RPC_ARGS_ENV]?.trim();
  // Arguments without a CLI of their own are a mistake worth saying out loud, whether or not the
  // RPC process was asked for: oar's bundled entry takes none.
  if (args !== undefined && args !== "" && !named)
    throw new Error(
      `${PI_RPC_ARGS_ENV} needs ${PI_RPC_COMMAND_ENV}: oar's bundled Pi entry takes no arguments of its own`,
    );
  const asked = env[PI_RPC_ENV]?.trim().toLowerCase();
  if (!named && (asked === undefined || !YES.has(asked))) return undefined;
  return {
    ...(named ? { command } : {}),
    ...(args === undefined || args === "" ? {} : { args: args.split(/\s+/) }),
  };
}

/**
 * The registry with Pi running as a native RPC process; the base one when there is nothing to
 * change. A registry without a Pi of its own is left alone: it is a host's own runtime, not oar's.
 *
 * OAR's bundled entry starts with the host's own executable, which only starts on a Node host:
 * on Bun it does not, and Pi stays in this process rather than failing at every session open.
 */
export function registryWithPiRpc(
  base: RuntimeRegistry,
  options: PiRpcOptions | null | undefined,
  host: PiHost = hostOf(),
): RuntimeRegistry {
  if (options === undefined || options === null) return base;
  if (base.get("pi") === undefined) return base;
  if (options.command === undefined && host.bun) return base;
  const rpc = createPiRuntime({
    execution: "subprocess",
    ...(options.command === undefined ? {} : { command: options.command }),
    ...(options.args === undefined ? {} : { args: options.args }),
  });
  return createRuntimeRegistry([
    ...base.list().filter((runtime) => runtime.id !== "pi"),
    rpc,
  ]);
}

/** What this host is, as Pi's process needs to know. */
export interface PiHost {
  /** Whether this host runs on Bun, where oar's bundled Pi entry does not start. */
  bun: boolean;
}

/** The host this runs on. */
export function hostOf(
  versions: Record<string, string | undefined> = process.versions,
): PiHost {
  return { bun: versions.bun !== undefined };
}

/** What the registry runs Pi as, for the log line that says it. */
export function piRpcDescription(options: PiRpcOptions): string {
  return options.command === undefined
    ? "oar's bundled entry"
    : `${options.command}${
        options.args === undefined || options.args.length === 0
          ? ""
          : ` ${options.args.join(" ")}`
      }`;
}
