import type { Styles } from "../styles";
import { getKeybindings } from "@earendil-works/pi-tui";
import { letterStep } from "../keys";

export interface Choice {
  label: string;
  hint?: string;
}

const HINT_INDENT = "     ";

export class Choices {
  private marked = 0;
  private readonly choices: () => readonly Choice[];
  private readonly act: (index: number) => void;

  constructor(choices: () => readonly Choice[], act: (index: number) => void) {
    this.choices = choices;
    this.act = act;
  }

  get count(): number {
    return this.choices().length;
  }

  choose(index: number): void {
    this.act(index);
  }

  markedRow(): number {
    return this.choices()
      .slice(0, this.marked)
      .reduce((rows, { hint }) => rows + (hint === undefined ? 1 : 2), 0);
  }

  handleInput(data: string): void {
    const keys = getKeybindings();
    const count = this.choices().length;
    const letter = letterStep(data);
    if (keys.matches(data, "tui.select.up") || letter === -1)
      this.marked = Math.max(0, this.marked - 1);
    else if (keys.matches(data, "tui.select.down") || letter === 1)
      this.marked = Math.min(count - 1, this.marked + 1);
    else if (keys.matches(data, "tui.select.confirm")) this.choose(this.marked);
    else if (/^[1-9]$/.test(data) && Number(data) <= count)
      this.choose(Number(data) - 1);
  }

  lines(styles: Styles): string[] {
    return this.choices().flatMap(({ label, hint }, index) => {
      const marked = index === this.marked;
      const line = `${marked ? "› " : "  "}${index + 1}. ${label}`;
      return [
        marked ? styles.bold(styles.accent(line)) : line,
        ...(hint === undefined ? [] : [styles.muted(`${HINT_INDENT}${hint}`)]),
      ];
    });
  }
}
