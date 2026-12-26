import type { Component, Terminal } from "@earendil-works/pi-tui";
import type { NotifySetting } from "../config/types";
import { isKeyRelease, TuiAltScreen } from "@earendil-works/pi-tui";
import { attempt } from "./attempt";
import { copyToClipboard } from "./clipboard";
import { ARROW, controlStep } from "./keys";
import { cleanPaste } from "./paste";
import { withoutQuietFrames } from "./quiet-frames";
import { translatedSearchLines } from "./search-texts";
import { TerminalPresence } from "./terminal-presence";

export interface ScreenDelegate {
  take: (data: string) => boolean;
  selection: (selected: string) => string;
  flashed: (failure: string | undefined) => void;
  searchPlaceholder: () => string;
  noMatches: () => string;
  copyFailed: () => string;
}

interface Internals {
  mouseEnabled: boolean;
  getRenderInterval: () => number;
  viewChangeRequested: boolean;
  closeSearch: () => void;
}

const ESCAPE = String.fromCharCode(27);
const ESCAPE_TWICE = ESCAPE + ESCAPE;
const FRAME_MS = Math.ceil(1000 / 30);
const WHEEL_ROWS = 3;
const COPIED = "Copied!";
const LINE_BREAKS = /\r\n|[\n\r\v\f\u0085]/g;
const MOUSE_OFF =
  "\u001B[?1006l\u001B[?1004l\u001B[?1003l\u001B[?1002l\u001B[?1000l";
const MOUSE_ON = new RegExp(`${ESCAPE}\\[\\?100\\dh`, "g");
const WRAP_ON = "\u001B[?7h";
const LEAVE_SCREEN = "\u001B[?1049l\u001B[?25h";

const SGR_MOUSE = new RegExp(`^${ESCAPE}\\[<(\\d+);\\d+;\\d+(m)$`, "i");
const MOUSE_NO_BUTTON = 3;
const MOUSE_MOTION = 32;
const MOUSE_WHEEL = 64;

type InputKind = "typed" | "press" | "held" | "passive";

function inputKind(data: string): InputKind {
  const mouse = SGR_MOUSE.exec(data);
  if (mouse === null) return "typed";
  const button = Number(mouse[1]);
  if ((button & MOUSE_WHEEL) !== 0) return "passive";
  if ((button & MOUSE_MOTION) !== 0)
    return (button & MOUSE_NO_BUTTON) === MOUSE_NO_BUTTON ? "passive" : "held";
  return mouse[2] === "M" ? "press" : "held";
}

const UNDECIDED: ScreenDelegate = {
  take: () => false,
  selection: (selected) => selected,
  flashed: () => {},
  searchPlaceholder: () => "",
  noMatches: () => "",
  copyFailed: () => "Copy failed",
};

export class EtaScreen extends TuiAltScreen {
  delegate: ScreenDelegate = UNDECIDED;
  chromeRows = 0;
  private owning = false;
  private lent = false;
  private turns: Promise<unknown> = Promise.resolve();
  private ended = false;
  private mouseModes = "";
  private readonly actionListeners = new Set<() => void>();
  private readonly presence: TerminalPresence;

  constructor(terminal: Terminal, mouse: boolean) {
    super(terminal, true, undefined, {
      mouse,
      wheelScrollLines: WHEEL_ROWS,
      copySelection: async (selected) => {
        const copied = await copyToClipboard(this.delegate.selection(selected));
        return copied || this.delegate.copyFailed();
      },
    });
    this.presence = new TerminalPresence({
      write: terminal.write.bind(terminal),
      setTitle: (title) => terminal.setTitle(title),
    });
    terminal.write = withoutQuietFrames(terminal.write.bind(terminal));
    const start = terminal.start.bind(terminal);
    terminal.start = (onInput, onResize) =>
      start((data) => {
        const keys =
          data === ESCAPE_TWICE ? [ESCAPE, ESCAPE] : [cleanPaste(data)];
        for (const key of keys) this.receive(key, onInput);
      }, onResize);
    const interval = this.internals.getRenderInterval.bind(this);
    this.internals.getRenderInterval = () =>
      this.internals.viewChangeRequested
        ? interval()
        : Math.max(FRAME_MS, interval());
  }

  onUserAction(listener: () => void): () => void {
    this.actionListeners.add(listener);
    return () => this.actionListeners.delete(listener);
  }

  private receive(key: string, onInput: (data: string) => void): void {
    if (this.presence.hear(key) || isKeyRelease(key)) {
      onInput(key);
      return;
    }
    const step = controlStep(key);
    if (step !== undefined && this.takesListKeys()) key = ARROW[step];
    const kind = inputKind(key);
    if (kind === "typed" || kind === "press")
      for (const listener of this.actionListeners) listener();
    if (this.delegate.take(key)) return;
    onInput(key);
    if (kind === "press" || kind === "held") this.requestViewRender();
  }

  private takesListKeys(): boolean {
    const focused = this.getFocusedComponent() as {
      takesListKeys?: () => boolean;
    } | null;
    return focused?.takesListKeys?.() === true;
  }

  get areaRows(): number {
    return Math.max(0, this.terminal.rows - this.chromeRows);
  }

  take(): void {
    if (this.owning || this.lent || this.ended) return;
    this.owning = true;
    this.start();
    this.presence.enter(this.internals.mouseEnabled);
    this.requestRender(true);
  }

  restore(): void {
    if (!this.owning) return;
    this.owning = false;
    attempt(() => this.presence.leave());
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

  setTitle(title: string): void {
    this.presence.setTitle(title);
  }

  setNotify(notify: NotifySetting): void {
    this.presence.setNotify(notify);
  }

  alert(message: string): void {
    this.presence.alert(message);
  }

  releaseMouse(): void {
    this.presence.giveUpFocusReports();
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
    try {
      this.restore();
      this.lent = true;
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

  override flash(message: string): void {
    this.delegate.flashed(message === COPIED ? undefined : message);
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
