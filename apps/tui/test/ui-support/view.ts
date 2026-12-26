/**
 * One view (or one component) on a real `TuiAltScreen` over a terminal that only remembers its
 * size. Keys go through pi-tui's `StdinBuffer`, as from a real terminal.
 */
import type { Component } from "@earendil-works/pi-tui";
import type { Locale, TuiConfig } from "../../src/config/types";
import type { View } from "../../src/extensions/types";
import type { Look } from "../../src/ui/components/look";
import { stripVTControlCharacters } from "node:util";
import { VStack } from "@earendil-works/pi-tui";
import { afterEach } from "vitest";
import { translatorFor } from "../../src/i18n/messages";
import { applyKeybindings } from "../../src/ui/keys";
import { createStyles } from "../../src/ui/styles";
import { testConfig } from "./config";
import { realDelay } from "./render";
import { FakeTerminal, TestScreen } from "./screen";

export interface ViewScreen {
  look: Look;
  /** The settings the look reads; assign to change them as `/config` would. */
  settings: { config: TuiConfig; locale: Locale };
  show: (view: View | Component) => void;
  /** The screen rows without colours, trailing spaces cut. */
  lines: () => string[];
  text: () => string;
  raw: () => readonly string[];
  cursor: () => { row: number; col: number } | undefined;
  press: (data: string) => Promise<void>;
  /** Bytes from the terminal, without drawing or waiting. */
  input: (data: string) => void;
  /** How many times the screen has drawn something new. */
  frames: () => number;
  /** A wheel step at a cell, zero-based; negative steps go up. */
  wheel: (steps: number, at?: { x: number; y: number }) => Promise<void>;
  resize: (columns: number, rows: number) => void;
  /** Draws what was asked for now. */
  draw: () => void;
}

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

const GLIDE_SETTLES_MS = 200;
const PAGE_KEYS = new Set(["\u001B[5~", "\u001B[6~"]);

class Holder extends VStack implements View {
  private readonly child: Component;

  constructor(child: Component) {
    super();
    this.child = child;
    this.addChild(child, { shrink: 1 });
    if ("focused" in child) child.focused = true;
  }

  takesKey(data: string): boolean {
    return PAGE_KEYS.has(data);
  }

  handleInput(data: string): void {
    this.child.handleInput?.(data);
  }

  dispose(): void {}
}

function isView(component: View | Component): component is View {
  return "dispose" in component;
}

export function viewScreen(
  options: {
    columns?: number;
    rows?: number;
    locale?: Locale;
    config?: TuiConfig;
    flashed?: (text: string) => void;
  } = {},
): ViewScreen {
  const settings = {
    config: options.config ?? testConfig(),
    locale: options.locale ?? ("en" as Locale),
  };
  applyKeybindings(settings.config.keybindings);
  const terminal = new FakeTerminal(options.columns ?? 80, options.rows ?? 24);
  const screen = new TestScreen(terminal, true);
  let shown: View | undefined;
  screen.delegate = {
    ...screen.delegate,
    take: (data) => {
      if (!shown?.takesKey?.(data)) return false;
      shown.handleInput?.(data);
      screen.requestRender();
      return true;
    },
    selection: (selected) => shown?.copyText?.(selected) ?? selected,
    flashed: (failure) =>
      options.flashed?.(failure ?? shown?.copiedNotice?.() ?? "Copied!"),
  };
  screen.setLayoutRoot(new VStack());
  screen.take();
  stops.push(() => screen.end());
  const look: Look = {
    tui: screen,
    styles: createStyles(() => settings.config.theme, {}),
    messages: (catalog) => (key, params) =>
      translatorFor(catalog, settings.locale)(key, params),
  };
  const draw = () => screen.renderNow();
  const raw = () => screen.getScreenLines();
  const lines = () =>
    raw().map((line) => stripVTControlCharacters(line).trimEnd());
  return {
    look,
    settings,
    show: (component) => {
      shown = isView(component) ? component : new Holder(component);
      screen.setLayoutRoot(shown);
      screen.setFocus(shown);
      draw();
    },
    lines,
    text: () => lines().join("\n"),
    raw,
    cursor: () => screen.cursorCell,
    input: (data) => terminal.input(data),
    frames: () => screen.frames.length,
    press: async (data) => {
      terminal.input(data);
      if (data === "\u001B") await realDelay(30);
      draw();
    },
    wheel: async (steps, at = { x: 1, y: 1 }) => {
      const button = steps < 0 ? 64 : 65;
      for (let i = 0; i < Math.abs(steps); i += 1) {
        terminal.input(`\u001B[<${button};${at.x + 1};${at.y + 1}M`);
        await realDelay(2);
      }
      await realDelay(GLIDE_SETTLES_MS);
      draw();
    },
    resize: (columns, rows) => {
      terminal.resize(columns, rows);
      draw();
    },
    draw,
  };
}
