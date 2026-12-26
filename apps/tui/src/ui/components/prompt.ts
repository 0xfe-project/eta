import type { Followed, Part } from "./layer-view";
import type { Look } from "./look";
import {
  getKeybindings,
  Input,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { decisionGuard } from "../decision-guard";

export interface PromptOptions {
  label: () => string;
  onSubmit: (value: string) => void;
  onCancel: () => void;
  masked?: boolean;
  help?: () => string | undefined;
  error?: () => string | undefined;
  busy?: () => string | undefined;
  initialValue?: string;
}

const PROMPT = "› ";
const CURSOR_MOVES = [
  "tui.editor.cursorLeft",
  "tui.editor.cursorRight",
  "tui.editor.cursorWordLeft",
  "tui.editor.cursorWordRight",
  "tui.editor.cursorLineStart",
  "tui.editor.cursorLineEnd",
] as const;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export class Prompt implements Part {
  focused = false;
  readonly takes = "text";
  private readonly input = new Input({ prompt: PROMPT });
  private inputRow = 0;

  private readonly look: Look;
  private readonly options: PromptOptions;

  constructor(look: Look, options: PromptOptions) {
    this.look = look;
    this.options = options;
    this.input.setValue(options.initialValue ?? "");
    this.input.onEscape = () => options.onCancel();
    this.input.onSubmit = (value) => {
      const trimmed = value.trim();
      if (trimmed !== "") options.onSubmit(trimmed);
    };
  }

  handleInput(data: string): void {
    const keys = getKeybindings();
    if (this.options.busy?.() !== undefined) {
      if (keys.matches(data, "tui.select.cancel")) this.options.onCancel();
      else decisionGuard(this.look.tui).unheard(data);
      return;
    }
    if (this.options.masked && CURSOR_MOVES.some((m) => keys.matches(data, m)))
      return;
    decisionGuard(this.look.tui).claim();
    this.input.handleInput(data);
    this.look.tui.requestRender();
  }

  follow(): Followed {
    return { row: this.inputRow, at: this.input.getValue().length };
  }

  invalidate(): void {}

  render(width: number): string[] {
    const { styles } = this.look;
    const wrapped = (text: string) => wrapTextWithAnsi(text, width);
    const busy = this.options.busy?.();
    const note = busy ?? this.options.help?.();
    const error = this.options.error?.();
    const label = wrapped(styles.bold(this.options.label()));
    this.inputRow = label.length;
    return [
      ...label,
      ...this.drawInput(width, busy === undefined && this.focused),
      ...(note === undefined ? [] : wrapped(styles.muted(note))),
      ...(error === undefined ? [] : wrapped(styles.error(error))),
    ];
  }

  private drawInput(width: number, focused: boolean): string[] {
    let shown = this.input;
    if (this.options.masked) {
      shown = new Input({ prompt: PROMPT });
      const length = [...graphemes.segment(this.input.getValue())].length;
      shown.setValue("*".repeat(length));
    }
    shown.focused = focused;
    return shown
      .render(width)
      .map((line) => line.replace(PROMPT, this.look.styles.accent(PROMPT)));
  }
}
