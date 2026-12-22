import type {
  SelectList,
  TUI,
  TuiMouseEvent,
  TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import type { TuiConfig } from "../../../config/types";
import type { Styles } from "../../../ui/styles";
import type { PasteRange } from "../contract";
import type { CompletionContext } from "./provider";
import {
  CURSOR_MARKER,
  Editor,
  getKeybindings,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { areaRows } from "../../../ui/components/area";
import { matchesAction } from "../../../ui/keys";
import { truncateToWidth } from "../../../ui/text-width";
import { outgoing } from "./paste";
import { CompletionProvider } from "./provider";

export interface Written {
  text: string;
  pastes: ReadonlyMap<number, string>;
}

export interface Submitted {
  text: string;
  pastes: readonly PasteRange[];
  written: Written;
  mode: "queue" | "steer";
}

export interface ComposerHost extends Omit<CompletionContext, "refresh"> {
  keybindings: () => TuiConfig["keybindings"];
  hint: () => string;
  replying: () => boolean;
  send: (message: Submitted) => void;
  command: (line: string) => void;
  stop: () => void;
  panel: () => void;
}

const MENU_ROWS = 8;
const ROWS_BESIDE_MENU = 4;
const INVERSE = "\u001B[7m";
const NOT_INVERSE = "\u001B[27m";

interface EditorInternals {
  pastes: Map<number, string>;
  pasteCounter: number;
  history: string[];
  historyIndex: number;
  navigateHistory: (direction: 1 | -1) => void;
  autocompleteList: SelectList | undefined;
  updateAutocomplete: () => void;
  tryTriggerAutocomplete: () => void;
  submitValue: () => void;
}

export class ComposerEditor extends Editor {
  host: ComposerHost;
  private taken: Written & { counter: number } = {
    text: "",
    pastes: new Map(),
    counter: 0,
  };
  private mode: "queue" | "steer" = "queue";
  private dismissed: string | undefined;
  private readonly kept = new Map<string, ReadonlyMap<number, string>>();
  private draftPastes: ReadonlyMap<number, string> = new Map();
  private readonly styles: Styles;
  private readonly provider: CompletionProvider;

  constructor(tui: TUI, styles: Styles, host: ComposerHost) {
    super(tui, styles.editor, { paddingX: 0, autocompleteMaxVisible: 8 });
    this.styles = styles;
    this.host = host;
    this.provider = new CompletionProvider({
      locale: () => this.host.locale(),
      completeCommand: (prefix) => this.host.completeCommand(prefix),
      members: () => this.host.members(),
      loadFiles: () => this.host.loadFiles(),
      refresh: () => this.refreshMenu(),
    });
    this.setAutocompleteProvider(this.provider);
    this.onSubmit = (expanded) => this.submitted(expanded);
    const navigate = this.internal.navigateHistory.bind(this);
    this.internal.navigateHistory = (direction) =>
      this.walked(() => navigate(direction));
  }

  get capturesViewportInput(): boolean {
    return this.isShowingAutocomplete();
  }

  override handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    const result = super.handleMouse(event);
    return result === undefined ? undefined : { ...result, focus: false };
  }

  override handleInput(data: string): void {
    this.fitMenu();
    const keys = this.host.keybindings();
    const menu = this.isShowingAutocomplete();
    const text = this.getText();
    if (!menu) {
      if (matchesAction(data, "message.steer", keys)) return this.steer();
      if (matchesAction(data, "reply.stop", keys)) {
        if (this.host.replying()) this.host.stop();
        return;
      }
      if (matchesAction(data, "panel.open", keys) && text === "")
        return this.host.panel();
      if (this.wouldRecallOverDraft(data)) return;
    }
    if (getKeybindings().matches(data, "tui.input.submit")) {
      if (menu && this.acceptsOnly()) return super.handleInput("\t");
      this.take("queue");
    }
    super.handleInput(data);
    if (menu && getKeybindings().matches(data, "tui.select.cancel"))
      this.dismissed = this.textBeforeCursor();
    this.provider.forgetFailure(this.textBeforeCursor());
  }

  private textBeforeCursor(): string {
    const { line, col } = this.getCursor();
    const lines = this.getLines();
    return [...lines.slice(0, line), (lines[line] ?? "").slice(0, col)].join(
      "\n",
    );
  }

  override render(width: number): string[] {
    const lines = super.render(width);
    if (this.isShowingAutocomplete()) return this.markedMenu(lines, width);
    if (this.getText() !== "" || lines.length < 3) return lines;
    const hint = truncateToWidth(this.host.hint(), width - 1);
    const first = [...hint][0] ?? " ";
    const cursor = this.focused ? CURSOR_MARKER : "";
    const shown =
      cursor +
      (this.focused ? `${INVERSE}${first}${NOT_INVERSE}` : first) +
      this.styles.muted(hint.slice(first.length));
    const pad = " ".repeat(Math.max(0, width - visibleWidth(hint)));
    return [lines[0]!, shown + pad, ...lines.slice(2)];
  }

  giveBack(sent: Written): boolean {
    this.remember(sent.text, sent.pastes);
    if (this.getText() !== "") return false;
    this.setText(sent.text);
    this.use(sent.pastes);
    return true;
  }

  private get internal(): EditorInternals {
    return this as unknown as EditorInternals;
  }

  private remember(text: string, pastes: ReadonlyMap<number, string>): void {
    this.kept.set(text.trim(), new Map(pastes));
    this.addToHistory(text);
  }

  private use(pastes: ReadonlyMap<number, string>): void {
    this.internal.pastes = new Map(pastes);
    this.internal.pasteCounter = Math.max(0, ...pastes.keys());
  }

  private walked(navigate: () => void): void {
    const before = this.internal.historyIndex;
    const draft = new Map(this.internal.pastes);
    navigate();
    const after = this.internal.historyIndex;
    if (after === before) return;
    if (before === -1) this.draftPastes = draft;
    const entry = this.internal.history[after];
    this.use(
      entry === undefined
        ? this.draftPastes
        : (this.kept.get(entry) ?? new Map()),
    );
  }

  private fitMenu(): void {
    this.setAutocompleteMaxVisible(
      Math.min(MENU_ROWS, areaRows(this.tui) - ROWS_BESIDE_MENU),
    );
  }

  private refreshMenu(): void {
    if (this.isShowingAutocomplete()) this.internal.updateAutocomplete();
    else if (this.dismissed !== this.textBeforeCursor())
      this.internal.tryTriggerAutocomplete();
    this.tui.requestRender();
  }

  private acceptsOnly(): boolean {
    const chosen = this.internal.autocompleteList?.getSelectedItem();
    const text = this.getText();
    return chosen != null && text.startsWith("/") && text !== chosen.value;
  }

  private wouldRecallOverDraft(data: string): boolean {
    const { line, col } = this.getCursor();
    return (
      getKeybindings().matches(data, "tui.editor.cursorUp") &&
      this.getText() !== "" &&
      this.internal.historyIndex === -1 &&
      line === 0 &&
      col === 0
    );
  }

  private take(mode: "queue" | "steer"): void {
    this.mode = mode;
    this.taken = {
      text: this.getText(),
      pastes: new Map(this.internal.pastes),
      counter: this.internal.pasteCounter,
    };
  }

  private steer(): void {
    const text = this.getText().trim();
    if (!this.host.replying() || text === "" || text.startsWith("/")) return;
    this.take("steer");
    this.internal.submitValue();
  }

  private submitted(expanded: string): void {
    const { taken, mode } = this;
    this.internal.pastes = new Map(taken.pastes);
    this.internal.pasteCounter = taken.counter;
    if (expanded === "") return;
    this.remember(taken.text, taken.pastes);
    if (expanded.startsWith("/")) return this.host.command(expanded);
    const { text, pastes } = outgoing(taken.text, taken.pastes);
    this.host.send({
      text,
      pastes,
      written: { text: taken.text, pastes: taken.pastes },
      mode,
    });
  }

  private markedMenu(lines: string[], width: number): string[] {
    const count = this.internal.autocompleteList?.render(width).length ?? 0;
    const from = lines.length - count;
    return lines.map((line, at) =>
      at < from ? line : line.replace("→ ", "❯ "),
    );
  }
}
