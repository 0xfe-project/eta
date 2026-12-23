import type {
  ConversationSummary,
  InteractionView,
  MemberStatus,
} from "@eta/client-contracts";
import type { TuiConfig } from "../../src/config/types";
import type { TargetState, WireState } from "../../src/connection/types";
import type { AppOptions, RenderedApp } from "../ui-support/app";
import { stripVTControlCharacters } from "node:util";
import { afterEach } from "vitest";
import { CONVERSATION_VIEW } from "../../src/ext/conversation/kind";
import { renderApp } from "../ui-support/app";
import { testConfig } from "../ui-support/config";
import { fakeWire } from "../ui-support/fake-wire";
import { flush } from "../ui-support/render";

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);

export const FOCUS_IN = `${ESC}[I`;
export const FOCUS_OUT = `${ESC}[O`;

const TITLE = new RegExp(`${ESC}\\]0;([^${BEL}]*)${BEL}`, "g");
const OSC = new RegExp(`${ESC}\\][^${BEL}]*${BEL}`, "g");
const NOTICE = new RegExp(`${ESC}\\]9;([^${BEL}]*)${BEL}`, "g");

export const titlesIn = (written: string): string[] =>
  [...written.matchAll(TITLE)].map((match) => match[1] ?? "");

export const bellsIn = (written: string): number =>
  written.replace(OSC, "").split(BEL).length - 1;

export const noticesIn = (written: string): string[] =>
  [...written.matchAll(NOTICE)].map((match) =>
    stripVTControlCharacters(match[1] ?? ""),
  );

export const summary = (
  id: string,
  name: string,
  members: Record<string, MemberStatus> = { ada: "idle" },
): ConversationSummary =>
  ({
    id,
    name,
    projectId: "p",
    kind: "group",
    archived: false,
    stewardId: null,
    participants: Object.entries(members).map(([agentId, status]) => ({
      agentId,
      status,
      sessionId: null,
    })),
    lastSeq: 0,
    readSeq: 0,
    unread: 0,
    preview: "",
    lastMessageAt: null,
    createdAt: 0,
    updatedAt: 0,
  }) as unknown as ConversationSummary;

export const question = (id: string, prompt = "Which?"): InteractionView =>
  ({
    id,
    status: "pending",
    prompt,
    options: [],
    agentId: "ada",
    sessionId: "session-1",
    conversationId: null,
    createdAt: 1,
  }) as unknown as InteractionView;

const target = (sections: Record<string, unknown>): TargetState => ({
  sections,
  revisions: {},
  version: 0,
});

export interface Sections {
  [name: string]: Record<string, unknown>;
}

const targetsOf = (sections: Sections) =>
  Object.fromEntries(
    Object.entries(sections).map(([name, value]) => [name, target(value)]),
  );

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

export interface AttentionOptions {
  sections?: Sections;
  open?: string[];
  active?: number | undefined;
  notify?: TuiConfig["notify"];
  config?: Partial<TuiConfig>;
  state?: Partial<WireState>;
  app?: AppOptions;
}

export async function attention(options: AttentionOptions = {}) {
  const wire = fakeWire({
    targets: targetsOf(options.sections ?? {}),
    ...options.state,
  });
  const open = options.open ?? [];
  const config = testConfig({
    notify: options.notify ?? "off",
    ...options.config,
  });
  const r: RenderedApp = await renderApp({
    patch: { wire },
    config,
    state: {
      tabs: open.map((id) => ({ kind: CONVERSATION_VIEW, id })),
      activeTab:
        "active" in options ? options.active : open.length ? 0 : undefined,
    },
    ...options.app,
  });
  cleanups.push(() => r.unmount());
  let mark = 0;
  return {
    r,
    wire,
    push: async (sections: Sections) => {
      wire.store.setState((state) => ({
        targets: { ...state.targets, ...targetsOf(sections) },
      }));
      await flush();
    },
    drop: async () => {
      wire.store.setState({ status: "reconnecting" });
      await flush();
    },
    greet: async (sections: Sections = {}) => {
      wire.store.setState((state) => ({
        status: "open",
        targets: { ...state.targets, ...targetsOf(sections) },
      }));
      await flush();
    },
    input: async (data: string) => {
      r.terminal.input(data);
      await flush();
    },
    title: () => titlesIn(r.terminal.written).at(-1),
    since: () => r.terminal.written.slice(mark),
    mark: () => {
      mark = r.terminal.written.length;
    },
  };
}
