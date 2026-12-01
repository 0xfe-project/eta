import type {
  ConversationSummary,
  HistoryResult,
  MessageView,
  SearchArgs,
  SearchHit,
  SearchResult,
  TimelineSection,
} from "@eta/client-contracts";
import type { Layout } from "../../src/components";
import { mount, signal, Text, UrlScheme, View, windowSize } from "nsh";
import { Workspace } from "../../src/app/workspace";
import { createHost, Host } from "../../src/services/host";
import { topDismissable } from "../../src/ui/behaviors";

const LAST = 30;
const LATEST_FROM = 21;
const created = 1_700_000_000_000;

const message = (conversationId: string, seq: number): MessageView => {
  const agent = seq % 2 === 0;
  return {
    id: `${conversationId}-${seq}`,
    conversationId,
    seq,
    kind: "message",
    author: agent ? "agent" : "user",
    status: "done",
    revision: 1,
    agentId: agent ? "Ada" : null,
    text: agent ? `Reply number ${seq}.` : `Prompt number ${seq}.`,
    thinking: "",
    rootMessageId: null,
    replyToId: null,
    mentions: [],
    createdAt: created + seq,
    updatedAt: created + seq,
    data: {},
  };
};

const span = (conversationId: string, from: number, to: number) =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, i) =>
    message(conversationId, from + i),
  );

const summary = (
  id: string,
  name: string,
  archived: boolean,
): ConversationSummary => ({
  id,
  projectId: "project",
  kind: "group",
  name,
  archived,
  stewardId: "Ada",
  participants: [
    { agentId: "Ada", sessionId: `s-${id}`, lastSeq: 0, status: "idle" },
  ],
  lastSeq: LAST,
  readSeq: LAST,
  unread: 0,
  preview: "",
  lastMessageAt: null,
  createdAt: 0,
  updatedAt: 0,
});

const timeline = (conversationId: string): TimelineSection => ({
  messages: span(conversationId, LATEST_FROM, LAST),
  hasMore: true,
  held: [],
});

const hit = (
  conversationId: string,
  messageId: string,
  seq: number,
  over: Partial<SearchHit> = {},
): SearchHit => ({
  conversationId,
  messageId,
  seq,
  author: "agent",
  agentId: "Ada",
  createdAt: created + seq,
  archived: false,
  snippet: { text: "", before: false, after: false },
  ...over,
});

const shipRows = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) =>
    hit("release", `${prefix}${i + 1}`, i + 1, {
      author: "user",
      agentId: undefined,
      snippet: { text: `ship row ${i + 1}`, before: false, after: false },
    }),
  );

function searchAnswer(
  scenario: string,
  args: SearchArgs,
  count: number,
): SearchResult {
  if (scenario === "nothing") return { hits: [] };
  if (scenario === "ok") {
    if (args.cursor !== undefined) return { hits: [] };
    return {
      hits: [
        hit("release", "m10", 10, {
          snippet: {
            text: "We will ship it on Friday, and",
            before: true,
            after: true,
          },
        }),
        hit("release", "m12", 12, {
          author: "user",
          agentId: undefined,
          snippet: { text: "Ｓｈｉｐ the fix", before: false, after: false },
        }),
        hit("old", "m4", 4, {
          author: "user",
          agentId: undefined,
          archived: true,
          snippet: { text: "shipping notes", before: false, after: false },
        }),
      ],
    };
  }
  if (scenario === "paged") {
    if (args.cursor === undefined)
      return { hits: shipRows("a", 30), nextCursor: "p2" };
    if (args.cursor === "p2")
      return {
        hits: [
          hit("release", "b1", 25, {
            snippet: { text: "ship b one", before: false, after: false },
          }),
          hit("release", "b2", 26, {
            snippet: { text: "ship b two", before: false, after: false },
          }),
        ],
      };
    return { hits: [] };
  }
  if (scenario === "dupes") {
    if (args.cursor === undefined)
      return { hits: shipRows("a", 30), nextCursor: "d2" };
    return {
      hits: [
        hit("release", "a30", 30, {
          author: "user",
          agentId: undefined,
          snippet: { text: "ship row 30", before: false, after: false },
        }),
        hit("release", "b1", 25, {
          snippet: { text: "ship b one", before: false, after: false },
        }),
      ],
    };
  }
  if (scenario === "empty-then-hit") {
    if (count <= 3) return { hits: [], nextCursor: `e${count}` };
    return {
      hits: [
        hit("release", "m40", 40, {
          snippet: { text: "ship found late", before: false, after: false },
        }),
      ],
    };
  }
  if (scenario === "hit-then-empty") {
    if (args.cursor === undefined)
      return {
        hits: [
          hit("release", "h1", 1, {
            snippet: { text: "ship first", before: false, after: false },
          }),
        ],
        nextCursor: "h2",
      };
    return { hits: [], nextCursor: `h${count}` };
  }
  if (scenario === "hit-then-end") {
    if (args.cursor === undefined)
      return {
        hits: [
          hit("release", "h1", 1, {
            snippet: { text: "ship first", before: false, after: false },
          }),
        ],
        nextCursor: "h2",
      };
    return { hits: [] };
  }
  if (scenario === "always-empty") return { hits: [], nextCursor: `z${count}` };
  if (scenario === "fail")
    return {
      hits: [
        hit("release", "m50", 50, {
          snippet: { text: "ship after retry", before: false, after: false },
        }),
      ],
    };
  if (scenario === "short-pages") {
    if (args.cursor === undefined)
      return { hits: shipRows("a", 2), nextCursor: "s2" };
    return {
      hits: [
        hit("release", "b1", 25, {
          snippet: { text: "ship b one", before: false, after: false },
        }),
      ],
    };
  }
  if (scenario === "short-then-tall") {
    if (args.cursor === undefined)
      return { hits: shipRows("a", 2), nextCursor: "t2" };
    if (args.cursor === "t2")
      return { hits: shipRows("x", 30), nextCursor: "t3" };
    return {
      hits: [
        hit("release", "z1", 60, {
          snippet: { text: "ship z one", before: false, after: false },
        }),
      ],
    };
  }
  if (scenario === "indexing")
    return {
      hits: [
        hit("release", "m10", 10, {
          snippet: { text: "ship it", before: false, after: false },
        }),
      ],
      indexing: { indexed: 3, total: 10 },
    };
  return { hits: [] };
}

