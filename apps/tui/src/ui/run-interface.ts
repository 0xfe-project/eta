import type { DraftStore } from "../config/drafts";
import type { ProcessLaunch } from "./editor";
import type { ShutdownSignal } from "./shutdown";
import { spawn } from "node:child_process";
import { createShutdown } from "./shutdown";

export interface InterfaceProcess {
  on: (
    event: "exit" | ShutdownSignal | "uncaughtException" | "unhandledRejection",
    listener: (cause: unknown) => void,
  ) => unknown;
  exit: (code: number) => void;
  stderr: { write: (text: string) => unknown };
}

export interface InterfaceScreen {
  releaseMouse: () => void;
  end: () => void;
}

export interface InterfaceHooks {
  quit: () => Promise<void>;
  runProcess: (launch: ProcessLaunch) => Promise<number | null>;
}

export interface TerminalProgram {
  exited: Promise<number | null>;
  kill: () => void;
}

export function runOnTerminal(launch: ProcessLaunch): TerminalProgram {
  const child = spawn(launch.command, launch.args, {
    stdio: "inherit",
    windowsVerbatimArguments: launch.windowsVerbatimArguments,
  });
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

export function runInterface(options: {
  process: InterfaceProcess;
  controller: {
    start: () => Promise<void>;
    stop: () => Promise<void>;
    killTemporaryNow: () => void;
  };
  deadlineMs: number;
  screen: InterfaceScreen;
  drafts: Pick<DraftStore, "flush">;
  startProgram: (launch: ProcessLaunch) => TerminalProgram;
  draw: (hooks: InterfaceHooks) => void;
}): void {
  const { process: proc, controller, screen } = options;
  const shutdown = createShutdown({
    releaseTerminal: () => screen.releaseMouse(),
    stop: () => controller.stop(),
    killNow: () => controller.killTemporaryNow(),
    restore: () => screen.end(),
    writeError: (text) => proc.stderr.write(text),
    exit: (code) => proc.exit(code),
    deadlineMs: options.deadlineMs,
  });
  const keepDrafts = () => options.drafts.flush();
  const crash = (error: unknown) => {
    keepDrafts();
    void shutdown.crash(error);
  };
  proc.on("exit", () => {
    keepDrafts();
    controller.killTemporaryNow();
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    proc.on(signal, () => {
      keepDrafts();
      shutdown.onSignal(signal);
    });
  proc.on("uncaughtException", crash);
  proc.on("unhandledRejection", crash);

  const hooks: InterfaceHooks = {
    quit: shutdown.quit,
    runProcess: (launch) => {
      if (shutdown.leaving()) return Promise.resolve(null);
      const program = options.startProgram(launch);
      return shutdown.runChild(program.exited, program.kill);
    },
  };
  const drawThenConnect = async () => {
    options.draw(hooks);
    await controller.start();
  };
  void drawThenConnect().catch(crash);
}
