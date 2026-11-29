/**
 * An interactive shell in a project directory, on this host's own machine.
 *
 * A person opens it. It is not a session tool and not a one-shot command: keys
 * go in with `terminalInput`, and what the shell prints is an event on
 * `projects.terminals.<id>` (`data` is the text, `exit` is `{ code }` once the
 * process has gone). The section `status` says whether it is still open, which
 * is what lets a subscriber catch up on events that already happened.
 *
 * A project on another machine is refused. That link returns a whole script at
 * the end and has no PTY, and this does not pretend otherwise.
 */
import type { WireService } from "@eta/server";
import type { LivePty } from "./pty";
import { Buffer } from "node:buffer";
import process from "node:process";
import { localWindowsProbe, windowsChildEnv, windowsShell } from "@eta/ssh";
import { openPty } from "./pty";

export const TERMINAL_LIMITS = {
  /** Shells open at once. Past this, a new one is refused. */
  maxOpen: 8,
  /** Bytes of one `terminalInput`. A larger paste is the caller's error. */
  maxInputBytes: 1024 * 1024,
  minSize: 1,
  maxSize: 500,
  defaultCols: 80,
  defaultRows: 24,
  /** Output is one event per burst, not one event per PTY read. */
  flushMs: 16,
  flushBytes: 16 * 1024,
} as const;

export interface OpenTerminal {
  /** The project's machine. Only `primary` may open a shell. */
  kind: string;
  /** The project directory, already absolute on this machine. */
  cwd: string;
  cols: number | undefined;
  rows: number | undefined;
}

interface LiveTerminal {
  pty: LivePty;
  open: boolean;
  exited: boolean;
  off: () => void;
  pending: string;
  timer: ReturnType<typeof setTimeout> | undefined;
  flush: () => void;
}

/** The shell `LocalTransport` already runs scripts with. No second set of rules. */
function localShell(): { file: string; env: Record<string, string> } {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string") env[key] = value;
  }
  env.TERM = "xterm-256color";
  if (process.platform !== "win32") return { file: "/bin/sh", env };
  const file = windowsShell(localWindowsProbe);
  env.PATH = windowsChildEnv(file, process.env.PATH).PATH;
  return { file, env };
}

/** A terminal size from a call. Out of range is the caller's error. */
export function terminalSize(
  cols: number | undefined,
  rows: number | undefined,
) {
  const width = cols ?? TERMINAL_LIMITS.defaultCols;
  const height = rows ?? TERMINAL_LIMITS.defaultRows;
  const fit = (name: string, value: number) => {
    if (
      !Number.isInteger(value) ||
      value < TERMINAL_LIMITS.minSize ||
      value > TERMINAL_LIMITS.maxSize
    ) {
      throw new Error(
        `terminal size: ${name} must be from ${TERMINAL_LIMITS.minSize} to ${TERMINAL_LIMITS.maxSize}`,
      );
    }
    return value;
  };
  return { cols: fit("cols", width), rows: fit("rows", height) };
}

/** Keep `room` bytes of `buf` without splitting a UTF-8 sequence. */
function clip(buf: Buffer, room: number): string {
  let end = room;
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) end -= 1;
  return buf.subarray(0, end).toString("utf8");
}

export class ProjectTerminals {
  readonly #wire: WireService;
  readonly #terms = new Map<string, LiveTerminal>();
  #disposed = false;

  constructor(wire: WireService) {
    this.#wire = wire;
  }

  open(input: OpenTerminal): { terminalId: string } {
    if (this.#disposed) throw new Error("terminals are closed");
    if (input.kind !== "primary")
      throw new Error("no terminal on this machine");
    if (this.#terms.size >= TERMINAL_LIMITS.maxOpen)
      throw new Error("too many terminals are open");
    const size = terminalSize(input.cols, input.rows);
    const terminalId = crypto.randomUUID();
    const target = `projects.terminals.${terminalId}`;
    const shell = localShell();
    const live: LiveTerminal = {
      pty: undefined as unknown as LivePty,
      open: true,
      exited: false,
      off: () => undefined,
      pending: "",
      timer: undefined,
      flush: () => undefined,
    };
    live.flush = () => {
      if (live.timer !== undefined) {
        clearTimeout(live.timer);
        live.timer = undefined;
      }
      while (live.pending !== "") {
        const buf = Buffer.from(live.pending);
        const text =
          buf.length <= TERMINAL_LIMITS.flushBytes
            ? live.pending
            : clip(buf, TERMINAL_LIMITS.flushBytes);
        if (text === "") break;
        live.pending = live.pending.slice(text.length);
        this.#wire.event(target, "data", text);
      }
    };
    live.off = this.#wire.stateOf(target, {
      project: () => ({
        sections: { status: { open: live.open } },
        revisions: { status: live.open ? "1" : "0" },
      }),
    });
    this.#terms.set(terminalId, live);
    try {
      live.pty = openPty({
        file: shell.file,
        cwd: input.cwd,
        env: shell.env,
        cols: size.cols,
        rows: size.rows,
        onData: (text) => this.#output(terminalId, text),
        onExit: (code) => this.#exited(terminalId, code),
      });
    } catch (error) {
      this.#drop(terminalId);
      throw error;
    }
    return { terminalId };
  }

  input(terminalId: string, data: string): { ok: boolean } {
    const live = this.#live(terminalId);
    if (live === undefined) return { ok: false };
    if (Buffer.byteLength(data) > TERMINAL_LIMITS.maxInputBytes)
      throw new Error("terminal input is too large");
    if (data !== "") live.pty.write(data);
    return { ok: true };
  }

  resize(terminalId: string, cols: number, rows: number): { ok: boolean } {
    const live = this.#live(terminalId);
    if (live === undefined) return { ok: false };
    const size = terminalSize(cols, rows);
    live.pty.resize(size.cols, size.rows);
    return { ok: true };
  }

  /** End the shell. False when it was not open. */
  close(terminalId: string): { closed: boolean } {
    const live = this.#terms.get(terminalId);
    if (live === undefined) return { closed: false };
    if (!live.exited) live.pty.kill();
    this.#drop(terminalId);
    return { closed: true };
  }

  dispose(): void {
    this.#disposed = true;
    for (const id of [...this.#terms.keys()]) this.close(id);
  }

  #live(terminalId: string): LiveTerminal | undefined {
    const live = this.#terms.get(terminalId);
    if (live === undefined || live.exited || this.#disposed) return undefined;
    return live;
  }

  #output(terminalId: string, text: string): void {
    const live = this.#terms.get(terminalId);
    if (live === undefined || this.#disposed || text === "") return;
    live.pending += text;
    if (Buffer.byteLength(live.pending) >= TERMINAL_LIMITS.flushBytes) {
      live.flush();
      return;
    }
    if (live.timer !== undefined) return;
    const timer = setTimeout(() => live.flush(), TERMINAL_LIMITS.flushMs);
    timer.unref();
    live.timer = timer;
  }

  #exited(terminalId: string, code: number | null): void {
    const live = this.#terms.get(terminalId);
    if (live === undefined || live.exited || this.#disposed) return;
    live.exited = true;
    live.open = false;
    live.flush();
    const target = `projects.terminals.${terminalId}`;
    this.#wire.event(target, "exit", { code });
    this.#wire.pushNow(target);
  }

  #drop(terminalId: string): void {
    const live = this.#terms.get(terminalId);
    if (live === undefined) return;
    if (live.timer !== undefined) clearTimeout(live.timer);
    live.off();
    this.#terms.delete(terminalId);
  }
}
