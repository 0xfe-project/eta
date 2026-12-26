import type { LlmCode } from "@eta/client-contracts";
import type { TargetState, WireState } from "../../src/connection/types";
import type {
  ShellContext,
  SlashCommand,
  View,
} from "../../src/extensions/types";
import type { ViewScreen } from "../ui-support/view";
import { WireError } from "../../src/connection/wire";
import { Lines } from "../../src/ui/components/lines";
import { FakeController } from "../ui-support/fake-controller";
import { fakeWire } from "../ui-support/fake-wire";
import { flush } from "../ui-support/render";
import { viewScreen } from "../ui-support/view";

export const HOST_URL = "http://127.0.0.1:8787";

export function target(sections: Record<string, unknown>): TargetState {
  return { sections, revisions: {}, version: 1 };
}

export function refused(message: string, code?: LlmCode): Error {
  return new WireError(
    "server",
    message,
    code === undefined ? undefined : { code },
  );
}

export interface HeldCall {
  op: string;
  args: unknown;
  answer: (value?: unknown) => Promise<void>;
  fail: (error: Error) => Promise<void>;
}

export interface LayerHarness {
  screen: ViewScreen;
  ctx: ShellContext;
  calls: HeldCall[];
  notes: string[];
  errors: string[];
  closed: () => number;
  open: (command: SlashCommand, argText?: string) => Promise<void>;
  text: () => string;
  press: (...keys: string[]) => Promise<void>;
  settle: () => Promise<void>;
  push: (targets: Record<string, Record<string, unknown>>) => Promise<void>;
  closeFromOutside: () => Promise<void>;
}

export function layerHarness(
  options: {
    columns?: number;
    rows?: number;
    locale?: "en" | "zh";
    state?: Partial<WireState>;
    url?: string;
  } = {},
): LayerHarness {
  const screen = viewScreen(options);
  const wire = fakeWire(options.state);
  const calls: HeldCall[] = [];
  const settle = async () => {
    await flush();
    screen.draw();
    await flush();
    screen.draw();
  };
  wire.call = ((name: string, action: string, args?: unknown) =>
    new Promise<unknown>((resolve, reject) => {
      calls.push({
        op: `${name}.${action}`,
        args,
        answer: async (value) => {
          resolve(value);
          await settle();
        },
        fail: async (error) => {
          reject(error);
          await settle();
        },
      });
    })) as typeof wire.call;
  const notes: string[] = [];
  const errors: string[] = [];
  let closed = 0;
  let view: View | undefined;
  const close = () => {
    if (view === undefined) return;
    const gone = view;
    view = undefined;
    closed += 1;
    screen.show(new Lines(() => []));
    gone.dispose();
  };
  const ctx = {
    ...screen.look,
    wire,
    get locale() {
      return screen.settings.locale;
    },
    get config() {
      return screen.settings.config;
    },
    connection: new FakeController({
      name: "connected",
      url: options.url ?? HOST_URL,
      temporary: false,
    }),
    notify: (text: string, tone?: string) => {
      notes.push(text);
      if (tone === "error") errors.push(text);
    },
    dismissKeyHint: () => {},
    reportFailure: (task: Promise<unknown>) => {
      task.catch((error: unknown) => notes.push(String(error)));
    },
    openLayer: (create: (handle: { close: () => void }) => View) => {
      const handle = { close };
      view = create(handle);
      screen.show(view);
      return handle;
    },
  } as unknown as ShellContext;
  return {
    screen,
    ctx,
    calls,
    notes,
    errors,
    closed: () => closed,
    open: async (command, argText = "") => {
      await command.run(ctx, argText);
      await settle();
    },
    text: () => screen.text(),
    press: async (...keys) => {
      for (const key of keys) {
        await screen.press(key);
        await settle();
      }
    },
    settle,
    push: async (targets) => {
      wire.store.setState((state) => ({
        targets: {
          ...state.targets,
          ...Object.fromEntries(
            Object.entries(targets).map(([name, sections]) => [
              name,
              target(sections),
            ]),
          ),
        },
      }));
      await settle();
    },
    closeFromOutside: async () => {
      close();
      await settle();
    },
  };
}
