import type { Component } from "@earendil-works/pi-tui";
import { truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { oneLine } from "../text-width";

export class Lines implements Component {
  private readonly content: (width: number) => string | readonly string[];

  constructor(content: (width: number) => string | readonly string[]) {
    this.content = content;
  }

  render(width: number): string[] {
    const content = this.content(width);
    return typeof content === "string"
      ? wrapTextWithAnsi(content, width)
      : content.map((line) => truncateToWidth(oneLine(line), width, "…"));
  }

  invalidate(): void {}
}
