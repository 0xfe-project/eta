import type { Part } from "../../ui/components/layer-view";
import type { Look } from "../../ui/components/look";
import type { Entered, Row } from "./kinds/types";
import {
  Input,
  matchesKey,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { windowStart } from "../../ui/components/list-window";
import { keptIndex } from "../../ui/components/selection";
import { decisionGuard } from "../../ui/decision-guard";
import { letterStep } from "../../ui/keys";
import { oneLine } from "../../ui/text-width";

export interface ActionRowsOptions {
  rows: () => readonly Row[];
  sending: () => boolean;
  ready: () => boolean;
  onAct: (row: Row, entered: Entered) => void;
}

const MARKER = "❯ ";
const PASTE_START = "\u001B[200~";

export class ActionRows implements Part {
  focused = false;
  readonly takes = "rows";
  private readonly look: Look;
  private readonly options: ActionRowsOptions;
  private readonly input = new Input({ prompt: "" });
  private readonly checked = new Set<number>();
  private key: string | undefined;
  private index = 0;
  private height = Number.POSITIVE_INFINITY;

  constructor(look: Look, options: ActionRowsOptions) {
    this.look = look;
    this.options = options;
  }

  get selected(): Row | undefined {
    const rows = this.options.rows();
    this.index = keptIndex(
      rows.map((row) => row.key),
      this.key,
      this.index,
    );
    const row = rows[this.index];
    this.key = row?.key;
    return row;
  }

  get typed(): string {
    return this.input.getValue();
  }

  reset(): void {
    this.key = undefined;
    this.index = 0;
  }

  press(row: Row): void {
    this.options.onAct(row, {
      checked: this.checked,
      text: this.input.getValue(),
    });
  }

  fit(rows: number): void {
    this.height = rows;
  }

  invalidate(): void {}

  handleInput(data: string): void {
    const selected = this.selected;
    const rows = this.options.rows();
    const letter = rows.some((row) => row.input !== undefined)
      ? undefined
      : letterStep(data);
    if (letter !== undefined) {
      decisionGuard(this.look.tui).claim();
      this.move(rows, letter);
    } else if (matchesKey(data, "up")) this.move(rows, -1);
    else if (matchesKey(data, "down")) this.move(rows, 1);
    else if (selected === undefined) return;
    else if (matchesKey(data, "enter")) this.press(selected);
    else if (selected.check !== undefined) {
      if (matchesKey(data, "space")) this.toggle(selected.check);
    } else if (selected.input !== undefined && !this.options.sending())
      this.type(data);
    this.look.tui.requestRender();
  }

  private toggle(check: number): void {
    decisionGuard(this.look.tui).claim();
    if (!this.checked.delete(check)) this.checked.add(check);
  }

  private type(data: string): void {
    decisionGuard(this.look.tui).claim();
    this.input.handleInput(
      data.startsWith(PASTE_START) ? data.replaceAll("\n", " ") : data,
    );
  }

  render(width: number): string[] {
    const selected = this.selected;
    const rows = this.options.rows();
    const fits = rows.length <= this.height;
    const shown = fits ? rows.length : Math.max(1, this.height - 1);
    const start = windowStart(this.index, rows.length, shown);
    const typing =
      selected?.input === undefined
        ? rows.findIndex((row) => row.input !== undefined)
        : this.index;
    const lines = rows
      .slice(start, start + shown)
      .map((row, offset) =>
        this.line(
          row,
          width,
          start + offset === this.index,
          start + offset === typing,
        ),
      );
    return fits
      ? lines
      : [
          ...lines,
          this.look.styles.muted(`  (${this.index + 1}/${rows.length})`),
        ];
  }

  private move(rows: readonly Row[], step: -1 | 1): void {
    this.index = Math.max(0, Math.min(rows.length - 1, this.index + step));
    this.key = rows[this.index]?.key;
  }

  private line(
    row: Row,
    width: number,
    here: boolean,
    typing: boolean,
  ): string {
    const box =
      row.check === undefined
        ? ""
        : `[${this.checked.has(row.check) ? "x" : " "}] `;
    const head = `${here ? MARKER : "  "}${box}${oneLine(row.label)}`;
    let line = head;
    if (row.input !== undefined && typing) {
      this.input.focused = here && this.focused && !this.options.sending();
      const room = Math.max(1, width - visibleWidth(head));
      line += this.input.render(room)[0]?.trimEnd() ?? "";
    }
    const cut = truncateToWidth(line, width, "…");
    if (!this.options.ready()) return this.look.styles.muted(cut);
    return here ? this.look.styles.accent(cut) : cut;
  }
}
