import type {
  SelectList,
  TUI,
  TuiMouseEvent,
  TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import type { AttachmentView, SessionSkillView } from "@eta/client-contracts";
import type { DraftPart, DraftStore } from "../../../config/drafts";
import type { TuiConfig } from "../../../config/types";
import type { Styles } from "../../../ui/styles";
import type { PasteRange } from "../contract";
import type { KeptEntry, SentMessage } from "./history";
import type { CompletionContext } from "./provider";
import type { Written } from "./undelivered";
import { homedir } from "node:os";
import { basename } from "node:path";
import process from "node:process";
import {
  CURSOR_MARKER,
  Editor,
  getKeybindings,
  isKeyRepeat,
  isKittyProtocolActive,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { formatKeyBinding } from "../../../config/keys";
import { parseCommandLine } from "../../../extensions/command-line";
import { translatorFor } from "../../../i18n/messages";
import { areaRows } from "../../../ui/components/area";
import { decisionGuard } from "../../../ui/decision-guard";
import { matchesAction } from "../../../ui/keys";
import { truncateToWidth } from "../../../ui/text-width";
import { Attachments, shownName } from "./attachments";
import { recallList } from "./history";
import { pastedFile } from "./local-path";
import { composerMessages } from "./messages";
import { folded, joined, outgoing } from "./paste";
import { isAttachLine } from "./path-completion";
import { CompletionProvider } from "./provider";
import { SkillList } from "./skills";
import { Undelivered } from "./undelivered";

export type { Written };

export interface Submitted {
  text: string;
  pastes: readonly PasteRange[];
  written: Written;
  attachments: readonly string[];
  mode: "queue" | "steer";
  clientId: string;
  resent: boolean;
}

export type Fate =
  | { delivered: true }
  | {
      delivered: false;
      unanswered: boolean;
      told: (inBox: boolean) => void;
    };

export interface Returned {
  text: string;
  pastes: readonly PasteRange[];
  files: readonly AttachmentView[];
}

export interface ComposerHost
  extends Pick<
    CompletionContext,
    "locale" | "completeCommand" | "members" | "loadFiles"
  > {
  loadSkills?: () => Promise<readonly SessionSkillView[]> | undefined;
  refuse?: (text: string) => void;
  keybindings: () => TuiConfig["keybindings"];
  hint: (width: number, suggestion: string | undefined) => string;
  suggestion?: () => string | undefined;
  replying: () => boolean;
  send: (message: Submitted) => Promise<Fate>;
  command: (line: string) => Promise<boolean>;
  arrived?: (clientId: string) => boolean;
  heldOffline?: () => boolean;
  restoredFiles?: (
    files: readonly AttachmentView[],
    attachments: Attachments,
  ) => void;
  stop: () => void;
  hintWhile: (state: "replying" | "loading", text: string) => void;
  ready: () => boolean;
  panel: () => void;
  recall: () => boolean;
  sent?: () => readonly SentMessage[];
  older?: () => void;
  dropFile: (file: AttachmentView) => void;
  filesLine: (names: string) => string;
  moreFiles: (count: number) => string;
  attach?: (path: string) => void;
  attachKey?: () => string | undefined;
}

const HELD_KEY_GAP_MS = 700;
const MENU_ROWS = 8;
const KEPT_ENTRIES = 100;
const ROWS_BESIDE_MENU = 4;
const INVERSE = "\u001B[7m";
const NOT_INVERSE = "\u001B[27m";

const NAME = /^[\p{L}\p{N}][\p{L}\p{N}_.:-]*$/u;
const PASTE_START = "\u001B[200~";
const PASTE_END = "\u001B[201~";

interface Offer {
  path: string;
  before: string;
  after: string;
}

const idsOf = (files: readonly AttachmentView[]) =>
  files.map((file) => file.id);

const firstLine = (text: string) => text.trim().split("\n", 1)[0]!;

const leadingName = (text: string) =>
  parseCommandLine(text.replace(/^\/+/, "/"))?.name ?? "";

function endOfRun(
  list: readonly string[],
  run: readonly string[],
): number | undefined {
  const start = list.findIndex((_, at) =>
    run.every((text, i) => list[at + i] === text),
  );
  return start === -1 ? undefined : start + run.length;
}

interface EditorInternals {
  pastes: Map<number, string>;
  pasteCounter: number;
  history: string[];
  historyIndex: number;
  historyDraft: { lines: string[] } | null;
  navigateHistory: (direction: 1 | -1) => void;
  autocompleteList: SelectList | undefined;
  updateAutocomplete: () => void;
  tryTriggerAutocomplete: () => void;
  submitValue: () => void;
}

export class ComposerEditor extends Editor {
  host: ComposerHost;
  private taken: Written & {
    counter: number;
    carried?: Undelivered["carrying"];
  } = {
    text: "",
    pastes: new Map(),
    files: [],
    counter: 0,
  };
  readonly attachments: Attachments;
  private offered: Offer | undefined;
  private erasedAt = -HELD_KEY_GAP_MS;
  private erasingHeld = false;
  private mode: "queue" | "steer" = "queue";
  private dismissed: string | undefined;
  private readonly kept = new Map<string, ReadonlyMap<number, string>>();
  private draftPastes: ReadonlyMap<number, string> = new Map();
  private shown: { message: string; ids: readonly string[] } | undefined;
  private readonly asWritten = new Set<string>();
  private readonly local: KeptEntry[] = [];
  private readonly unsent = new Set<string>();
  private viewing: string | undefined;
  private walking = false;
  private readonly undelivered = new Undelivered({
    typed: () => this.getText(),
    fileIds: () => idsOf(this.attachments.list),
    content: () => this.boxContent(),
    filesOf: (entry) => this.filesOf(entry),
    discardFiles: (entry, ids) => this.attachments.discard(entry, ids),
    insert: (parts) => this.insert(parts),
    empty: (fileIds) => {
      this.setText("");
      this.use(new Map());
      this.attachments.remove(fileIds);
    },
  });
  private readonly styles: Styles;
  private readonly provider: CompletionProvider;
  private readonly skills: SkillList;

  constructor(tui: TUI, styles: Styles, host: ComposerHost) {
    super(tui, styles.editor, { paddingX: 0, autocompleteMaxVisible: 8 });
    this.styles = styles;
    this.host = host;
    this.attachments = new Attachments(() => {
      this.changed();
      tui.requestRender();
    });
    this.skills = new SkillList(
      () => this.host.loadSkills?.(),
      () => this.refreshMenu(),
    );
    this.provider = new CompletionProvider({
      locale: () => this.host.locale(),
      completeCommand: (prefix) => this.host.completeCommand(prefix),
      skills: () => this.skills,
      skillSummary: (description, shadowed) => {
        const t = this.text();
        const summary = t("skill", { description });
        return shadowed === undefined
          ? summary
          : t("shadowedSkill", { name: shadowed, summary });
      },
      members: () => this.host.members(),
      loadFiles: () => this.host.loadFiles(),
      refresh: () => this.refreshMenu(),
    });
    this.setAutocompleteProvider(this.provider);
    this.onSubmit = (expanded) => this.submitted(expanded);
    this.onChange = () => this.changed();
    const navigate = this.internal.navigateHistory.bind(this);
    this.internal.navigateHistory = (direction) => {
      if (direction === -1) this.refreshHistory();
      this.walked(() => navigate(direction));
      if (direction === -1) this.readOlderAtTheOldest();
    };
  }

  persist(drafts: DraftStore, conversationId: string): void {
    this.undelivered.persist(drafts, conversationId);
  }

  place(written: { text: string; pastes: ReadonlyMap<number, string> }): void {
    this.setText(written.text);
    this.use(written.pastes);
  }

  submitPlaced(placed: string): void {
    const written = this.getText();
    if (!written.startsWith(placed)) return;
    const pastes = new Map(this.internal.pastes);
    this.setText(placed);
    this.use(pastes);
    this.take("queue");
    this.internal.submitValue();
    if (this.getText() === placed) {
      this.setText(written);
      this.use(pastes);
      return;
    }
    const typedSince = written.slice(placed.length).trimStart();
    if (typedSince === "") return;
    this.setText(typedSince);
    this.use(pastes);
  }

  clearDraft(): boolean {
    if (this.getText() === "") return false;
    const { historyIndex, historyDraft } = this.internal;
    if (historyIndex > -1 && historyDraft !== null)
      this.keepUnsent(historyDraft.lines.join("\n"), this.draftPastes);
    this.keepUnsent(this.getText(), this.internal.pastes);
    this.setText("");
    this.use(new Map());
    return true;
  }

  private keepUnsent(text: string, pastes: ReadonlyMap<number, string>): void {
    this.remember(text, pastes);
    this.unsent.add(text.trim());
  }

  private changed(): void {
    this.adoptViewed();
    this.undelivered.changed();
  }

  private adoptViewed(): void {
    const entry = this.viewing;
    if (this.walking || entry === undefined) return;
    if (this.internal.historyIndex !== -1) return;
    this.viewing = undefined;
    this.shown = undefined;
    this.undelivered.release(entry);
  }

  private insert(parts: readonly DraftPart[]): void {
    const typed = this.getText();
    const own = { text: typed, pastes: this.internal.pastes };
    const [first, ...rest] = [...parts, own].filter((part) => part.text !== "");
    if (first !== undefined) {
      const { text, pastes } =
        rest.length === 0 ? first : joined([first, ...rest]);
      this.setText(text);
      this.use(pastes);
    }
    const files = parts.flatMap((part) => part.files);
    this.attachments.prepend(files);
    const [only, ...more] = parts;
    if (only !== undefined && more.length === 0 && typed === "")
      this.undelivered.carryLoaded(only);
    if (files.length > 0) this.host.restoredFiles?.(files, this.attachments);
  }

  private draftBehindHistory(): readonly string[] | undefined {
    const { historyIndex, historyDraft } = this.internal;
    if (historyIndex === -1 || historyDraft === null) return undefined;
    const showing = this.getText().trim();
    const putBack =
      historyDraft.lines.join("") === "" &&
      this.unsent.has(showing) &&
      !this.undelivered.holds(showing);
    return putBack ? undefined : historyDraft.lines;
  }

  private boxContent(): DraftPart {
    const behind = this.draftBehindHistory();
    const lent = this.shown?.ids ?? [];
    return {
      text: behind?.join("\n") ?? this.getText(),
      pastes: new Map(behind ? this.draftPastes : this.internal.pastes),
      files: this.attachments.list.filter(
        (file) => file.sent === undefined && !lent.includes(file.id),
      ),
      clientId: this.undelivered.carrying?.clientId,
      since: this.undelivered.carrying?.since,
    };
  }

  private filesOf(entry: string): readonly AttachmentView[] {
    const { shown } = this;
    const lent = shown?.message === entry ? shown.ids : [];
    return [
      ...this.attachments.parkedFor(entry),
      ...this.attachments.list.filter((file) => lent.includes(file.id)),
    ];
  }

  private refreshHistory(): void {
    const sent = this.host.sent?.();
    if (sent === undefined) return;
    const { historyIndex, history } = this.internal;
    if (historyIndex !== -1 && historyIndex !== history.length - 1) return;
    const list = recallList(
      sent.map((message) => ({
        ...message,
        text: this.keptAsMessage(message.text),
      })),
      this.local,
    );
    const texts = list.map((entry) => entry.text.trim());
    const known = historyIndex === -1 ? 0 : endOfRun(texts, history);
    if (known === undefined) return;
    for (const entry of list.slice(known).reverse())
      this.kept.set(entry.text.trim(), new Map(entry.pastes));
    this.internal.history =
      historyIndex === -1 ? texts : [...history, ...texts.slice(known)];
  }

  private readOlderAtTheOldest(): void {
    const { historyIndex, history } = this.internal;
    if (historyIndex >= history.length - 1) this.host.older?.();
  }

  get hasDraft(): boolean {
    return this.getText() !== "" || this.attachments.list.length > 0;
  }

  get capturesViewportInput(): boolean {
    return this.isShowingAutocomplete();
  }

  override handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    const result = super.handleMouse(event);
    return result === undefined ? undefined : { ...result, focus: false };
  }

  override handleInput(data: string): void {
    decisionGuard(this.tui).claim();
    this.fitMenu();
    const keys = this.host.keybindings();
    const menu = this.isShowingAutocomplete();
    const text = this.getText();
    this.noteErasing(data);
    if (!menu) {
      if (getKeybindings().matches(data, "tui.input.tab") && this.fill())
        return;
      if (matchesAction(data, "attachment.add", keys) && this.takeOffer())
        return;
      if (
        matchesAction(data, "message.steer", keys) &&
        !this.completesPath(data)
      )
        return this.steer();
      if (matchesAction(data, "reply.stop", keys)) return this.stopReply();
      if (matchesAction(data, "panel.open", keys) && text === "")
        return this.host.panel();
      if (this.takesBack(data)) return;
      if (this.wouldRecallOverDraft(data)) return;
    }
    if (getKeybindings().matches(data, "tui.input.submit")) {
      if (menu && this.acceptsOnly()) return super.handleInput("\t");
      this.take("queue");
    }
    const beforeCursor = this.textBeforeCursor();
    super.handleInput(data);
    if (
      menu &&
      this.isShowingAutocomplete() &&
      (this.getText() !== text || this.textBeforeCursor() !== beforeCursor)
    )
      this.internal.updateAutocomplete();
    if (data.startsWith(PASTE_START)) void this.offer(data, text);
    if (text === "" && this.getText() === "/") this.skills.refresh();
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
    const drawn = this.drawn(width);
    const above =
      this.attachments.list.length === 0
        ? []
        : this.attachments.lines(
            width,
            (names) => this.host.filesLine(names),
            (count) => this.host.moreFiles(count),
          );
    const offer = this.offerLine();
    if (offer !== undefined) above.push(truncateToWidth(offer, width));
    return [...above.map((line) => this.styles.muted(line)), ...drawn];
  }

  private drawn(width: number): string[] {
    const lines = super.render(width);
    if (this.isShowingAutocomplete()) return this.markedMenu(lines, width);
    if (this.getText() !== "" || lines.length < 3) return lines;
    const hint = truncateToWidth(
      this.host.hint(width - 1, this.suggestion()),
      width - 1,
    );
    const first = [...hint][0] ?? " ";
    const cursor = this.focused ? CURSOR_MARKER : "";
    const shown =
      cursor +
      (this.focused ? `${INVERSE}${first}${NOT_INVERSE}` : first) +
      this.styles.muted(hint.slice(first.length));
    const pad = " ".repeat(Math.max(0, width - visibleWidth(hint)));
    return [lines[0]!, shown + pad, ...lines.slice(2)];
  }

  private suggestion(): string | undefined {
    return this.hasDraft || this.host.replying()
      ? undefined
      : this.host.suggestion?.();
  }

  private fill(): boolean {
    const suggestion = this.suggestion();
    if (suggestion === undefined) return false;
    this.insertTextAtCursor(suggestion);
    return true;
  }

  restore(message: Returned): void {
    const written = folded(
      message.text,
      message.pastes,
      this.internal.pasteCounter,
    );
    const { pastes } = written;
    const text = this.keptAsMessage(written.text);
    const registry = new Map([...this.internal.pastes, ...pastes]);
    const typed = this.getText();
    if (text !== "") this.remember(text, pastes);
    this.setText([text, typed].filter((part) => part !== "").join("\n"));
    this.use(registry);
    this.attachments.prepend(message.files);
    if (text !== "" && typed === "") {
      this.draftPastes = new Map();
      this.refreshHistory();
      this.internal.historyIndex = 0;
    }
  }

  private keptAsMessage(text: string): string {
    if (!text.startsWith("/")) return text;
    if (this.isCommandName(leadingName(text))) return `/${text}`;
    this.asWritten.add(firstLine(text));
    return text;
  }

  private startsWithSlash(text: string): boolean {
    return (
      text.trimStart().startsWith("/") && !this.asWritten.has(firstLine(text))
    );
  }

  attach(files: readonly AttachmentView[]): void {
    this.attachments.append(files);
  }

  giveBack(sent: Written): boolean {
    this.keepUnsent(sent.text, sent.pastes);
    const record = this.undelivered.returned(sent);
    if (this.getText() !== "") {
      const entry = sent.text.trim();
      this.attachments.park(entry, sent.files);
      this.undelivered.hold(sent);
      if (this.internal.historyIndex !== -1 && this.getText().trim() === entry)
        this.walk(() => this.view(entry));
      return false;
    }
    this.attachments.prepend(sent.files);
    this.setText(sent.text);
    this.use(sent.pastes);
    this.undelivered.carry(record);
    return true;
  }

  reconcile(arrived: (clientId: string) => boolean, loaded: boolean): boolean {
    return this.undelivered.reconcile(arrived, loaded) === "dropped";
  }

  private get internal(): EditorInternals {
    return this as unknown as EditorInternals;
  }

  private remember(text: string, pastes: ReadonlyMap<number, string>): void {
    this.kept.set(text.trim(), new Map(pastes));
    this.addToHistory(text);
    if (text.trim() === "") return;
    this.local.push({
      text: text.trim(),
      pastes: new Map(pastes),
      after:
        this.host.sent?.().reduce((seq, m) => Math.max(seq, m.seq), 0) ?? 0,
    });
    this.local.splice(0, this.local.length - KEPT_ENTRIES);
  }

  private use(pastes: ReadonlyMap<number, string>): void {
    this.internal.pastes = new Map(pastes);
    this.internal.pasteCounter = Math.max(0, ...pastes.keys());
  }

  private walk(change: () => void): void {
    this.walking = true;
    try {
      change();
    } finally {
      this.walking = false;
    }
    this.undelivered.changed();
  }

  private view(entry: string | undefined): void {
    this.viewing =
      entry !== undefined && this.undelivered.holds(entry) ? entry : undefined;
    this.showFiles(entry);
    if (entry !== undefined) this.undelivered.carryRecalled(entry);
  }

  private walked(navigate: () => void): void {
    const before = this.internal.historyIndex;
    const draft = new Map(this.internal.pastes);
    this.walk(() => {
      navigate();
      const after = this.internal.historyIndex;
      if (after === before) return;
      if (before === -1) {
        this.draftPastes = draft;
        this.shown = undefined;
      }
      const entry = this.internal.history[after];
      this.view(entry);
      this.use(
        entry === undefined
          ? this.draftPastes
          : (this.kept.get(entry) ?? new Map()),
      );
    });
  }

  private showFiles(entry: string | undefined): void {
    const { shown } = this;
    if (shown !== undefined) {
      const still = this.attachments.list.filter((file) =>
        shown.ids.includes(file.id),
      );
      this.attachments.remove(shown.ids);
      this.attachments.park(shown.message, still);
      this.shown = undefined;
    }
    if (entry === undefined) return;
    const files = this.attachments.unpark(entry);
    if (files.length > 0)
      this.shown = { message: entry, ids: files.map((file) => file.id) };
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

  private stopReply(): void {
    if (!this.host.replying()) return;
    if (decisionGuard(this.tui).stopsAtOnce()) return this.host.stop();
    const binding = this.host.keybindings()["reply.stop"][0]!;
    this.host.hintWhile(
      "replying",
      this.text()("stopAgain", { key: formatKeyBinding(binding) }),
    );
  }

  private takesBack(data: string): boolean {
    const keys = getKeybindings();
    if (this.getText() !== "") return false;
    const last = this.attachments.list.at(-1);
    if (last === undefined)
      return (
        keys.matches(data, "tui.editor.cursorUp") &&
        this.internal.historyIndex === -1 &&
        (this.unparkWordless() || this.host.recall())
      );
    const erasing = keys.matches(data, "tui.editor.deleteCharBackward");
    if (!erasing || this.erasingHeld) return false;
    this.attachments.remove([last.id]);
    if (last.sent === undefined) this.host.dropFile(last);
    return true;
  }

  private noteErasing(data: string): void {
    if (!getKeybindings().matches(data, "tui.editor.deleteCharBackward"))
      return;
    const now = performance.now();
    this.erasingHeld = isKittyProtocolActive()
      ? isKeyRepeat(data)
      : now - this.erasedAt < HELD_KEY_GAP_MS;
    this.erasedAt = now;
  }

  private unparkWordless(): boolean {
    if (this.attachments.unpark("").length === 0) return false;
    this.undelivered.release("");
    this.undelivered.carryRecalled("");
    return true;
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
    const kept = this.undelivered.carriedFor(
      (id) => this.host.arrived?.(id) ?? false,
    );
    this.taken = {
      text: this.getText(),
      pastes: new Map(this.internal.pastes),
      files: this.attachments.list,
      clientId: kept?.clientId,
      unansweredSince: kept?.since,
      counter: this.internal.pasteCounter,
      carried: this.undelivered.carrying,
    };
  }

  private steer(): void {
    const text = this.getText().trim();
    const empty = text === "" && this.attachments.list.length === 0;
    if (!this.host.replying() || empty || !this.isMessage(text)) return;
    this.take("steer");
    this.internal.submitValue();
  }

  private completesPath(data: string): boolean {
    return (
      getKeybindings().matches(data, "tui.input.tab") &&
      isAttachLine(this.textBeforeCursor())
    );
  }

  private async offer(pasted: string, before: string): Promise<void> {
    this.offered = undefined;
    if (this.host.attach === undefined) return;
    const after = this.getText();
    const path = await pastedFile(
      pasted.slice(PASTE_START.length, -PASTE_END.length),
      {
        cwd: process.cwd(),
        home: homedir(),
        windows: process.platform === "win32",
      },
    );
    if (path === undefined || this.getText() !== after) return;
    this.offered = { path, before, after };
    this.tui.requestRender();
  }

  private offerLine(): string | undefined {
    const offered = this.offered;
    const key = this.host.attachKey?.();
    if (offered?.after !== this.getText() || key === undefined)
      return undefined;
    return this.text()("attachOffer", {
      name: shownName(basename(offered.path)),
      key,
    });
  }

  private takeOffer(): boolean {
    const offered = this.offered;
    if (offered?.after !== this.getText()) return false;
    this.offered = undefined;
    const pastes = new Map(this.internal.pastes);
    this.setText(offered.before);
    this.use(pastes);
    this.host.attach?.(offered.path);
    return true;
  }

  private text() {
    return translatorFor(composerMessages, this.host.locale());
  }

  private isCommandName(name: string): boolean {
    return this.host.completeCommand(name).some((each) => each.name === name);
  }

  private isMessage(text: string): boolean {
    if (!this.startsWithSlash(text) || text.startsWith("//")) return true;
    const name = leadingName(text);
    if (this.isCommandName(name)) return false;
    return !NAME.test(name) || this.skills.lookUp(name).state === "found";
  }

  private slashRoute(
    expanded: string,
  ): "command" | "message" | "escaped" | { why: string } {
    const escaped = expanded.startsWith("//");
    const name = leadingName(expanded);
    if (this.isCommandName(name)) return escaped ? "escaped" : "command";
    if (!NAME.test(name)) return "message";
    if (this.host.loadSkills === undefined)
      return escaped ? "message" : "command";
    const found = this.skills.lookUp(name);
    const t = this.text();
    if (found.state === "found") return escaped ? "escaped" : "message";
    if (found.state === "reading") return { why: t("readingSkills") };
    if (escaped) return "message";
    switch (found.state) {
      case "missing":
        return { why: t("noSuch", { name }) };
      case "unsupported":
        return { why: t("noSkillList", { name }) };
      case "failed":
        return { why: t("skillsFailed", { error: found.reason }) };
    }
  }

  private submitted(expanded: string): void {
    const { taken, mode } = this;
    this.internal.pastes = new Map(taken.pastes);
    this.internal.pasteCounter = taken.counter;
    if (expanded === "" && taken.files.length === 0) return;
    if (!this.host.ready()) {
      this.putBack(taken);
      this.host.hintWhile("loading", this.text()("stillLoading"));
      return;
    }
    const route = this.startsWithSlash(taken.text)
      ? this.slashRoute(expanded)
      : "message";
    if (typeof route !== "string") {
      this.putBack(taken);
      this.host.refuse?.(route.why);
      return;
    }
    const [pending] = this.attachments.uploading;
    if (route !== "command" && pending !== undefined) {
      this.putBack(taken);
      this.host.refuse?.(
        this.text()("uploading", { name: shownName(pending.name) }),
      );
      return;
    }
    if (route !== "command" && this.host.heldOffline?.()) {
      this.putBack(taken);
      return;
    }
    this.remember(taken.text, taken.pastes);
    this.unsent.delete(taken.text.trim());
    if (route === "command") return this.runCommand(expanded, taken);
    this.sendOff(route === "escaped", taken, mode);
  }

  private runCommand(line: string, taken: Written): void {
    const unrun = { text: taken.text, pastes: taken.pastes, files: [] };
    void this.host.command(line).then((done) => {
      if (!done) this.giveBack(unrun);
    });
  }

  private sendOff(
    escaped: boolean,
    taken: Written,
    mode: "queue" | "steer",
  ): void {
    const written = escaped
      ? taken.text.replace(/^(\s*)\/\//, "$1/")
      : taken.text;
    const { text, pastes } = outgoing(written, taken.pastes);
    const { files } = taken;
    this.attachments.remove(files.map((file) => file.id));
    const message: Written = {
      text: taken.text,
      pastes: taken.pastes,
      files,
      clientId: taken.clientId ?? crypto.randomUUID(),
      unansweredSince: taken.unansweredSince,
    };
    this.undelivered.send(message);
    void this.host
      .send({
        text,
        pastes,
        written: message,
        attachments: files.map((file) => file.id),
        mode,
        clientId: message.clientId!,
        resent: taken.clientId !== undefined,
      })
      .then(
        (fate) => this.settle(message, fate),
        () =>
          this.settle(message, {
            delivered: false,
            unanswered: true,
            told: () => {},
          }),
      );
  }

  private settle(message: Written, fate: Fate): void {
    if (!fate.delivered)
      fate.told(
        this.giveBack({
          ...message,
          clientId: fate.unanswered ? message.clientId : undefined,
        }),
      );
    this.undelivered.sent(message);
  }

  private putBack(taken: typeof this.taken): void {
    this.setText(taken.text);
    this.use(taken.pastes);
    this.undelivered.carry(taken.carried);
  }

  menuRows(width: number): number {
    if (!this.isShowingAutocomplete()) return 0;
    return this.internal.autocompleteList?.render(width).length ?? 0;
  }

  private markedMenu(lines: string[], width: number): string[] {
    const from = lines.length - this.menuRows(width);
    return lines.map((line, at) =>
      at < from ? line : line.replace("→ ", "❯ "),
    );
  }
}
