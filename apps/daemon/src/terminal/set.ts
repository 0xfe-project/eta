/**
 * The terminals open on this machine: shells a person opened, which outlive whoever is watching.
 *
 * The host keeps the set for its own machine and every daemon keeps one for its machine. A shell
 * belongs to the set, not to a client: a client that goes away (closed, crashed, offline) leaves
 * it running, and one that comes back finds it by its `tag` (the project) and attaches. Attaching
 * hands over the last `TERMINAL_LIMITS.keepChars` of what the shell printed, so the screen can be
 * drawn again, and where that ends (`end`, characters since the shell started): output after
 * that comes as `onData` with its own `end`, so whoever joins the two can drop what it already
 * has. A shell ends when someone closes it, when it exits, or when this process does.
 */
import type { LivePty, WindowsPtyLoader } from "./pty";
import type { ShellProbe } from "./shell";
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { openPty } from "./pty";
import { findShell, localShellProbe } from "./shell";

export const TERMINAL_LIMITS = {
  /** Bytes of one input. A larger paste is the caller's error. */
  maxInputBytes: 1024 * 1024,
  minSize: 1,
  maxSize: 500,
  defaultCols: 80,
  defaultRows: 24,
  /** What a terminal keeps of its output for whoever attaches next, in characters. */
  keepChars: 64 * 1024,
  /** Output goes out once per burst, not once per PTY read. */
  flushMs: 16,
  flushChars: 16 * 1024,
  /** Ended terminals kept per tag, so a client that comes back can see how one ended. */
  keepEnded: 1,
} as const;

/** One terminal, as a list says it. */
export interface TerminalInfo {
  terminalId: string;
  tag: string;
  /** False once the shell has exited. */
  open: boolean;
  /** The exit status once it has exited; null while it runs or when there is none. */
  code: number | null;
  startedAt: number;
}

/** What attaching gives: the kept output, and where it ends. */
export interface TerminalReplay {
  text: string;
  end: number;
  open: boolean;
  code: number | null;
}

export interface TerminalSetOptions {
  /** Output, `end` being where it ends (characters since the shell started). */
  onData: (terminalId: string, text: string, end: number) => void;
  onExit: (terminalId: string, code: number | null) => void;
  /** Where `node-pty` comes from on Windows. */
  windowsPty?: WindowsPtyLoader | undefined;
  /** What the shell is chosen from; a test passes its own. */
  shellProbe?: ShellProbe | undefined;
  now?: (() => number) | undefined;
}

interface Live {
  info: TerminalInfo;
  pty: LivePty | undefined;
  kept: string;
  end: number;
  pending: string;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** A terminal size from a call. Out of range is the caller's error. */
export function terminalSize(
  cols: number | undefined,
  rows: number | undefined,
): { cols: number; rows: number } {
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
  return {
    cols: fit("cols", cols ?? TERMINAL_LIMITS.defaultCols),
    rows: fit("rows", rows ?? TERMINAL_LIMITS.defaultRows),
  };
}

/** The last `room` characters of `text`, not starting halfway through a surrogate pair. */
function tail(text: string, room: number): string {
  if (text.length <= room) return text;
  let start = text.length - room;
  const code = text.charCodeAt(start);
  if (code >= 0xdc00 && code <= 0xdfff) start += 1;
  return text.slice(start);
}

export class TerminalSet {
  readonly #options: TerminalSetOptions;
  readonly #terms = new Map<string, Live>();
  readonly #pendingExits = new Set<Promise<void>>();
  #disposed = false;

  constructor(options: TerminalSetOptions) {
    this.#options = options;
  }

