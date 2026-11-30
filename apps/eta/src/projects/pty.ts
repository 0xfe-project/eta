/**
 * A pseudo-terminal running this machine's shell.
 *
 * POSIX hosts use Bun's PTY, which is part of the runtime the compiled host
 * already ships. Windows has no Bun PTY, so the same shell is started with
 * `@lydell/node-pty` (ConPTY) instead, loaded only then: importing it starts
 * its native addon, which a POSIX host does not have to ship. The shell itself
 * is chosen by the caller (`localShell`): `/bin/sh`, or Git's `sh.exe`.
 */
import type { IPty } from "@lydell/node-pty";
import { createRequire } from "node:module";
import process from "node:process";

export interface LivePty {
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  /** End the process. A second call does nothing. */
  kill: () => void;
}

export interface OpenPty {
  file: string;
  cwd: string;
  env: Record<string, string>;
  cols: number;
  rows: number;
  onData: (text: string) => void;
  /** The process has gone. `code` is its exit status, or null when there is none. */
  onExit: (code: number | null) => void;
}

export function openPty(input: OpenPty): LivePty {
  return process.platform === "win32" ? openWindows(input) : openPosix(input);
}

function openPosix(input: OpenPty): LivePty {
  let killed = false;
  const decoder = new TextDecoder();
  const proc = Bun.spawn([input.file], {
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
    throw new Error("this host cannot open a terminal");
  }
  void proc.exited.then((code) => {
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
      // Closing the PTY hangs up the shell (SIGHUP). A shell that ignores that
      // is killed outright so a closed panel does not leave it running.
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
  };
}

function openWindows(input: OpenPty): LivePty {
  let killed = false;
  // Loaded here, not at import: the addon is the Windows build's, and a POSIX
  // host never asks for it. The type import above is erased; it does not load
  // the addon.
  const { spawn } = createRequire(import.meta.url)("@lydell/node-pty") as {
    spawn: (
      file: string,
      args: string[],
      options: {
        name?: string;
        cols?: number;
        rows?: number;
        cwd?: string;
        env?: Record<string, string>;
      },
    ) => IPty;
  };
  const pty = spawn(input.file, [], {
    name: "xterm-256color",
    cols: input.cols,
    rows: input.rows,
    cwd: input.cwd,
    env: input.env,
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
