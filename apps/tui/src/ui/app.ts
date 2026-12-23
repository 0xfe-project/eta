import type { Component } from "@earendil-works/pi-tui";
import type {
  ActionName,
  LoadedConfig,
  SaveProblem,
  TuiConfig,
  TuiPaths,
  TuiState,
} from "../config/types";
import type {
  ConnectionController,
  ConnectionPhase,
  ConnectionState,
  WireClient,
} from "../connection/types";
import type { Registry } from "../extensions/registry";
import type { ShellContext, View } from "../extensions/types";
import type { Look } from "./components/look";
import type { Refusal } from "./decision-guard";
import type { ProcessLaunch } from "./editor";
import type { EtaScreen } from "./screen";
import type { PhaseContext } from "./screens/phases";
import type { Session } from "./shell/session";
import { VStack, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { formatKeyBinding } from "../config/keys";
import { chooseLocale } from "../i18n/locale";
import { translatorFor } from "../i18n/messages";
import { configProblemsView } from "./config-problems";
import { decisionGuard } from "./decision-guard";
import { editorLaunch } from "./editor";
import { applyKeybindings, matchesAction } from "./keys";
import { isReport } from "./reports";
import { screenMessages } from "./screens/messages";
import { createPhaseView, createReconnectingView } from "./screens/phases";
import { createShellContext } from "./shell-context";
import { Home } from "./shell/home";
import { shellMessages } from "./shell/messages";
import { createSession } from "./shell/session";
import { footerLine, statusLine } from "./shell/status-line";
import { TabBar } from "./shell/tab-bar";
import { createStyles } from "./styles";

export interface AppDeps {
  controller: ConnectionController;
  registry: Registry;
  paths: TuiPaths;
  initialConfig: LoadedConfig;
  initialState: TuiState;
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  tuiVersion: string;
  loadConfig: (file: string) => Promise<LoadedConfig>;
  ensureConfigFile: (file: string) => Promise<SaveProblem | undefined>;
  saveState: (
    file: string,
    state: TuiState,
  ) => Promise<SaveProblem | undefined>;
  runProcess: (launch: ProcessLaunch) => Promise<number | null>;
  which: (command: string) => string | null;
  quit: () => Promise<void>;
}

export interface App {
  dispose: () => void;
}

const QUIT_WINDOW_MS = 2_000;
const MIN_COLUMNS = 20;
const MIN_ROWS = 6;
const SHELL_CHROME_ROWS = 2;
const HELD_KEY_NAMES: Partial<Record<string, string>> = {
  enter: "Enter",
  escape: "Esc",
  delete: "Delete",
  tab: "Tab",
  up: "↑",
  down: "↓",
};
const HELD_MESSAGES = {
  again: "pressAgain",
  wait: "waitFirst",
  lost: "keysDropped",
} as const satisfies Record<Refusal, string>;
const FOOTER_ROWS = 1;

const GO_TO_ACTIONS: ActionName[] = [
  "tabs.goTo1",
  "tabs.goTo2",
  "tabs.goTo3",
  "tabs.goTo4",
  "tabs.goTo5",
  "tabs.goTo6",
  "tabs.goTo7",
  "tabs.goTo8",
  "tabs.goTo9",
];

interface RunningShell {
  ctx: ShellContext;
  tabBar: TabBar;
  home: Home;
  release: () => void;
}

interface Phased {
  name: ConnectionPhase["name"];
  view: View;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function saveProblemReason(problem: SaveProblem, notJson: string): string {
  return problem.reason === "io" ? problem.detail : notJson;
}

function shellWireOf(state: ConnectionState): WireClient | undefined {
  switch (state.phase.name) {
    case "connecting":
    case "connected":
    case "reconnecting":
      return state.wire;
    default:
      return undefined;
  }
}

function drawn(render: (width: number) => string[]): Component {
  return { render, invalidate: () => {} };
}

const NOTHING = drawn(() => []);

interface Viewport {
  width: number;
  height: number;
}

const fits = ({ width, height }: Viewport) =>
  width >= MIN_COLUMNS && height >= MIN_ROWS;

export function createApp(screen: EtaScreen, deps: AppDeps): App {
  const { controller, registry } = deps;
  let config: TuiConfig = deps.initialConfig.config;
  let locale = chooseLocale(config.locale, deps.env);
  const session: Session = createSession(deps.initialState);
  const styles = createStyles(() => config.theme, deps.env);
  const look: Look = {
    tui: screen,
    styles,
    messages: (catalog) => (key, params) =>
      translatorFor(catalog, locale)(key, params),
  };
  const shellText = look.messages(shellMessages);
  const guard = decisionGuard(screen);
  guard.alsoSends((data) =>
    matchesAction(data, "message.steer", config.keybindings),
  );
  guard.onHeld((why, key) => {
    const text = shellText(HELD_MESSAGES[why], {
      key: HELD_KEY_NAMES[key] ?? key,
    });
    session.notify(text, why === "lost" ? "warning" : "info");
    return () => session.store.getState().notice?.text === text;
  });
  const uncover = () => {
    if (guard.uncovered()) session.notify(shellText("keysLost"), "warning");
  };
  const releases: (() => void)[] = [];
  const slot = new VStack();
  let shown: Component | undefined;
  let shownView: View | undefined;
  let ctxShell: number | undefined;
  let ctx: ShellContext | undefined;
  let running: RunningShell | undefined;
  let phased: Phased | undefined;
  let reconnecting: View | undefined;
  let hello: { wire: WireClient; ctx: ShellContext } | undefined;
  let releaseHello = () => {};
  let helloSeen = false;
  let quitTimer: ReturnType<typeof setTimeout> | undefined;
  let armed = false;
  let problems: View | undefined;
  let reportedSaveProblem: SaveProblem | undefined;
  let syncing = false;
  let again = false;
  let disposed = false;

  const redraw = () => screen.requestRender();

  const phaseContext: PhaseContext = {
    ...look,
    controller,
    theme: () => config.theme,
    platform: deps.platform,
    version: deps.tuiVersion,
    quit: () => void deps.quit(),
  };

  if (deps.initialConfig.problems.length > 0)
    problems = configProblemsView(look, deps.initialConfig.problems, {
      close: () => {
        const view = problems;
        problems = undefined;
        sync();
        view?.dispose();
      },
    });

  const runOnTerminal = async (launch: ProcessLaunch) => {
    try {
      const exitCode = await screen.handOver(() => deps.runProcess(launch));
      return { exitCode };
    } catch (error) {
      session.notify(
        shellText("processFailed", {
          command: launch.command,
          error: errorText(error),
        }),
        "error",
      );
      return { exitCode: null };
    }
  };

  const reloadConfig = async () => {
    const next = await deps.loadConfig(deps.paths.config);
    config = next.config;
    locale = chooseLocale(config.locale, deps.env);
    applyKeybindings(config.keybindings);
    screen.setMouse(config.mouse);
    screen.invalidate();
    sync();
    return next.problems;
  };

  const contextFor = (shell: number): ShellContext =>
    createShellContext({
      controller,
      paths: deps.paths,
      commands: registry.commands,
      pinnedTabs: registry.pinnedTabs,
      session,
      tui: screen,
      styles,
      shell,
      getConfig: () => config,
      getLocale: () => locale,
      editFile: async (file) =>
        runOnTerminal(
          editorLaunch({
            env: deps.env,
            platform: deps.platform,
            file,
            which: deps.which,
          }),
        ),
      runInteractive: async (command, args) => runOnTerminal({ command, args }),
      ensureConfigFile: async () => deps.ensureConfigFile(deps.paths.config),
      reloadConfig,
      reportFailure: (task) => {
        task.catch((error: unknown) =>
          session.notify(
            shellText("actionFailed", { error: errorText(error) }),
            "error",
          ),
        );
      },
      quit: deps.quit,
    });

  const listenForHello = (wire: WireClient, shell: ShellContext) => {
    const greet = () => {
      const first = !helloSeen;
      helloSeen = true;
      for (const extension of registry.extensions) {
        if (!extension.onConnected) continue;
        const report = (error: unknown) =>
          session.notify(
            shellText("extensionFailed", {
              id: extension.id,
              error: errorText(error),
            }),
            "error",
          );
        try {
          void Promise.resolve(extension.onConnected(shell, first)).catch(
            report,
          );
        } catch (error) {
          report(error);
        }
      }
    };
    let status = wire.store.getState().status;
    if (status === "open") greet();
    return wire.store.subscribe((next) => {
      const was = status;
      status = next.status;
      if (status === "open" && was !== "open") greet();
    });
  };

  const startShell = (shell: ShellContext): RunningShell => {
    const tabBar = new TabBar(shell, registry, session, styles);
    const home = new Home({
      ctx: shell,
      registry,
      version: deps.tuiVersion,
      host: () => {
        const { phase } = controller.getState();
        return phase.name === "connected" || phase.name === "reconnecting"
          ? phase
          : { url: "", temporary: false };
      },
    });
    const activations = registry.extensions.flatMap((extension) =>
      extension.activate ? [extension.activate(shell)] : [],
    );
    return {
      ctx: shell,
      tabBar,
      home,
      release: () => {
        for (const release of activations) release();
        tabBar.dispose();
        home.dispose();
      },
    };
  };

  const stopShell = () => {
    running?.release();
    running = undefined;
  };

  const shellShows = (state: ConnectionState) =>
    state.wire !== undefined &&
    (state.phase.name === "connected" || state.phase.name === "reconnecting");

  const front = (shell: RunningShell): Component => {
    const { layers, tabs, activeTab } = session.store.getState();
    const top = layers.at(-1);
    if (top) return (shownView = top.view);
    const tab = activeTab === undefined ? undefined : tabs[activeTab];
    if (!tab) return (shownView = shell.home);
    const kind = registry.view(tab.kind);
    shownView = kind && session.tabView(tab, () => kind.create(tab, shell.ctx));
    return shownView ?? NOTHING;
  };

  const content = (state: ConnectionState): Component => {
    if (problems) return (shownView = problems);
    const { phase } = state;
    if (running && phase.name === "reconnecting") {
      guard.covered();
      reconnecting ??= createReconnectingView(phaseContext, () => {
        const now = controller.getState().phase;
        return now.name === "reconnecting" ? now : phase;
      });
      return (shownView = reconnecting);
    }
    if (running) return front(running);
    if (phased?.name !== phase.name) {
      phased?.view.dispose();
      phased = {
        name: phase.name,
        view: createPhaseView(
          phaseContext,
          phase,
          () => controller.getState().phase,
        ),
      };
    }
    return (shownView = phased.view);
  };

  const show = (view: Component) => {
    if (view === shown) return;
    if (shown !== undefined) guard.replaced();
    screen.closeFloating();
    shown = view;
    slot.clear();
    slot.addChild(view, { basis: 0, grow: 1 });
    screen.setFocus(view);
  };

  const update = () => {
    const state = controller.getState();
    const { shell, activeTab } = session.store.getState();
    if (shell !== ctxShell) {
      stopShell();
      ctxShell = shell;
      ctx = shell === undefined ? undefined : contextFor(shell);
    }
    const { wire } = state;
    if (wire !== hello?.wire || ctx !== hello?.ctx) {
      releaseHello();
      releaseHello = () => {};
      hello = wire && ctx ? { wire, ctx } : undefined;
      if (hello) releaseHello = listenForHello(hello.wire, hello.ctx);
    }
    if (ctx && shellShows(state)) running ??= startShell(ctx);
    else stopShell();
    if (running) {
      phased?.view.dispose();
      phased = undefined;
      running.tabBar.follow();
      if (activeTab !== undefined) running.home.reset();
    }
    if (state.phase.name !== "reconnecting" || !running) {
      reconnecting?.dispose();
      reconnecting = undefined;
      uncover();
    }
    screen.chromeRows = barShown() ? SHELL_CHROME_ROWS : FOOTER_ROWS;
    show(content(state));
  };

  function sync(): void {
    if (disposed) return;
    if (syncing) {
      again = true;
      return;
    }
    syncing = true;
    try {
      do {
        again = false;
        update();
      } while (again);
    } finally {
      syncing = false;
    }
    redraw();
  }

  function barShown(): boolean {
    return (
      running !== undefined &&
      !problems &&
      controller.getState().phase.name === "connected"
    );
  }

  const quitHint = () => {
    const binding = config.keybindings["app.quit"][0];
    return armed && binding
      ? translatorFor(screenMessages, locale)("quitHint", {
          key: formatKeyBinding(binding),
        })
      : undefined;
  };

  const status = (width: number): string => {
    const state = controller.getState();
    const passing = {
      notice: session.store.getState().notice,
      quitHint: quitHint(),
    };
    const { phase } = state;
    if (!barShown() || phase.name !== "connected")
      return footerLine(styles, passing, width);
    return statusLine(
      styles,
      shellText,
      {
        url: phase.url,
        temporary: phase.temporary,
        fallback: state.fallback?.url === phase.url,
        versionWarning: state.versionWarning,
      },
      passing,
      width,
    );
  };

  const quitKey = () => {
    clearTimeout(quitTimer);
    if (armed) {
      armed = false;
      redraw();
      void deps.quit();
      return;
    }
    armed = true;
    quitTimer = setTimeout(() => {
      armed = false;
      redraw();
    }, QUIT_WINDOW_MS);
    redraw();
  };

  const shellKeys = (data: string): (() => void)[] => {
    const bound = (action: ActionName) =>
      matchesAction(data, action, config.keybindings);
    const tabKeys: [ActionName, () => void][] = [
      ["tabs.next", () => session.stepTab(1)],
      ["tabs.previous", () => session.stepTab(-1)],
      ["tabs.close", () => session.closeActiveTab()],
      ...GO_TO_ACTIONS.map((action, index): [ActionName, () => void] => [
        action,
        () => session.goToTab(index),
      ]),
    ];
    return [
      ...tabKeys.filter(([action]) => bound(action)).map(([, run]) => run),
      ...session.store
        .getState()
        .bindings.filter((binding) => bound(binding.action))
        .map((binding) => binding.handler),
    ];
  };

  const take = (data: string): boolean => {
    if (matchesAction(data, "app.quit", config.keybindings)) {
      quitKey();
      return true;
    }
    const { columns: width, rows: height } = screen.terminal;
    if (!fits({ width, height })) {
      guard.missed(data);
      return true;
    }
    if (!reconnecting) uncover();
    if (problems) {
      if (!isReport(data)) problems.handleInput?.(data);
      return true;
    }
    if (screen.hasOverlay()) return false;
    if (reconnecting) {
      guard.missed(data);
      return true;
    }
    if (running && session.store.getState().layers.length === 0) {
      const handlers = shellKeys(data);
      if (handlers.length > 0) {
        guard.navigated();
        for (const handler of handlers) handler();
        return true;
      }
    }
    if (!shownView?.takesKey?.(data)) return false;
    shownView.handleInput?.(data);
    return true;
  };

  screen.delegate = {
    take: (data) => {
      const taken = take(data);
      if (taken) screen.renderNow();
      return taken;
    },
    selection: (selected) => shownView?.copyText?.(selected) ?? selected,
    copied: () => shownView?.copiedNotice?.() ?? "Copied!",
    searchPlaceholder: () => shellText("searchPlaceholder"),
    noMatches: () => shellText("noMatches"),
    copyFailed: () => shellText("copyFailed"),
  };

  const tooSmall = drawn((width) =>
    wrapTextWithAnsi(
      shellText("tooSmall", { columns: MIN_COLUMNS, rows: MIN_ROWS }),
      width,
    ),
  );
  const tabs = () =>
    drawn((width) => (running ? [running.tabBar.line(width)] : []));
  const bar = (position: TuiConfig["layout"]["tabBar"]) => ({
    shrink: 0,
    visible: (viewport: Viewport) =>
      fits(viewport) && barShown() && config.layout.tabBar === position,
  });
  const root = new VStack();
  root.addChild(tooSmall, {
    basis: 0,
    grow: 1,
    visible: (viewport) => !fits(viewport),
  });
  root.addChild(tabs(), bar("top"));
  root.addChild(slot, { basis: 0, grow: 1, visible: fits });
  root.addChild(
    drawn((width) => [status(width)]),
    { shrink: 0, visible: fits },
  );
  root.addChild(tabs(), bar("bottom"));

  let saving = Promise.resolve();
  releases.push(
    session.store.subscribe((state, previous) => {
      if (
        state.tabs === previous.tabs &&
        state.activeTab === previous.activeTab
      )
        return;
      const snapshot: TuiState = {
        tabs: state.tabs,
        activeTab: state.activeTab,
      };
      saving = saving.then(async () => {
        const problem = await deps.saveState(deps.paths.state, snapshot);
        if (problem)
          session.notify(
            shellText("stateNotSaved", {
              file: problem.file,
              reason: saveProblemReason(problem, shellText("settingsNotJson")),
            }),
            "warning",
          );
      });
    }),
  );

  const followController = () => {
    const state = controller.getState();
    session.followShell(shellWireOf(state));
    const problem = state.saveProblem;
    if (problem && problem !== reportedSaveProblem) {
      reportedSaveProblem = problem;
      session.notify(
        shellText("settingsNotSaved", {
          file: problem.file,
          reason: saveProblemReason(problem, shellText("settingsNotJson")),
        }),
        "error",
      );
    }
    sync();
  };

  applyKeybindings(config.keybindings);
  screen.setMouse(config.mouse);
  screen.setLayoutRoot(root);
  releases.push(controller.subscribe(followController));
  releases.push(session.store.subscribe(sync));
  followController();
  screen.take();

  return {
    dispose: () => {
      if (disposed) return;
      disposed = true;
      clearTimeout(quitTimer);
      for (const release of releases.splice(0)) release();
      releaseHello();
      stopShell();
      phased?.view.dispose();
      reconnecting?.dispose();
      problems?.dispose();
      session.followShell(undefined);
    },
  };
}
