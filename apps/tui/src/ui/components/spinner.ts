import type { Part } from "./layer-view";
import type { Look } from "./look";
import { Loader } from "@earendil-works/pi-tui";

export class Spinner implements Part {
  readonly takes = "nothing";
  private loader: Loader | undefined;
  private message = "";
  private turning = false;
  private drawn = true;
  private disposed = false;

  private readonly look: Look;
  private readonly waiting: () => string | undefined;

  constructor(look: Look, waiting: () => string | undefined) {
    this.look = look;
    this.waiting = waiting;
  }

  render(width: number): string[] {
    const message = this.disposed ? undefined : this.waiting();
    if (message === undefined || message === "") {
      this.stop();
      return message === undefined ? [] : [""];
    }
    if (this.loader === undefined) {
      this.message = message;
      const { styles } = this.look;
      this.loader = new Loader(
        this.look.tui,
        styles.accent,
        (text) => {
          this.ticked();
          return styles.muted(text);
        },
        message,
      );
    } else if (!this.turning) this.loader.start();
    if (message !== this.message) {
      this.message = message;
      this.loader.setMessage(message);
    }
    this.turning = true;
    this.drawn = true;
    return this.loader
      .render(width + 2)
      .slice(1)
      .map((line) => line.replace(/^ /, "").trimEnd());
  }

  invalidate(): void {
    this.loader?.invalidate();
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
  }

  private ticked(): void {
    if (!this.drawn) queueMicrotask(() => this.stop());
    this.drawn = false;
  }

  private stop(): void {
    this.turning = false;
    this.loader?.stop();
  }
}