function historyAnswer(args: {
  conversationId: string;
  aroundSeq?: number;
  beforeSeq?: number;
  afterSeq?: number;
}): HistoryResult {
  const id = args.conversationId;
  if (args.aroundSeq !== undefined) {
    const from = Math.max(1, args.aroundSeq - 4);
    const to = Math.min(LAST, args.aroundSeq + 5);
    return {
      conversationId: id,
      messages: span(id, from, to),
      hasMore: from > 1,
      hasNewer: to < LAST,
    };
  }
  const before = args.beforeSeq ?? LATEST_FROM;
  return {
    conversationId: id,
    messages: span(id, Math.max(1, before - 10), before - 1),
    hasMore: before - 10 > 1,
    hasNewer: true,
  };
}

function Fixture() {
  const scenario =
    (UrlScheme.url() ?? "").replace("eta://fixture/", "") || "ok";
  const layout = (): Layout =>
    windowSize().width < 600
      ? "phone"
      : windowSize().width < 1200
        ? "tablet"
        : "desktop";
  const host = createHost();
  const searches = signal<SearchArgs[]>([]);
  const histories = signal<unknown[]>([]);
  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });
  const extra =
    scenario === "many-groups"
      ? Array.from({ length: 32 }, (_, i) => ({
          id: `team${i + 1}`,
          name: `Team ${String(i + 1).padStart(2, "0")}`,
        }))
      : [];
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: scenario === "unsupported" ? [] : ["conversations.search"],
    targets: {
      ...state.targets,
      agents: list([{ id: "Ada", name: "Ada" }]),
      projects: list([{ id: "project", display: "Website" }]),
      inbox: list([]),
      conversations: list([
        summary("release", "Release", false),
        summary("ops", "Ops", false),
        summary("old", "Old", true),
        ...extra.map((group) => summary(group.id, group.name, false)),
      ]),
      "conversations.release": {
        sections: { timeline: timeline("release") },
        revisions: {},
        version: 0,
      },
      "conversations.ops": {
        sections: { timeline: timeline("ops") },
        revisions: {},
        version: 0,
      },
      "conversations.old": {
        sections: { timeline: timeline("old") },
        revisions: {},
        version: 0,
      },
      ...Object.fromEntries(
        extra.map((group) => [
          `conversations.${group.id}`,
          {
            sections: { timeline: timeline(group.id) },
            revisions: {},
            version: 0,
          },
        ]),
      ),
    },
  }));
  host.address.set({ origin: "http://example.invalid" });
  host.call = async <T,>(
    target: string,
    op: string,
    input?: unknown,
  ): Promise<T> => {
    if (target === "conversations" && op === "search") {
      const args = input as SearchArgs;
      searches.set([...searches(), args]);
      const count = searches().length;
      if (scenario === "fail" && count === 1)
        throw new Error("search unavailable");
      return searchAnswer(scenario, args, count) as T;
    }
    if (target === "conversations" && op === "history") {
      histories.set([...histories(), input]);
      return historyAnswer(input as Parameters<typeof historyAnswer>[0]) as T;
    }
    throw new Error(`fixture: no answer for ${target}.${op}`);
  };
  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <Workspace
          layout={layout()}
          theme="light"
          onTheme={noop}
          paletteId="default"
          onPalette={noop}
          flavor="mocha"
          onFlavor={noop}
          chatWidth="wide"
          onChatWidth={noop}
          chatRail={false}
          onChatRail={noop}
          onFonts={noop}
          onConnect={noop}
        />
        <View
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            pointerEvents: "none",
          }}
        >
          <Text>{`requests: ${searches().length}`}</Text>
          <Text>{`last search: ${JSON.stringify(searches().at(-1) ?? null)}`}</Text>
          <Text>{`last history: ${JSON.stringify(histories().at(-1) ?? null)}`}</Text>
          <Text>{`top:${topDismissable()}`}</Text>
        </View>
      </View>
    </Host.Provider>
  );
}

mount(Fixture);
