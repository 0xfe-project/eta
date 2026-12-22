import type { TUI } from "@earendil-works/pi-tui";
import type { Source } from "./source";
import type { View } from "./types";

export class Lifecycle {
  private releases: (() => void)[] = [];
  private ended = false;
  private readonly tui: TUI;

  constructor(tui: TUI) {
    this.tui = tui;
  }

  get disposed(): boolean {
    return this.ended;
  }

  own(release: () => void): void {
    if (this.ended) release();
    else this.releases.push(release);
  }

  watch<T>(source: Source<T>, listener: (value: T) => void): void {
    if (this.ended) return;
    this.own(
      source.subscribe(() => {
        listener(source.get());
        this.redraw();
      }),
    );
    listener(source.get());
  }

  redraw(): void {
    if (!this.ended) this.tui.requestRender();
  }

  dispose(): void {
    if (this.ended) return;
    this.ended = true;
    const failures: unknown[] = [];
    for (const release of this.releases.splice(0).reverse()) {
      try {
        release();
      } catch (failure) {
        failures.push(failure);
      }
    }
    if (failures.length > 0) throw failures[0];
  }
}

export class ViewBase implements View {
  focused = false;
  private readonly lifecycle: Lifecycle;

  constructor(tui: TUI) {
    this.lifecycle = new Lifecycle(tui);
  }

  render(_width: number): string[] {
    return [];
  }

  invalidate(): void {}

  own(release: () => void): void {
    this.lifecycle.own(release);
  }

  watch<T>(source: Source<T>, listener: (value: T) => void): void {
    this.lifecycle.watch(source, listener);
  }

  redraw(): void {
    this.lifecycle.redraw();
  }

  dispose(): void {
    this.lifecycle.dispose();
  }
}
