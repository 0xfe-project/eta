import type { Component, Terminal } from "@earendil-works/pi-tui";
import { isKeyRelease, TuiAltScreen } from "@earendil-works/pi-tui";
import { copyToClipboard } from "./clipboard";
import { cleanPaste } from "./paste";
import { translatedSearchLines } from "./search-texts";

export interface ScreenDelegate {
  take: (data: string) => boolean;
  selection: (selected: string) => string;
  copied: () => string;
  searchPlaceholder: () => string;
  noMatches: () => string;
  copyFailed: () => string;
}

interface Internals {
  mouseEnabled: boolean;
  getRenderInterval: () => number;
  closeSearch: () => void;
}

const ESCAPE = String.fromCharCode(27);
const ESCAPE_TWICE = ESCAPE + ESCAPE;
const FRAME_MS = Math.ceil(1000 / 30);
const WHEEL_ROWS = 3;
const COPIED = "Copied!";
const LINE_BREAKS = /\r\n|[\n\r\v\f]/g;
const MOUSE_OFF =
  "\u001B[?1006l\u001B[?1004l\u001B[?1003l\u001B[?1002l\u001B[?1000l";
const MOUSE_ON = new RegExp(`${ESCAPE}\\[\\?100\\dh`, "g");
const WRAP_ON = "\u001B[?7h";
const LEAVE_SCREEN = "\u001B[?1049l\u001B[?25h";

const UNDECIDED: ScreenDelegate = {
  take: () => false,
  selection: (selected) => selected,
  copied: () => COPIED,
  searchPlaceholder: () => "",
  noMatches: () => "",
  copyFailed: () => "Copy failed",
};

function attempt(step: () => void): void {
  try {
    step();
  } catch {}
}

export class EtaScreen extends TuiAltScreen {
  delegate: ScreenDelegate = UNDECIDED;
  chromeRows = 0;
  private owning = false;
  private lent = false;
  private turns: Promise<unknown> = Promise.resolve();
  private ended = false;
  private mouseModes = "";

  constructor(terminal: Terminal, mouse: boolean) {
    super(terminal, true, undefined, {
      mouse,
      wheelScrollLines: WHEEL_ROWS,
      copySelection: async (selected) => {
        const copied = await copyToClipboard(this.delegate.selection(selected));
        return copied || this.delegate.copyFailed();
      },
    });
    const start = terminal.start.bind(terminal);
    terminal.start = (onInput, onResize) =>
      start((data) => {
        const keys =
          data === ESCAPE_TWICE ? [ESCAPE, ESCAPE] : [cleanPaste(data)];
        for (const key of keys)
          if (isKeyRelease(key) || !this.delegate.take(key)) onInput(key);
      }, onResize);
    const interval = this.internals.getRenderInterval.bind(this);
    this.internals.getRenderInterval = () => Math.max(FRAME_MS, interval());
  }

  get areaRows(): number {
    return Math.max(0, this.terminal.rows - this.chromeRows);
  }

  take(): void {
    if (this.owning || this.lent || this.ended) return;
    this.owning = true;
    this.start();
    this.requestRender(true);
  }

  restore(): void {
    if (!this.owning) return;
    this.owning = false;
    try {
      this.stop({ preserveScreen: true });
    } catch (error) {
      attempt(() => this.terminal.write(`${MOUSE_OFF}${WRAP_ON}`));
      attempt(() => this.terminal.showCursor());
      attempt(() => this.terminal.stop());
      attempt(() => this.terminal.write(LEAVE_SCREEN));
      throw error;
    }
  }

  end(): void {
    this.ended = true;
    this.restore();
  }

  releaseMouse(): void {
    if (!this.internals.mouseEnabled) return;
    this.internals.mouseEnabled = false;
    if (this.owning) this.terminal.write(MOUSE_OFF);
  }

  setMouse(enabled: boolean): void {
    if (this.ended || this.internals.mouseEnabled === enabled) return;
    const wasOwning = this.owning;
    this.restore();
    this.internals.mouseEnabled = enabled;
    if (wasOwning) this.take();
  }

  handOver<T>(run: () => Promise<T>): Promise<T> {
    const turn = this.turns.then(() => this.lend(run));
    this.turns = turn.catch(() => {});
    return turn;
  }

  private async lend<T>(run: () => Promise<T>): Promise<T> {
    if (this.owning) await this.terminal.drainInput();
    this.restore();
    this.lent = true;
    try {
      return await run();
    } finally {
      this.lent = false;
      this.take();
    }
  }

  protected override beforeTerminalStart(): void {
    const { write } = this.terminal;
    let opening = "";
    this.terminal.write = (data) => {
      opening += data;
      write.call(this.terminal, data);
    };
    try {
      super.beforeTerminalStart();
    } finally {
      this.terminal.write = write;
    }
    this.mouseModes = (opening.match(MOUSE_ON) ?? []).join("");
  }

  protected override afterTerminalStart(): void {
    super.afterTerminalStart();
    if (this.mouseModes !== "") this.terminal.write(this.mouseModes);
  }

  protected override prepareTextLine(line: string): string {
    return super.prepareTextLine(line.replace(LINE_BREAKS, " "));
  }

  protected override resolveMouseFocusTarget(component: Component): Component {
    const floating = super.resolveMouseFocusTarget(component);
    return floating === component
      ? (this.getFocusedComponent() ?? component)
      : floating;
  }

  closeFloating(): void {
    if (this.hasOverlay()) this.internals.closeSearch.call(this);
  }

  override flash(message: string, durationMs?: number): void {
    super.flash(
      message === COPIED ? this.delegate.copied() : message,
      durationMs,
    );
  }

  override showOverlay(
    component: Component,
    options?: Parameters<TuiAltScreen["showOverlay"]>[1],
  ): ReturnType<TuiAltScreen["showOverlay"]> {
    const render = component.render.bind(component);
    component.render = (width) =>
      translatedSearchLines(render(width), {
        placeholder: this.delegate.searchPlaceholder(),
        noMatches: this.delegate.noMatches(),
      });
    return super.showOverlay(component, options);
  }

  private get internals(): Internals {
    return this as unknown as Internals;
  }
}
