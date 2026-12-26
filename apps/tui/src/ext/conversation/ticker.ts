const SECOND_MS = 1000;

export class Ticker {
  private timer: ReturnType<typeof setInterval> | undefined;
  private shown: string | undefined;
  private asked = false;
  private readonly current: () => string | undefined;
  private readonly redraw: () => void;

  constructor(current: () => string | undefined, redraw: () => void) {
    this.current = current;
    this.redraw = redraw;
  }

  drew(shown: string | undefined, counting: boolean): void {
    this.shown = shown;
    this.asked = false;
    if (!counting) this.stop();
    else this.timer ??= setInterval(() => this.tick(), SECOND_MS);
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private tick(): void {
    if (this.asked) return this.stop();
    if (this.current() === this.shown) return;
    this.asked = true;
    this.redraw();
  }
}
