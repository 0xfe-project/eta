import type { Component } from "@earendil-works/pi-tui";
import type { DraftProblem, DraftStore } from "../config/drafts";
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
import type { LayerHandle, ShellContext, View } from "../extensions/types";
import type { Look } from "./components/look";
import type { Refusal } from "./decision-guard";
import type { ProcessLaunch } from "./editor";
import type { EtaScreen } from "./screen";
import type { PhaseContext, PhaseScreenView } from "./screens/phases";
import type { Subject } from "./shell/above-input";
import type { Session } from "./shell/session";
import {
  decodePrintableKey,
  matchesKey,
  VStack,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { formatKeyBinding } from "../config/keys";
import { neverSent, wireErrorOf } from "../connection/wire";
import { chooseLocale } from "../i18n/locale";
import { translatorFor } from "../i18n/messages";
import { configProblemsView } from "./config-problems";
import { decisionGuard } from "./decision-guard";
import { editorLaunch } from "./editor";
import { applyKeybindings, matchesAction, movesByWord } from "./keys";
import { isReport } from "./reports";
import { choosesAmongThem, lostHostLayer } from "./screens/lost-host";
import { screenMessages } from "./screens/messages";
import { createPhaseView, createReconnectingView } from "./screens/phases";
import { createShellContext } from "./shell-context";
import { subjectKey } from "./shell/above-input";
import { Home } from "./shell/home";
import { shellMessages } from "./shell/messages";
import { createSession } from "./shell/session";
import { footerLine, lastingLine, passingText } from "./shell/status-line";
import { TabBar } from "./shell/tab-bar";
import { createStyles } from "./styles";
import { isTyping } from "./typing";

export interface AppDeps {
  controller: ConnectionController;
  registry: Registry;
  paths: TuiPaths;
  drafts: DraftStore;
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
const PASTE_START = "\u001B[200~";
const MIN_COLUMNS = 20;
const MIN_ROWS = 6;
const TAB_ROWS = 1;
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
const LASTING_ROWS = 1;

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
  view: PhaseScreenView;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function saveProblemReason(problem: SaveProblem, notJson: string): string {
  return problem.reason === "io" ? problem.detail : notJson;
}

function draftProblemMessage({ takingOver }: DraftProblem) {
  if (takingOver === undefined) return "draftNotSaved";
  return takingOver === "busy" ? "draftHeld" : "draftNotTakenOver";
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

function editsInput(data: string): boolean {
  return (
    matchesKey(data, "enter") ||
    matchesKey(data, "backspace") ||
    matchesKey(data, "delete") ||
    data.startsWith(PASTE_START) ||
    decodePrintableKey(data) !== undefined ||
    (!data.startsWith("\u001B") && data >= " ")
  );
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
  const styles = createStyles(() => config.theme, deps.env);
  const look: Look = {
    tui: screen,
    styles,
    messages: (catalog) => (key, params) =>
      translatorFor(catalog, locale)(key, params),
  };
  const shellText = look.messages(shellMessages);
  let ctx: ShellContext | undefined;
  const session: Session = createSession(deps.initialState, (about, text) => {
    const shell = ctx;
    const kind = shell && registry.view(about.kind);
    const name = shell && kind ? kind.title(about, shell).get() : about.id;
    return shellText("failedElsewhere", { name, error: text });
  });
  const { aboveInput } = session;
  const guard = decisionGuard(screen);
  let shownView: View | undefined;
  guard.alsoSends((data) =>
    matchesAction(data, "message.steer", config.keybindings),
  );
  guard.alsoActs((data) =>
    (Object.keys(config.keybindings) as ActionName[]).some(
      (action) =>
        action !== "help.keys" &&
        matchesAction(data, action, config.keybindings),
    ),
  );
  guard.onHeld((why, key) => {
    if (why === "lost" && shownView?.isDeafTo?.(key)) return () => false;
    const text = shellText(HELD_MESSAGES[why], {
      key: HELD_KEY_NAMES[key] ?? key,
    });
    session.keyHint(text, why === "lost" ? "warning" : "info");
    return () => session.store.getState().notice?.text === text;
  });
  const uncover = () => {
    if (guard.uncovered()) session.notify(shellText("keysLost"), "warning");
  };
  const releases: (() => void)[] = [];
  const slot = new VStack();
  let shown: Component | undefined;
  let left: { subject: Subject; hasLine: boolean } = {
    subject: session.front(),
    hasLine: false,
  };
  let ctxShell: number | undefined;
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
  let options:
    | { handle: LayerHandle; typing: () => boolean; view: View }
    | undefined;
  let offered = false;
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
    released: () => sync(),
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
    screen.setNotify(config.notify);
    screen.invalidate();
    sync();
    return next.problems;
  };

  const contextFor = (shell: number): ShellContext =>
    createShellContext({
      controller,
      paths: deps.paths,
      drafts: deps.drafts,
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
      reportFailure: (task, about) => {
        const from =
          about ??
          (session.store.getState().layers.length > 0
            ? undefined
            : session.front());
        task.catch((error: unknown) => {
          const code = wireErrorOf(error)?.code;
          if (neverSent(error))
            session.notify(shellText("noConnection"), "warning");
          else if (code === "disconnected" || code === "timeout")
            session.notify(shellText("noAnswer"), "warning");
          else
            session.notify(
              shellText("actionFailed", { error: errorText(error) }),
              "error",
              from,
            );
        });
      },
      quit: deps.quit,
      setTerminalTitle: (title) => screen.setTitle(title),
      alertUser: (message) => screen.alert(message),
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

  let lastHome: Home | undefined;

  const startShell = (shell: ShellContext): RunningShell => {
    const tabBar = new TabBar(shell, registry, session, styles);
    const home = new Home({
      previous: lastHome,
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
      },
    };
  };

  const stopShell = () => {
    lastHome = running?.home ?? lastHome;
    running?.release();
    running = undefined;
  };

  const shellShows = (state: ConnectionState) =>
    state.wire !== undefined &&
    (state.phase.name === "connected" ||
      (state.phase.name === "reconnecting" && state.phase.hadConnection));

  const held = () =>
    phased?.name === "unreachable" && phased.view.holds?.() === true;

  const lostConnection = () => {
    const { phase } = controller.getState();
    return running && phase.name === "reconnecting" ? phase : undefined;
  };

  const openOptions = () => {
    if (ctxShell === undefined || options !== undefined) return;
    session.openLayer(ctxShell, (handle) => {
      const view = lostHostLayer(phaseContext, handle, {
        url: () => {
          const { phase } = controller.getState();
          return "url" in phase ? (phase.url ?? "") : "";
        },
        retryEveryMs: () => lostConnection()?.stillRetryingEveryMs,
        closed: () => {
          options = undefined;
        },
      });
      options = { handle, typing: view.typing, view };
      return view;
    });
  };

  const lostLine = ({
    stillRetryingEveryMs,
  }: Extract<ConnectionPhase, { name: "reconnecting" }>) => {
    const binding = config.keybindings["connection.choices"][0];
    const said = shellText("connectionLost");
    return stillRetryingEveryMs === undefined || binding === undefined
      ? said
      : `${said} · ${shellText("connectionOptions", { key: formatKeyBinding(binding) })}`;
  };

  const followConnection = () => {
    const lost = lostConnection();
    if (!lost) offered = false;
    const { name } = controller.getState().phase;
    if (name === "connected" && options && !options.typing())
      options.handle.close();
    aboveInput.lost(lost && lostLine(lost));
    if (lost?.stillRetryingEveryMs !== undefined && !offered) {
      offered = true;
      openOptions();
    }
  };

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
    if (held()) return (shownView = phased!.view);
    const { phase } = state;
    if (!running && phase.name === "reconnecting") {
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

  const followFront = () => {
    const subject = session.front();
    if (subjectKey(subject) !== subjectKey(left.subject)) {
      if (!left.hasLine) aboveInput.dismiss(left.subject);
      left = { subject, hasLine: false };
    }
    if (session.store.getState().layers.length === 0)
      left.hasLine = shownView?.drawsAboveInput?.() === true;
  };

  const show = (view: Component) => {
    if (view === shown) return;
    const leaving = shown as View | undefined;
    if (leaving?.choosesNothing?.() && (view as View).takesOnlyTyping?.())
      guard.replacedForTypingOnly();
    else if (leaving !== undefined) guard.replaced();
    screen.closeFloating();
    shown = view;
    slot.clear();
    slot.addChild(view, { basis: 0, grow: 1 });
    screen.setFocus(view);
  };

  const lasting = (width: number): string | undefined => {
    const { phase, fallback, versionWarning } = controller.getState();
    if (
      !barShown() ||
      (phase.name !== "connected" && phase.name !== "reconnecting")
    )
      return undefined;
    return lastingLine(
      styles,
      shellText,
      {
        url: phase.url,
        temporary: phase.temporary,
        fallback: fallback?.url === phase.url,
        versionWarning,
      },
      width,
    );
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
    if (ctx && shellShows(state) && !held()) running ??= startShell(ctx);
    else stopShell();
    if (running) {
      phased?.view.dispose();
      phased = undefined;
      running.tabBar.follow();
      if (activeTab !== undefined) running.home.reset();
    }
    if (state.phase.name !== "reconnecting" || running) {
      reconnecting?.dispose();
      reconnecting = undefined;
    }
    followConnection();
    if (!covered()) uncover();
    const warned = lasting(screen.terminal.columns) !== undefined;
    screen.chromeRows = barShown()
      ? TAB_ROWS + (warned ? LASTING_ROWS : 0)
      : FOOTER_ROWS;
    show(content(state));
    followFront();
  };

  function covered(): boolean {
    return reconnecting !== undefined || options !== undefined;
  }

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
    return running !== undefined && !problems;
  }

  const quitHint = () => {
    const binding = config.keybindings["app.quit"][0];
    return armed && binding
      ? translatorFor(screenMessages, locale)("quitHint", {
          key: formatKeyBinding(binding),
        })
      : undefined;
  };

  const passing = () => {
    const onLine = shownView?.drawsAboveInput?.() === true;
    const subject = session.front();
    return {
      notice: session.store.getState().notice,
      quitHint: quitHint(),
      lost:
        onLine || shownView === options?.view
          ? undefined
          : aboveInput.lostText(),
      failure: onLine ? undefined : aboveInput.failureText(subject),
      underway: onLine ? undefined : aboveInput.underwayText(subject),
    };
  };

  const dismissOnEdit = (data: string) => {
    if (shownView?.drawsAboveInput?.() === true || !editsInput(data)) return;
    const subject = session.front();
    const covering = session.store.getState().layers.at(-1)?.id;
    if (covering === undefined || aboveInput.failureLayer(subject) === covering)
      aboveInput.dismiss(subject);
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

  const disarmQuit = () => {
    clearTimeout(quitTimer);
    armed = false;
  };

  const clearsText = (): boolean => {
    const { columns: width, rows: height } = screen.terminal;
    const inFront =
      running !== undefined &&
      !problems &&
      !reconnecting &&
      !screen.hasOverlay() &&
      fits({ width, height }) &&
      session.store.getState().layers.length === 0;
    return inFront && shownView?.clearText?.() === true;
  };

  const switchTab = (change: () => void) => {
    session.dismissNotice();
    change();
  };

  const shellKeys = (data: string): (() => void)[] => {
    const holdsText = shownView?.holdsText?.() === true;
    const bound = (action: ActionName) =>
      matchesAction(data, action, config.keybindings) &&
      !(holdsText && movesByWord(data, action, config.keybindings));
    const tabKeys: [ActionName, () => void][] = [
      ["tabs.next", () => switchTab(() => session.stepTab(1))],
      ["tabs.previous", () => switchTab(() => session.stepTab(-1))],
      ["tabs.close", () => session.closeActiveTab()],
      ...GO_TO_ACTIONS.map((action, index): [ActionName, () => void] => [
        action,
        () => switchTab(() => session.goToTab(index)),
      ]),
    ];
    return [
      ...tabKeys.filter(([action]) => bound(action)).map(([, run]) => run),
      ...(bound("connection.choices") &&
      lostConnection()?.stillRetryingEveryMs !== undefined
        ? [openOptions]
        : []),
      ...session.store
        .getState()
        .bindings.filter(
          (binding) =>
            bound(binding.action) &&
            (binding.action !== "help.keys" ||
              shownView?.inputEmpty?.() === true),
        )
        .map((binding) => binding.handler),
    ];
  };

  const take = (data: string): boolean => {
    if (matchesAction(data, "app.quit", config.keybindings)) {
      if (clearsText()) disarmQuit();
      else quitKey();
      return true;
    }
    const { columns: width, rows: height } = screen.terminal;
    if (!fits({ width, height })) {
      guard.missed(data);
      return true;
    }
    if (!covered()) uncover();
    else if (options && !options.typing() && !choosesAmongThem(data))
      guard.missed(data);
    if (problems) {
      if (!isReport(data)) problems.handleInput?.(data);
      return true;
    }
    if (screen.hasOverlay()) return false;
    if (reconnecting) {
      guard.missed(data);
      return true;
    }
    dismissOnEdit(data);
    if (guard.typingOnly() && isTyping(data)) return false;
    if (running && session.store.getState().layers.length === 0) {
      const handlers = shellKeys(data);
      if (handlers.length > 0) {
        guard.navigated();
        for (const handler of handlers) handler();
        return true;
      }
    }
    if (!shownView?.takesKey?.(data)) return false;
    if (shownView.choosesNothing?.()) guard.ranPast(data);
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
    flashed: (failure) => {
      if (failure === undefined)
        session.notify(shownView?.copiedNotice?.() ?? shellText("copied"));
      else session.notify(failure, "error");
    },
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
    drawn((width) =>
      running
        ? [running.tabBar.line(width, passingText(styles, passing()))]
        : [],
    );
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
    drawn((width) => [lasting(width) ?? ""]),
    {
      shrink: 0,
      visible: (viewport) =>
        fits(viewport) && lasting(viewport.width) !== undefined,
    },
  );
  root.addChild(
    drawn((width) => [footerLine(styles, passing(), width)]),
    { shrink: 0, visible: (viewport) => fits(viewport) && !barShown() },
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
        recent: state.recent,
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

  releases.push(
    deps.drafts.onProblem((problem) =>
      session.notify(
        shellText(draftProblemMessage(problem), {
          file: problem.file,
          reason: saveProblemReason(problem, shellText("settingsNotJson")),
        }),
        "warning",
      ),
    ),
  );
  applyKeybindings(config.keybindings);
  screen.setMouse(config.mouse);
  screen.setNotify(config.notify);
  screen.setLayoutRoot(root);
  releases.push(controller.subscribe(followController));
  releases.push(session.store.subscribe(sync));
  releases.push(aboveInput.subscribe(sync));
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
