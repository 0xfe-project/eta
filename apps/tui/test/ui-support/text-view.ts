import type { TUI } from "@earendil-works/pi-tui";
import { ViewBase } from "../../src/extensions/view";

export class TextView extends ViewBase {
  private readonly text: () => string;

  constructor(tui: TUI, text: string | (() => string)) {
    super(tui);
    this.text = typeof text === "string" ? () => text : text;
  }

  override render(): string[] {
    return [this.text()];
  }
}
