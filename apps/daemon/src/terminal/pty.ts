/**
 * A pseudo-terminal running a shell on this machine.
 *
 * POSIX uses Bun's PTY, part of the runtime the compiled host and daemon already are. Windows has
 * none, so the shell runs in ConPTY through Microsoft's `node-pty`, loaded only then: it is a
 * native addon, which a POSIX build neither ships nor needs. A compiled host has no
 * `node_modules` to find it in and hands its own unpacked copy over (`WindowsPtyLoader`).
 */
import type { IPty } from "node-pty";
import { createRequire } from "node:module";
import process from "node:process";

export interface LivePty {
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  /** End the process. A second call does nothing. */
  kill: () => void;
  /** Resolves once the process and any native ConPTY worker threads have exited. */
  settled?: Promise<void>;
}

export interface OpenPty {
  file: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  cols: number;
  rows: number;
  onData: (text: string) => void;
  /** The process has gone. `code` is its exit status, or null when there is none. */
  onExit: (code: number | null) => void;
}

/** `node-pty`'s `spawn`, the one thing used of it. */
export type NodePtySpawn = (
  file: string,
  args: string[],
  options: {
    name?: string;
    cols?: number;
    rows?: number;
    cwd?: string;
    env?: Record<string, string>;
    useConptyDll?: boolean;
  },
) => IPty;

/** Where `node-pty` comes from on Windows: `node_modules`, unless a compiled build says. */
export type WindowsPtyLoader = () => Promise<NodePtySpawn>;

export const nodeModulesPty: WindowsPtyLoader = async () =>
  (createRequire(import.meta.url)("node-pty") as { spawn: NodePtySpawn }).spawn;

export async function openPty(
  input: OpenPty,
  windows: WindowsPtyLoader = nodeModulesPty,
): Promise<LivePty> {
  return process.platform === "win32"
    ? openWindows(input, await windows())
    : openPosix(input);
}

function openPosix(input: OpenPty): LivePty {
  let killed = false;
  const decoder = new TextDecoder();
  const proc = Bun.spawn([input.file, ...input.args], {
    cwd: input.cwd,
    env: input.env,
    terminal: {
      cols: input.cols,
      rows: input.rows,
      data(_terminal, data) {
        const text = decoder.decode(data, { stream: true });
        if (text !== "") input.onData(text);
      },
    },
  });
  const terminal = proc.terminal;
  if (terminal === null || terminal === undefined) {
    proc.kill("SIGKILL");
    throw new Error("this machine cannot open a terminal");
  }
  const settled = proc.exited.then((code) => {
    const rest = decoder.decode();
    if (rest !== "") input.onData(rest);
    input.onExit(code);
  });
  return {
    write(data) {
      if (!killed) terminal.write(data);
    },
    resize(cols, rows) {
      if (!killed) terminal.resize(cols, rows);
    },
    kill() {
      if (killed) return;
      killed = true;
      // Closing the PTY hangs up the shell (SIGHUP). A shell that ignores that is killed
      // outright, so a closed terminal does not leave it running.
      terminal.close();
      const timer = setTimeout(() => {
        try {
          proc.kill("SIGKILL");
        } catch {
          // Already gone.
        }
      }, 1_000);
      timer.unref();
      void proc.exited.then(() => clearTimeout(timer));
    },
    settled,
  };
}

/** How long `exit` waits for an exit status that has not come yet, before saying there is none. */
export const EXIT_CODE_WAIT_MS = 2_000;

/**
 * The part of `node-pty`'s Windows terminal that hears the exit status. It is internal: `node-pty`
 * fires `exit` when ConPTY's output pipe closes and reads the status from here, while a native
 * thread posts that status back separately. When the pipe closes first, `exit` carries no status.
 */
interface ConoutWorker {
  dispose?: () => void;
  _worker?: { terminate?: () => Promise<number> };
  _drainTimeout?: ReturnType<typeof setTimeout>;
}

interface ConptyAgent {
  exitCode: number | undefined;
  _$onProcessExit: (code: number) => void;
  kill?: () => void;
  _conoutSocketWorker?: ConoutWorker;
}

