import type { SpawnOptions } from "node:child_process";
import type { ProcessLaunch } from "./editor";
import type { MouseReporting } from "./mouse/reporting";
import type { ShutdownSignal } from "./shutdown";
import { spawn } from "node:child_process";
import { createShutdown, watchRenderErrors } from "./shutdown";

/** The parts of Node's `process` the interface hooks into. */
export interface InterfaceProcess {
  on: (
    event: "exit" | ShutdownSignal | "uncaughtException" | "unhandledRejection",
    listener: (cause: unknown) => void,
  ) => unknown;
  exit: (code: number) => void;
  stderr: { write: (text: string) => unknown };
}

/** The drawn interface, as Ink's `render` returns it. */
export interface InterfaceInk {
  /** Leaves the alternate screen. */
  unmount: () => void;
  /** Settles when Ink has ended; rejects when it ended because a component threw. */
  waitUntilExit: () => Promise<unknown>;
}

/** What the drawn interface is given to end eta and to hand the terminal to a program. */
export interface InterfaceHooks {
  quit: () => Promise<void>;
  /** Runs a program on the terminal; resolves with its exit code, rejects when it cannot start. */
  runProcess: (launch: ProcessLaunch) => Promise<number | null>;
}

/** A program running on the terminal. */
export interface TerminalProgram {
  /** Its exit code, null when a signal ended it; rejects when it could not start. */
  exited: Promise<number | null>;
  /** Ends it; nothing once it has ended. */
  kill: () => void;
}

/** Starts a program on this terminal, with eta's stdin, stdout and stderr. */
export function runOnTerminal(launch: ProcessLaunch): TerminalProgram {
  const spawnOptions: SpawnOptions & { windowsVerbatimArguments?: boolean } = {
    stdio: "inherit",
    ...(launch.windowsVerbatimArguments
      ? { windowsVerbatimArguments: true }
      : {}),
  };
  const child = spawn(launch.command, launch.args, spawnOptions);
  const exited = new Promise<number | null>((resolveExit, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolveExit(code));
  });
  return {
    exited,
    kill: () => {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    },
  };
}

/**
 * Draws the interface with `draw` and makes every way `proc` can end go through eta's shutdown:
 * the quit it hands the interface and SIGINT, SIGTERM and SIGHUP quit; an uncaught exception, an
 * unhandled rejection or a component that throws crashes; the `exit` event kills the temporary
 * host as a last resort. Programs started through `runProcess` (with `startProgram`) keep SIGINT
 * for themselves while they run and are killed when eta ends. `mouse` is off while such a program
 * runs; every ending releases it first, before it waits for the host to stop, and the `exit`
 * event releases it again. When a component throws, Ink leaves the screen on its own before the
 * crash starts: releasing `mouse` before that is up to the tree `draw` renders.
 */
export function runInterface(options: {
  process: InterfaceProcess;
  controller: { stop: () => Promise<void>; killTemporaryNow: () => void };
  /** How long a crash waits for the temporary host to stop before it kills it. */
  deadlineMs: number;
  mouse: Pick<MouseReporting, "handOver" | "release">;
  startProgram: (launch: ProcessLaunch) => TerminalProgram;
  draw: (hooks: InterfaceHooks) => InterfaceInk;
}): void {
  const { process: proc, controller, mouse } = options;
  proc.on("exit", () => {
    mouse.release();
    controller.killTemporaryNow();
  });

  // Set right below by `draw`; nothing ends eta before that.
  let ink: InterfaceInk | undefined;
  const shutdown = createShutdown({
    releaseTerminal: () => mouse.release(),
    stop: () => controller.stop(),
    killNow: () => controller.killTemporaryNow(),
    unmount: () => ink?.unmount(),
    waitForUnmount: async () => ink?.waitUntilExit().catch(() => {}),
    writeError: (text) => proc.stderr.write(text),
    exit: (code) => proc.exit(code),
    deadlineMs: options.deadlineMs,
  });

  const drawn = options.draw({
    quit: shutdown.quit,
    runProcess: (launch) =>
      mouse.handOver(async () => {
        const program = options.startProgram(launch);
        return shutdown.runChild(program.exited, program.kill);
      }),
  });
  ink = drawn;

  const crash = (error: unknown) => void shutdown.crash(error);
  watchRenderErrors(() => drawn.waitUntilExit(), crash);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    proc.on(signal, () => shutdown.onSignal(signal));
  proc.on("uncaughtException", crash);
  proc.on("unhandledRejection", crash);
}
