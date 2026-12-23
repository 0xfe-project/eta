import type { Locale } from "../../src/config/types";
import type { TargetState } from "../../src/connection/types";
import type { LayerHandle, View } from "../../src/extensions/types";
import { createShellContext } from "../../src/ui/shell-context";
import { createSession } from "../../src/ui/shell/session";
import { testConfig } from "../ui-support/config";
import { FakeController } from "../ui-support/fake-controller";
import { fakeWire } from "../ui-support/fake-wire";
import { noDrafts } from "../ui-support/no-drafts";
import { realDelay } from "../ui-support/render";
import { viewScreen } from "../ui-support/view";

export interface Call {
  op: string;
  args: unknown;
}

type Handler = (args: unknown) => unknown;

export const held = <T>() => {
  let answer: (value: T) => void = () => {};
  let refuse: (failure: Error) => void = () => {};
  const promise = new Promise<T>((resolve, reject) => {
    answer = resolve;
    refuse = reject;
  });
  return { promise, answer, refuse };
};

export const target = (sections: Record<string, unknown>): TargetState => ({
  version: 1,
  sections,
  revisions: {},
});

export function stubShell(
  options: {
    columns?: number;
    rows?: number;
    locale?: Locale;
    ops?: string[];
    targets?: Record<string, TargetState>;
  } = {},
) {
  const screen = viewScreen({
    columns: options.columns ?? 80,
    rows: options.rows ?? 24,
    locale: options.locale ?? "en",
  });
  const calls: Call[] = [];
  const handlers = new Map<string, Handler>();
  const subscribed: string[] = [];
  const wire = fakeWire({
    ops: options.ops ?? [],
    targets: options.targets ?? {},
  });
  wire.can = () => true;
  wire.call = async <T>(name: string, action: string, args?: unknown) => {
    const op = `${name}.${action}`;
    calls.push({ op, args });
    const handler = handlers.get(op);
    if (handler === undefined) throw new Error(`nobody answers ${op}`);
    return (await handler(args)) as T;
  };
  wire.subscribe = (name) => {
    subscribed.push(name);
    return () => {
      subscribed.splice(subscribed.indexOf(name), 1);
    };
  };
  const session = createSession({ tabs: [], activeTab: undefined });
  session.followShell(wire);
  const config = testConfig({ locale: options.locale ?? "en" });
  const controller = new FakeController(
    { name: "connected", url: "http://127.0.0.1:9999", temporary: false },
    { wire },
  );
  const ctx = createShellContext({
    controller,
    paths: { config: "/test/tui.json", state: "/test/tui-state.json" },
    drafts: noDrafts,
    commands: [],
    pinnedTabs: [],
    session,
    tui: screen.look.tui,
    styles: screen.look.styles,
    shell: session.store.getState().shell ?? 0,
    getConfig: () => config,
    getLocale: () => screen.settings.locale,
    editFile: async () => ({ exitCode: 0 }),
    runInteractive: async () => ({ exitCode: 0 }),
    ensureConfigFile: async () => undefined,
    reloadConfig: async () => [],
    reportFailure: (task) => {
      task.catch((failure: unknown) =>
        session.notify(String(failure), "error"),
      );
    },
    setTerminalTitle: () => {},
    alertUser: () => {},
    quit: async () => {},
  });
  const showTop = () => {
    const top = session.store.getState().layers.at(-1)?.view;
    if (top !== undefined) screen.show(top);
  };
  session.store.subscribe(showTop);
  return {
    screen,
    ctx,
    wire,
    calls,
    handlers,
    subscribed,
    session,
    open: (create: (handle: LayerHandle) => View) => {
      const handle = ctx.openLayer(create);
      showTop();
      return handle;
    },
    layers: () => session.store.getState().layers.length,
    notices: () => {
      const failure = session.aboveInput.failureText(session.front());
      return failure === undefined
        ? session.store.getState().notice
        : { text: failure, tone: "error" as const };
    },
    tabs: () => session.store.getState().tabs,
    ops: () => calls.map((call) => call.op),
    update: (targets: Record<string, TargetState>) => {
      wire.store.setState((state) => ({
        targets: { ...state.targets, ...targets },
      }));
      screen.draw();
    },
    text: () => {
      screen.draw();
      return screen.text();
    },
    settle: async () => {
      await realDelay(20);
      screen.draw();
    },
  };
}

export type StubShell = ReturnType<typeof stubShell>;

export const marked = (shell: StubShell) =>
  shell
    .text()
    .split("\n")
    .map((line) => line.replace(/^│ /, "").replace(/ *│$/, ""))
    .find((line) => line.startsWith("❯ "))
    ?.slice(2)
    .trim();