interface WindowsPtyInternals extends IPty {
  _agent?: ConptyAgent;
  _isReady?: boolean;
  _close?: () => void;
  on?: (event: string, listener: (err: unknown) => void) => void;
}

export function openWindows(input: OpenPty, spawn: NodePtySpawn): LivePty {
  let killed = false;
  let exited = false;
  let workerTerminated = false;
  let killFallback: ReturnType<typeof setTimeout> | undefined;
  let resolveSettled!: () => void;
  const settled = new Promise<void>((resolve) => {
    resolveSettled = resolve;
  });

  const pty = spawn(input.file, input.args, {
    name: "xterm-256color",
    cols: input.cols,
    rows: input.rows,
    cwd: input.cwd,
    env: input.env,
    // The ConPTY the package carries (`conpty/conpty.dll` beside the addon), not the system's.
    // Without it, ending a shell forks a Node script to list the console's processes, and a
    // compiled host forked like that starts another host instead.
    useConptyDll: true,
  }) as WindowsPtyInternals;

  // `node-pty` rethrows any non-EIO socket error unless at least two `error` listeners exist
  // (it registers one itself), which crashes the worker during teardown.
  pty.on?.("error", () => undefined);

  const terminateConoutWorker = async (): Promise<void> => {
    if (workerTerminated) return;
    workerTerminated = true;
    const conout = pty._agent?._conoutSocketWorker;
    if (conout === undefined) return;
    if (conout._drainTimeout !== undefined) {
      clearTimeout(conout._drainTimeout);
      conout._drainTimeout = undefined;
    }
    if (typeof conout._worker?.terminate === "function") {
      try {
        await conout._worker.terminate();
      } catch {
        // Already terminated.
      }
      return;
    }
    conout.dispose?.();
  };

  pty.onData((data) => {
    if (data !== "") input.onData(data);
  });
  // The status as the agent hears it, for an `exit` that came before it.
  const heard = new Promise<number>((resolve) => {
    const agent = pty._agent;
    if (agent === undefined) return;
    const hear = agent._$onProcessExit.bind(agent);
    agent._$onProcessExit = (code) => {
      hear(code);
      resolve(code);
    };
  });
  pty.onExit(({ exitCode }) => {
    exited = true;
    if (killFallback !== undefined) {
      clearTimeout(killFallback);
      killFallback = undefined;
    }
    // `node-pty` types the status as a number; on Windows it can be undefined (see `ConptyAgent`).
    const code = exitCode as number | undefined;
    if (code !== undefined) {
      input.onExit(code);
      void terminateConoutWorker().then(resolveSettled);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const none = new Promise<null>((resolve) => {
      timer = setTimeout(resolve, EXIT_CODE_WAIT_MS, null);
      timer.unref();
    });
    void Promise.race([heard, none]).then(async (status) => {
      clearTimeout(timer);
      input.onExit(status);
      await terminateConoutWorker();
      resolveSettled();
    });
  });
  // After `exit` the pipes are closed, while the status may still be on its way.
  return {
    write(data) {
      if (!killed && !exited) pty.write(data);
    },
    resize(cols, rows) {
      if (!killed && !exited) pty.resize(cols, rows);
    },
    kill() {
      if (killed) return;
      killed = true;
      // `WindowsTerminal.kill()` defers `_agent.kill()` until the first `data` event (`_isReady`).
      // If a terminal is closed before it prints anything, kill the agent immediately so ConPTY
      // and its worker thread do not linger past test/process teardown.
      if (pty._isReady === false && pty._agent?.kill !== undefined) {
        pty._close?.();
        pty._agent.kill();
      } else {
        // Windows rejects an explicit signal; the default ends the console.
        pty.kill();
      }
      if (!exited) {
        killFallback = setTimeout(() => {
          killFallback = undefined;
          void terminateConoutWorker().then(resolveSettled);
        }, 1_000);
        killFallback.unref();
      }
    },
    settled,
  };
}