  async open(input: {
    tag: string;
    cwd: string;
    cols?: number | undefined;
    rows?: number | undefined;
  }): Promise<TerminalInfo> {
    if (this.#disposed) throw new Error("terminals are closed");
    const size = terminalSize(input.cols, input.rows);
    const shell = findShell(this.#options.shellProbe ?? localShellProbe);
    const terminalId = randomUUID();
    const live: Live = {
      info: {
        terminalId,
        tag: input.tag,
        open: true,
        code: null,
        startedAt: (this.#options.now ?? Date.now)(),
      },
      pty: undefined,
      kept: "",
      end: 0,
      pending: "",
      timer: undefined,
    };
    this.#terms.set(terminalId, live);
    try {
      const pty = await openPty(
        {
          file: shell.file,
          args: shell.args,
          cwd: input.cwd,
          env: shell.env,
          cols: size.cols,
          rows: size.rows,
          onData: (text) => this.#output(live, text),
          onExit: (code) => this.#exited(live, code),
        },
        this.#options.windowsPty,
      );
      live.pty = pty;
      if (pty.settled !== undefined) {
        const tracked = pty.settled.finally(() => {
          this.#pendingExits.delete(tracked);
        });
        this.#pendingExits.add(tracked);
      }
    } catch (error) {
      this.#terms.delete(terminalId);
      throw error;
    }
    if (this.#disposed) {
      live.pty.kill();
      throw new Error("terminals are closed");
    }
    this.#prune(input.tag);
    return { ...live.info };
  }

  /** The terminals under `tag`, newest first. */
  list(tag: string): TerminalInfo[] {
    return [...this.#terms.values()]
      .filter((live) => live.info.tag === tag)
      .map((live) => ({ ...live.info }))
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  /** What a terminal kept, up to now; undefined when there is no such terminal. */
  attach(terminalId: string): TerminalReplay | undefined {
    const live = this.#terms.get(terminalId);
    if (live === undefined) return undefined;
    this.#flush(live);
    return {
      text: live.kept,
      end: live.end,
      open: live.info.open,
      code: live.info.code,
    };
  }

  input(terminalId: string, data: string): { ok: boolean } {
    const live = this.#running(terminalId);
    if (live === undefined) return { ok: false };
    if (Buffer.byteLength(data) > TERMINAL_LIMITS.maxInputBytes)
      throw new Error("terminal input is too large");
    if (data !== "") live.pty?.write(data);
    return { ok: true };
  }

  resize(terminalId: string, cols: number, rows: number): { ok: boolean } {
    const live = this.#running(terminalId);
    if (live === undefined) return { ok: false };
    const size = terminalSize(cols, rows);
    live.pty?.resize(size.cols, size.rows);
    return { ok: true };
  }

  /** End the shell and forget it. False when there was no such terminal. */
  close(terminalId: string): { closed: boolean } {
    const live = this.#terms.get(terminalId);
    if (live === undefined) return { closed: false };
    if (live.info.open) live.pty?.kill();
    if (live.timer !== undefined) clearTimeout(live.timer);
    this.#terms.delete(terminalId);
    return { closed: true };
  }

  /** End every shell: this process is going. */
  dispose(): void {
    this.#disposed = true;
    for (const id of [...this.#terms.keys()]) this.close(id);
  }

  /** End every shell and wait for their processes and ConPTY workers to exit. */
  async disposeAsync(): Promise<void> {
    this.dispose();
    if (this.#pendingExits.size > 0) {
      await Promise.allSettled([...this.#pendingExits]);
    }
  }

  #running(terminalId: string): Live | undefined {
    const live = this.#terms.get(terminalId);
    if (live === undefined || !live.info.open || this.#disposed)
      return undefined;
    return live;
  }

  /** Forget the ended terminals of a tag past the few kept. */
  #prune(tag: string): void {
    const ended = this.list(tag).filter((info) => !info.open);
    for (const info of ended.slice(TERMINAL_LIMITS.keepEnded))
      this.#terms.delete(info.terminalId);
  }

  #output(live: Live, text: string): void {
    if (this.#disposed || text === "") return;
    live.pending += text;
    if (live.pending.length >= TERMINAL_LIMITS.flushChars) {
      this.#flush(live);
      return;
    }
    if (live.timer !== undefined) return;
    const timer = setTimeout(() => this.#flush(live), TERMINAL_LIMITS.flushMs);
    timer.unref();
    live.timer = timer;
  }

  #flush(live: Live): void {
    if (live.timer !== undefined) {
      clearTimeout(live.timer);
      live.timer = undefined;
    }
    if (live.pending === "") return;
    const text = live.pending;
    live.pending = "";
    live.end += text.length;
    live.kept = tail(live.kept + text, TERMINAL_LIMITS.keepChars);
    if (this.#terms.get(live.info.terminalId) !== live) return;
    this.#options.onData(live.info.terminalId, text, live.end);
  }

  #exited(live: Live, code: number | null): void {
    if (!live.info.open || this.#disposed) return;
    this.#flush(live);
    live.info.open = false;
    live.info.code = code;
    if (this.#terms.get(live.info.terminalId) !== live) return;
    this.#options.onExit(live.info.terminalId, code);
    this.#prune(live.info.tag);
  }
}
