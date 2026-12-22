import type { Component } from "@earendil-works/pi-tui";
import type { Look } from "../../ui/components/look";
import type { Action } from "./rules";
import {
  Input,
  matchesKey,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { windowStart } from "../../ui/components/list-window";
import { keptIndex } from "../../ui/components/selection";
import { oneLine } from "../../ui/text-width";
import { actionKey } from "./rules";

export interface Entered {
  checked: ReadonlySet<number>;
  text: string;
}

export interface ActionRowsOptions {
  actions: () => readonly Action[];
  label: (action: Action) => string;
  multi: () => boolean;
  sending: () => boolean;
  onAct: (action: Action, entered: Entered) => void;
}

const MARKER = "❯ ";
const PASTE_START = "\u001B[200~";

export class ActionRows implements Component {
  focused = false;
  private readonly look: Look;
  private readonly options: ActionRowsOptions;
  private readonly input = new Input({ prompt: "" });
  private readonly checked = new Set<number>();
  private key: string | undefined;
  private index = 0;
  private rows = Number.POSITIVE_INFINITY;

  constructor(look: Look, options: ActionRowsOptions) {
    this.look = look;
    this.options = options;
  }

  get selected(): Action | undefined {
    const actions = this.options.actions();
    this.index = keptIndex(actions.map(actionKey), this.key, this.index);
    const action = actions[this.index];
    this.key = action && actionKey(action);
    return action;
  }

  reset(): void {
    this.key = undefined;
    this.index = 0;
  }

  fit(rows: number): void {
    this.rows = rows;
  }

  invalidate(): void {}

  handleInput(data: string): void {
    const selected = this.selected;
    const actions = this.options.actions();
    if (matchesKey(data, "up")) this.move(actions, -1);
    else if (matchesKey(data, "down")) this.move(actions, 1);
    else if (selected === undefined) return;
    else if (matchesKey(data, "enter"))
      this.options.onAct(selected, {
        checked: this.checked,
        text: this.input.getValue(),
      });
    else if (selected.kind === "option" && this.options.multi()) {
      if (matchesKey(data, "space") && !this.checked.delete(selected.index))
        this.checked.add(selected.index);
    } else if (selected.kind === "text" && !this.options.sending())
      this.input.handleInput(
        data.startsWith(PASTE_START) ? data.replaceAll("\n", " ") : data,
      );
    this.look.tui.requestRender();
  }

  render(width: number): string[] {
    const selected = this.selected;
    const actions = this.options.actions();
    const fits = actions.length <= this.rows;
    const shown = fits ? actions.length : Math.max(1, this.rows - 1);
    const start = windowStart(this.index, actions.length, shown);
    const typing =
      selected?.kind === "text"
        ? this.index
        : actions.findIndex((action) => action.kind === "text");
    const lines = actions
      .slice(start, start + shown)
      .map((action, offset) =>
        this.row(
          action,
          width,
          start + offset === this.index,
          start + offset === typing,
        ),
      );
    return fits
      ? lines
      : [
          ...lines,
          this.look.styles.muted(`  (${this.index + 1}/${actions.length})`),
        ];
  }

  private move(actions: readonly Action[], step: -1 | 1): void {
    this.index = Math.max(0, Math.min(actions.length - 1, this.index + step));
    const action = actions[this.index];
    this.key = action && actionKey(action);
  }

  private row(
    action: Action,
    width: number,
    here: boolean,
    typing: boolean,
  ): string {
    const box =
      action.kind === "option" && this.options.multi()
        ? `[${this.checked.has(action.index) ? "x" : " "}] `
        : "";
    const head = `${here ? MARKER : "  "}${box}${oneLine(this.options.label(action))}`;
    let line = head;
    if (action.kind === "text" && typing) {
      this.input.focused = here && this.focused && !this.options.sending();
      const room = Math.max(1, width - visibleWidth(head));
      line += this.input.render(room)[0]?.trimEnd() ?? "";
    }
    const cut = truncateToWidth(line, width, "…");
    return here ? this.look.styles.accent(cut) : cut;
  }
}
