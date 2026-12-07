/**
 * A pseudo-terminal running a shell on this machine.
 *
 * `xmas:pty` provides both POSIX PTY and Windows ConPTY inside the Xmas.JS runtime. Outside Xmas.JS
 * (e.g. under Bun), Windows falls back to Microsoft's `node-pty` via `WindowsPtyLoader`.
 */
import type { IPty } from "node-pty";
import { createRequire } from "node:module";
import process from "node:process";
import { StringDecoder } from "node:string_decoder";
import { spawn as spawnRuntimePty } from "xmas:pty";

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

const IS_XMAS =
  typeof (process.versions as Record<string, string | undefined>).xmas ===
  "string";

export async function openPty(
  input: OpenPty,
  windows: WindowsPtyLoader = nodeModulesPty,
): Promise<LivePty> {
  return IS_XMAS || process.platform !== "win32"
    ? openXmasPty(input)
    : openWindows(input, await windows());
}

function openXmasPty(input: OpenPty): LivePty {
  let killed = false;
  const decoder = new StringDecoder("utf8");
  const proc = spawnRuntimePty(input.file, input.args, {
    cwd: input.cwd,
    env: input.env,
    cols: input.cols,
    rows: input.rows,
  });
  const stopData = proc.onData((data) => {
    const text = decoder.write(data);
    if (text !== "") input.onData(text);
  });
  void proc.exited.then((exit) => {
    stopData();
    const rest = decoder.end();
    if (rest !== "") input.onData(rest);
    input.onExit(exit.code);
  });
  return {
    write(data) {
      if (!killed) proc.write(data);
    },
    resize(cols, rows) {
      if (!killed) proc.resize(cols, rows);
    },
    kill() {
      if (killed) return;
      killed = true;
      if (process.platform === "win32") {
        proc.kill();
        proc.close();
        return;
      }
      // Closing the PTY hangs up the shell (SIGHUP). A shell that ignores that is killed
      // outright, so a closed terminal does not leave it running.
      proc.close();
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
