import type { Styles } from "../styles";
import { getKeybindings } from "@earendil-works/pi-tui";

export interface Choice {
  label: string;
  hint?: string;
}

const HINT_INDENT = "     ";

export class Choices {
  private marked = 0;
  private readonly choices: () => readonly Choice[];
  private readonly choose: (index: number) => void;

  constructor(
    choices: () => readonly Choice[],
    choose: (index: number) => void,
  ) {
    this.choices = choices;
    this.choose = choose;
  }

  handleInput(data: string): void {
    const keys = getKeybindings();
    const count = this.choices().length;
    if (keys.matches(data, "tui.select.up"))
      this.marked = Math.max(0, this.marked - 1);
    else if (keys.matches(data, "tui.select.down"))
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
