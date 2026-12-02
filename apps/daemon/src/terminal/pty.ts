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
import { StringDecoder } from "node:string_decoder";

/**
 * Narrow boundary for Bun's POSIX PTY (`Bun.spawn(..., { terminal })`), pending Xmas.JS PTY support.
 * Only called on non-Windows hosts inside `openPosix`.
 */
interface BunPtyHandle {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  close(): void;
}

interface BunPtyProcess {
  readonly terminal?: BunPtyHandle | null;
  readonly exited: Promise<number>;
  kill(signal?: number | string): void;
}

interface BunPtyGlobal {
  spawn(
    argv: string[],
    options: {
      cwd: string;
      env: Record<string, string>;
      terminal: {
        cols: number;
        rows: number;
        data(terminal: unknown, data: Uint8Array): void;
      };
    },
  ): BunPtyProcess;
}

export function unrefTimer(timer: unknown): void {
  if (
    typeof timer === "object" &&
    timer !== null &&
    "unref" in timer &&
    typeof (timer as { unref?: unknown }).unref === "function"
  ) {
    (timer as { unref: () => void }).unref();
  }
}

export interface LivePty {
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  /** End the process. A second call does nothing. */
  kill: () => void;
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
  const decoder = new StringDecoder("utf8");
  const bunGlobal = (globalThis as { Bun?: BunPtyGlobal }).Bun;
  if (bunGlobal === undefined) {
    throw new Error(
      "POSIX PTY requires Bun.spawn(..., { terminal }) (pending Xmas.JS PTY support)",
    );
  }
  const proc = bunGlobal.spawn([input.file, ...input.args], {
    cwd: input.cwd,
    env: input.env,
    terminal: {
      cols: input.cols,
      rows: input.rows,
      data(_terminal, data) {
        const text = decoder.write(data);
        if (text !== "") input.onData(text);
      },
    },
  });
  const terminal = proc.terminal;
  if (terminal === null || terminal === undefined) {
    proc.kill("SIGKILL");
    throw new Error("this machine cannot open a terminal");
  }
  void proc.exited.then((code) => {
    const rest = decoder.end();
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
      unrefTimer(timer);
      void proc.exited.then(() => clearTimeout(timer));
    },
  };
}

function openWindows(input: OpenPty, spawn: NodePtySpawn): LivePty {
  let killed = false;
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
  });
  pty.onData((data) => {
    if (data !== "") input.onData(data);
  });
  pty.onExit(({ exitCode }) => {
    input.onExit(exitCode);
  });
  return {
    write(data) {
      if (!killed) pty.write(data);
    },
    resize(cols, rows) {
      if (!killed) pty.resize(cols, rows);
    },
    kill() {
      if (killed) return;
      killed = true;
      // Windows rejects an explicit signal; the default ends the console.
      pty.kill();
    },
  };
}
