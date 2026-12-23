import type { Terminal } from "@earendil-works/pi-tui";
import { StdinBuffer } from "@earendil-works/pi-tui";
import { EtaScreen } from "../../src/ui/screen";

export class FakeTerminal implements Terminal {
  readonly kittyProtocolActive = false;
  written = "";
  starts = 0;
  running = false;
  columns: number;
  rows: number;
  private readonly buffer = new StdinBuffer();
  private resized: () => void = () => {};

  constructor(columns = 100, rows = 30) {
    this.columns = columns;
    this.rows = rows;
  }

  start(onInput: (data: string) => void, onResize: () => void): void {
    this.starts += 1;
    this.running = true;
    this.resized = onResize;
    this.buffer.removeAllListeners();
    this.buffer.on("data", onInput);
    this.buffer.on("paste", (text) => onInput(`\u001B[200~${text}\u001B[201~`));
    this.write("\u001B[?2004h");
  }

  stop(): void {
    this.write("\u001B[?2004l");
    this.running = false;
    this.buffer.removeAllListeners();
    this.resized = () => {};
  }

  input(data: string): void {
    this.buffer.process(data);
  }

  resize(columns: number, rows: number): void {
    this.columns = columns;
    this.rows = rows;
    this.resized();
  }

  drainInput(): Promise<void> {
    return Promise.resolve();
  }

  write(data: string): void {
    this.written += data;
  }

  hideCursor(): void {
    this.write("\u001B[?25l");
  }

  showCursor(): void {
    this.write("\u001B[?25h");
  }

  moveBy(): void {}
  clearLine(): void {}
  clearFromCursor(): void {}
  clearScreen(): void {}
  setTitle(title: string): void {
    this.write(`\u001B]0;${title.replace(/\p{Cc}/gu, " ")}\u0007`);
  }

  setProgress(): void {}
  setProgramStatus(): void {}
}

export interface CursorCell {
  row: number;
  col: number;
}

interface Pending {
  renderRequested: boolean;
  stopped: boolean;
}

const TRAILING = new RegExp(
  ` +((?:${String.fromCharCode(27)}\\[[0-9;]*m|${String.fromCharCode(27)}\\]8;;${String.fromCharCode(7)})*)$`,
);

export class TestScreen extends EtaScreen {
  declare readonly frames: string[];
  declare cursorCell: CursorCell | undefined;
  declare everyFrame: boolean | undefined;

  constructor(terminal: Terminal, mouse: boolean) {
    super(terminal, mouse);
    Object.defineProperty(this, "frames", { value: [] });
  }

  override requestRender(force?: boolean): void {
    super.requestRender(force);
    if (!this.everyFrame) return;
    queueMicrotask(() => {
      if (this.pending) this.renderNow();
    });
  }

  get pending(): boolean {
    const { renderRequested, stopped } = this as unknown as Pending;
    return renderRequested && !stopped;
  }

  text(): string {
    return this.getScreenLines()
      .map((line) => line.replace(TRAILING, "$1"))
      .join("\n");
  }

  protected override extractCursorPosition(
    lines: string[],
    height: number,
  ): CursorCell | null {
    const cursor = super.extractCursorPosition(lines, height);
    this.cursorCell = cursor ?? undefined;
    return cursor;
  }

  protected override doRender(): void {
    super.doRender();
    const text = this.text();
    if (this.frames && text !== this.frames.at(-1)) this.frames.push(text);
  }
}
