/**
 * How a feature plugs into the TUI. A feature is one module under `src/ext/` whose default export
 * is an `Extension`; the build collects every module there, so adding a feature adds a file and
 * edits none.
 */
import type { Component, TUI } from "@earendil-works/pi-tui";
import type { DraftStore } from "../config/drafts";
import type {
  ActionName,
  ConfigProblem,
  Locale,
  SaveProblem,
  TabRef,
  TuiConfig,
  TuiPaths,
} from "../config/types";
import type { ConnectionController, WireClient } from "../connection/types";
import type { Translate } from "../i18n/messages";
import type { AboveInput } from "../ui/shell/above-input";
import type { Styles } from "../ui/styles";
import type { Source } from "./source";

/** A text in both interface languages. */
export interface Localized {
  en: string;
  zh: string;
}

/**
 * A feature's interface texts: the same keys in both languages. A value may hold `{name}`
 * placeholders, and both languages use the same ones.
 */
export interface MessageCatalog<K extends string = string> {
  en: Record<K, string>;
  zh: Record<K, string>;
}

export interface CommandArg {
  /** English, as typed. */
  name: string;
  required: boolean;
  summary: Localized;
}

export interface CommandExample {
  /** What the user types, such as `/help model`. */
  input: string;
  summary: Localized;
}

export interface Opening {
  text: string;
  pastes: ReadonlyMap<number, string>;
}

/** A slash command. Its name and arguments are English only; what it says about itself is in both languages. */
export interface SlashCommand {
  /** Without the slash: lower-case letters, digits and `-`, starting with a letter. */
  name: string;
  args: CommandArg[];
  summary: Localized;
  examples: CommandExample[];
  /** The ops it calls. When the host lacks one, the command is refused as too new for that host. */
  requiredOps: string[];
  /** `argText` is everything after the name, trimmed. */
  run: (ctx: ShellContext, argText: string) => void | Promise<void>;
  startWith?: (ctx: ShellContext, opening: Opening) => void;
}

export type TabStatus = "running" | "waiting" | "done" | "failed";

export interface View extends Component {
  focused?: boolean;
  setVisible?: (visible: boolean) => void;
  drawsAboveInput?: () => boolean;
  takesKey?: (data: string) => boolean;
  holdsText?: () => boolean;
  clearText?: () => boolean;
  inputEmpty?: () => boolean;
  takesListKeys?: () => boolean;
  choosesNothing?: () => boolean;
  takesOnlyTyping?: () => boolean;
  isDeafTo?: (key: string) => boolean;
  copyText?: (selected: string) => string;
  copiedNotice?: () => string;
  dispose: () => void;
}

export interface TabView {
  kind: string;
  create: (tab: TabRef, ctx: ShellContext) => View;
  title: (tab: TabRef, ctx: ShellContext) => Source<string>;
  status?: (tab: TabRef, ctx: ShellContext) => Source<TabStatus | undefined>;
  qualifiers?: (tab: TabRef, ctx: ShellContext) => Source<readonly string[]>;
}

export interface PinnedTab {
  id: string;
  label: (ctx: ShellContext) => Source<string>;
  attention?: (ctx: ShellContext) => Source<boolean>;
  onSelect: (ctx: ShellContext) => void;
}

export interface Extension {
  /** Unique among extensions; the module's file name. */
  id: string;
  messages?: MessageCatalog;
  commands?: SlashCommand[];
  views?: TabView[];
  pinnedTabs?: PinnedTab[];
  /** After every hello; `first` on the first one of this run. */
  onConnected?: (ctx: ShellContext, first: boolean) => void | Promise<void>;
  activate?: (ctx: ShellContext) => () => void;
}

export interface LayerHandle {
  close: () => void;
}

export type NoticeTone = "info" | "warning" | "error";

/** What a command, a view or an extension can ask of the running TUI. */
export interface ShellContext {
  readonly wire: WireClient;
  readonly connection: ConnectionController;
  /** The settings in effect now. */
  readonly config: TuiConfig;
  readonly paths: TuiPaths;
  readonly drafts: DraftStore;
  readonly locale: Locale;
  /** Every slash command, sorted by name. */
  readonly commands: readonly SlashCommand[];
  openLayer: (create: (handle: LayerHandle) => View) => LayerHandle;
  readonly tui: TUI;
  readonly styles: Styles;
  messages: <K extends string>(catalog: MessageCatalog<K>) => Translate<K>;
  bindAction: (action: ActionName, handler: () => void) => () => void;
  notify: (text: string, tone?: NoticeTone, about?: TabRef) => void;
  underway: (label: string, about?: TabRef, over?: () => boolean) => () => void;
  readonly aboveInput: AboveInput;
  keyHint: (text: string, tone: NoticeTone) => void;
  dismissKeyHint: () => void;
  /** The tab in front now; undefined while the home screen is. */
  readonly activeTab: TabRef | undefined;
  readonly recentTabs: readonly TabRef[];
  /** The open tabs as they are now, in tab bar order: the tab numbered N is at index N - 1. */
  readonly tabs: readonly TabRef[];
  /** Open a tab, or bring it to the front when it is open. */
  openTab: (tab: TabRef) => void;
  closeTab: (tab: TabRef) => void;
  watchTabs: (listener: () => void) => () => void;
  setTerminalTitle: (title: string) => void;
  alertUser: (message: string) => void;
  /** Hand the terminal to the user's editor on this file and take it back when the editor exits. */
  editFile: (path: string) => Promise<{ exitCode: number | null }>;
  /** Hand the terminal to any interactive program (`ssh -t …`) and take it back when it exits. */
  runInteractive: (
    command: string,
    args: string[],
  ) => Promise<{ exitCode: number | null }>;
  /** Create the settings file with an empty object when it is missing; returns why it could not be written. */
  ensureConfigFile: () => Promise<SaveProblem | undefined>;
  /** Read the settings file again and apply it; returns what in it was not used. */
  reloadConfig: () => Promise<ConfigProblem[]>;
  /** Run the `onSelect` of the pinned tab with this id, or of the rightmost one; nothing when there is none. */
  selectPinnedTab: (id?: string) => void;
  /**
   * Show the failure of an action started outside a command's `run` (from a layer, a key or a
   * view) in the status area, instead of letting it go unhandled. A task that succeeds shows nothing.
   */
  reportFailure: (task: Promise<unknown>, about?: TabRef) => void;
  /** Stop the temporary host if there is one, leave the alternate screen, exit. */
  quit: () => Promise<void>;
}
