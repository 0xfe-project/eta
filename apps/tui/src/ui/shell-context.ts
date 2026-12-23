import type { TUI } from "@earendil-works/pi-tui";
import type { DraftStore } from "../config/drafts";
import type { Locale, TuiConfig, TuiPaths } from "../config/types";
import type { ConnectionController, WireClient } from "../connection/types";
import type {
  PinnedTab,
  ShellContext,
  SlashCommand,
} from "../extensions/types";
import type { Session } from "./shell/session";
import type { Styles } from "./styles";
import { translatorFor } from "../i18n/messages";

export interface ShellContextSources {
  controller: ConnectionController;
  paths: TuiPaths;
  drafts: DraftStore;
  commands: readonly SlashCommand[];
  /** In tab bar order: the rightmost is the last. */
  pinnedTabs: readonly PinnedTab[];
  session: Session;
  tui: TUI;
  styles: Styles;
  /** The shell this context belongs to (`SessionState.shell`). */
  shell: number;
  getConfig: () => TuiConfig;
  getLocale: () => Locale;
  editFile: ShellContext["editFile"];
  runInteractive: ShellContext["runInteractive"];
  ensureConfigFile: ShellContext["ensureConfigFile"];
  reloadConfig: ShellContext["reloadConfig"];
  reportFailure: ShellContext["reportFailure"];
  quit: ShellContext["quit"];
  setTerminalTitle: ShellContext["setTerminalTitle"];
  alertUser: ShellContext["alertUser"];
}

/**
 * The context object of one shell. Its fields read the current values each time, so a command
 * that keeps the context sees the settings, language and wire in effect after `/config` or a
 * reconnect. Its layers open in its own shell only. Reading `wire` throws while there is no
 * connection.
 */
export function createShellContext(sources: ShellContextSources): ShellContext {
  const { controller, session } = sources;
  const ctx: ShellContext = {
    get wire(): WireClient {
      const wire = controller.getState().wire;
      if (!wire) throw new Error("There is no connection to a host yet");
      return wire;
    },
    connection: controller,
    get config() {
      return sources.getConfig();
    },
    paths: sources.paths,
    drafts: sources.drafts,
    get locale() {
      return sources.getLocale();
    },
    commands: sources.commands,
    openLayer: (create) => session.openLayer(sources.shell, create),
    tui: sources.tui,
    styles: sources.styles,
    messages: (catalog) => (key, params) =>
      translatorFor(catalog, sources.getLocale())(key, params),
    bindAction: (action, handler) =>
      session.bindAction(sources.shell, action, handler),
    notify: session.notify,
    underway: session.underway,
    aboveInput: session.aboveInput,
    keyHint: session.keyHint,
    dismissKeyHint: session.dismissKeyHint,
    get activeTab() {
      const { tabs, activeTab } = session.store.getState();
      return activeTab === undefined ? undefined : tabs[activeTab];
    },
    get tabs() {
      return session.store.getState().tabs;
    },
    get recentTabs() {
      return session.store.getState().recent ?? [];
    },
    openTab: session.openTab,
    closeTab: session.closeTab,
    watchTabs: session.watchTabs,
    setTerminalTitle: sources.setTerminalTitle,
    alertUser: sources.alertUser,
    editFile: sources.editFile,
    runInteractive: sources.runInteractive,
    ensureConfigFile: sources.ensureConfigFile,
    reloadConfig: sources.reloadConfig,
    selectPinnedTab: (id) => {
      const pinned =
        id === undefined
          ? sources.pinnedTabs.at(-1)
          : sources.pinnedTabs.find((p) => p.id === id);
      pinned?.onSelect(ctx);
    },
    reportFailure: sources.reportFailure,
    quit: sources.quit,
  };
  return ctx;
}
