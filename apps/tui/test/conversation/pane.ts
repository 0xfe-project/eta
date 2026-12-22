/**
 * The conversation view on a real `TuiAltScreen`, against a wire whose state the test sets and
 * whose calls it records.
 */
import type {
  AgentView,
  ConversationInfo,
  MemberView,
  MessageView,
} from "@eta/client-contracts";
import type { WireClient, WireState } from "../../src/connection/types";
import type { ShellContext, View } from "../../src/extensions/types";
import type { ViewScreen } from "../ui-support/view";
import { createStore } from "zustand/vanilla";
import extension from "../../src/ext/conversation";
import { CONVERSATION_VIEW } from "../../src/ext/conversation/kind";
import { testConfig } from "../ui-support/config";
import { realDelay } from "../ui-support/render";
import { viewScreen } from "../ui-support/view";

export const ID = "c0nversation-one";

export function row(
  seq: number,
  patch: Partial<MessageView> = {},
): MessageView {
  return {
    id: `m${seq}`,
    conversationId: ID,
    seq,
    kind: "message",
    author: "user",
    agentId: null,
    text: `line ${seq}`,
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: seq,
    updatedAt: seq,
    ...patch,
  };
}

export const rows = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => row(from + i));

export function reply(
  seq: number,
  agentId: string,
  patch: Partial<MessageView> = {},
): MessageView {
  return row(seq, {
    author: "agent",
    agentId,
    text: `reply ${seq}`,
    ...patch,
  });
}

export interface Call {
  op: string;
  args: Record<string, unknown>;
}

export interface Conversation {
  messages: MessageView[];
  held?: MessageView[];
  hasMore?: boolean;
  members?: MemberView[];
  agents?: AgentView[];
  info?: Partial<ConversationInfo>;
}

type Answer = (args: Record<string, unknown>) => unknown;

export function scriptedWire(
  initial: Conversation,
  answers: Record<string, Answer> = {},
) {
  const info = (lastSeq: number): ConversationInfo => ({
    id: ID,
    projectId: "p1",
    kind: "group",
    name: "Release notes",
    archived: false,
    stewardId: "a1",
    readSeq: 0,
    lastSeq,
    createdAt: 0,
    updatedAt: 0,
    ...initial.info,
  });
  const members = initial.members ?? [];
  const sections = (messages: MessageView[], held: MessageView[]) => ({
    info: info(messages.at(-1)?.seq ?? 0),
    members,
    timeline: { messages, held, hasMore: initial.hasMore ?? false },
  });
  const store = createStore<WireState>(() => ({
    status: "open",
    ops: [
      "conversations.send",
      "conversations.stop",
      "conversations.read",
      "conversations.history",
    ],
    mounted: [],
    targets: {
      agents: {
        version: 1,
        sections: { list: initial.agents ?? [] },
        revisions: {},
      },
      [`conversations.${ID}`]: {
        version: 1,
        sections: sections(initial.messages, initial.held ?? []),
        revisions: {},
      },
    } as unknown as WireState["targets"],
    missing: {},
    error: undefined,
  }));
  const calls: Call[] = [];
  const wire: WireClient = {
    store,
    can: (op) => store.getState().ops.includes(op),
    call: async (target, action, args) => {
      const op = `${target}.${action}`;
      const given = (args ?? {}) as Record<string, unknown>;
      calls.push({ op, args: given });
      return (await (answers[op] ?? (() => ({})))(given)) as never;
    },
    subscribe: () => () => {},
    onEvent: () => () => {},
  };
  const push = (messages: MessageView[], held: MessageView[] = []) => {
    store.setState((state) => ({
      targets: {
        ...state.targets,
        [`conversations.${ID}`]: {
          version: 2,
          sections: sections(messages, held),
          revisions: {},
        },
      } as unknown as WireState["targets"],
    }));
  };
  return { wire, calls, push };
}

export interface Pane extends ViewScreen {
  view: View;
  calls: Call[];
  push: (messages: MessageView[], held?: MessageView[]) => void;
  notices: string[];
  panels: () => number;
  ctx: ShellContext;
  /** Lets data, menus and idle drawing settle, then draws. */
  settle: (ms?: number) => Promise<void>;
}

export interface PaneOptions extends Conversation {
  columns?: number;
  rows?: number;
  locale?: "en" | "zh";
  answers?: Record<string, Answer>;
  config?: Parameters<typeof testConfig>[0];
}

export async function pane(options: PaneOptions): Promise<Pane> {
  const screen = viewScreen({
    columns: options.columns,
    rows: options.rows,
    locale: options.locale,
    config: testConfig(options.config),
  });
  const { wire, calls, push } = scriptedWire(options, options.answers);
  const notices: string[] = [];
  let panels = 0;
  const ctx = {
    wire,
    get config() {
      return screen.settings.config;
    },
    get locale() {
      return screen.settings.locale;
    },
    tui: screen.look.tui,
    styles: screen.look.styles,
    messages: screen.look.messages,
    commands: extension.commands ?? [],
    activeTab: { kind: CONVERSATION_VIEW, id: ID },
    notify: (text: string) => {
      notices.push(text);
    },
    selectPinnedTab: () => {
      panels += 1;
    },
    reportFailure: (task: Promise<unknown>) => {
      task.catch((error: unknown) => {
        notices.push(error instanceof Error ? error.message : String(error));
      });
    },
  } as unknown as ShellContext;
  const kind = extension.views?.[0];
  if (kind === undefined || !("create" in kind))
    throw new Error("The conversation view is not a pi view");
  const view = kind.create({ kind: CONVERSATION_VIEW, id: ID }, ctx);
  const settle = async (ms = 60) => {
    await realDelay(ms);
    screen.draw();
  };
  screen.show(view);
  await settle();
  return {
    ...screen,
    view,
    calls,
    push,
    notices,
    panels: () => panels,
    ctx,
    settle,
  };
}
