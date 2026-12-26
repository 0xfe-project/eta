import type { AppDeps } from "../../src/ui/app";
import { stripVTControlCharacters } from "node:util";
import { expect, vi } from "vitest";
import { createApp } from "../../src/ui/app";
import { FakeTerminal, TestScreen } from "./screen";

const realSetTimeout = globalThis.setTimeout;
const ESCAPE_SETTLES_MS = 40;

export function realDelay(ms: number): Promise<void> {
  return new Promise((resolve) => realSetTimeout(resolve, ms));
}

const live = new Set<TestScreen>();

/** Waits until `text` has `words`. A fixed pause reads too early on a machine that is busy. */
export function shown(text: () => string, words: string): Promise<void> {
  return vi.waitFor(() => expect(text()).toContain(words), 5_000);
}

export async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1)
    await new Promise<void>((resolve) => setImmediate(resolve));
  for (const screen of live) if (screen.pending) screen.renderNow();
}

export const KEYS = {
  enter: "\r",
  escape: "\u001B",
  up: "\u001B[A",
  down: "\u001B[B",
  left: "\u001B[D",
  right: "\u001B[C",
  altLeft: "\u001B[1;3D",
  altRight: "\u001B[1;3C",
  tab: "\t",
  backspace: "\u007F",
  ctrlC: "\u0003",
  ctrlW: "\u0017",
  alt: (char: string) => `\u001B${char}`,
  paste: (text: string) => `\u001B[200~${text}\u001B[201~`,
} as const;

export interface Rendered {
  lastFrame: () => string;
  stdout: {
    readonly columns: number;
    readonly rows: number;
    readonly frames: readonly string[];
    resize: (columns: number, rows: number) => void;
  };
  press: (data: string) => Promise<void>;
  type: (text: string) => Promise<void>;
  resize: (columns: number, rows: number) => void;
  unmount: () => void;
}

export interface RenderedRoot extends Rendered {
  screen: TestScreen;
  terminal: FakeTerminal;
}

export function renderRoot(
  deps: AppDeps,
  size: { columns?: number; rows?: number } = {},
): RenderedRoot {
  const terminal = new FakeTerminal(size.columns ?? 100, size.rows ?? 30);
  const screen = new TestScreen(terminal, deps.initialConfig.config.mouse);
  const app = createApp(screen, deps);
  live.add(screen);
  screen.renderNow();
  const resize = (columns: number, rows: number) => {
    terminal.resize(columns, rows);
    screen.renderNow();
  };
  const press = async (data: string): Promise<void> => {
    terminal.input(data);
    if (data === KEYS.escape) await realDelay(ESCAPE_SETTLES_MS);
    await flush();
  };
  return {
    screen,
    terminal,
    lastFrame: () => {
      if (screen.pending) screen.renderNow();
      return screen.text();
    },
    stdout: {
      get columns() {
        return terminal.columns;
      },
      get rows() {
        return terminal.rows;
      },
      frames: screen.frames,
      resize,
    },
    press,
    type: async (text) => {
      for (const char of text) await press(char);
    },
    resize,
    unmount: () => {
      app.dispose();
      screen.end();
      live.delete(screen);
    },
  };
}

export function plain(rendered: Pick<Rendered, "lastFrame">): string {
  return stripVTControlCharacters(rendered.lastFrame());
}
