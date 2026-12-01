import type {
  ConversationSummary,
  HistoryResult,
  MessageView,
  TimelineSection,
} from "@eta/client-contracts";
import type { Layout } from "../../src/components";
import type { MessageAnchor } from "../../src/pages/chat/history-window";
import { anchorAt } from "../../src/pages/chat/history-window";
import { mount, signal, Text, UrlScheme, View } from "nsh";
import { Button } from "../../src/components";
import { Conversation } from "../../src/pages/chat/conversation";
import { createHost, Host } from "../../src/services/host";

/*
 * A group of 200 messages (seq 1 to 200; Ada answers the even ones) whose latest window is seq 161
 * on, and an `other` conversation of three messages. The URL picks the layout and the scenario:
 * eta://fixture/<layout>/<scenario>, layout phone, tablet or desktop; scenario
 *   ok         the history answers each anchor with a page of ten rows;
 *   gap        an around page leaves its own seq out (the rows after it come);
 *   gap-before an around page holds only the rows before its seq;
 *   fail       every history call fails;
 *   fail-once  the first history call fails, the rest answer as ok.
 * Each history call is recorded as JSON (the arguments as the client sent them), so a test can see
 * which anchor and which limit went out.
 */
const LAST = 200;
const LATEST_FROM = 161;

type Args = {
  conversationId: string;
  beforeSeq?: number;
  aroundSeq?: number;
  afterSeq?: number;
  limit?: number;
};

const message = (seq: number): MessageView => {
  const agent = seq % 2 === 0;
  return {
    id: `m${seq}`,
    conversationId: "group",
    seq,
    kind: "message",
    author: agent ? "agent" : "user",
    status: "done",
    revision: 1,
    agentId: agent ? "Ada" : null,
    text: agent ? `Reply number ${seq}.` : `Prompt number ${seq}.`,
    thinking: "",
    rootMessageId: agent ? `m${seq - 1}` : null,
    replyToId: agent ? `m${seq - 1}` : null,
    mentions: [],
    createdAt: seq,
    updatedAt: seq,
    data: {},
  };
};

const span = (from: number, to: number): MessageView[] =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, i) =>
    message(from + i),
  );

const summary = (
  id: string,
  name: string,
  unread: number,
): ConversationSummary => ({
  id,
  projectId: "project",
  kind: "group",
  name,
  archived: false,
  stewardId: "Ada",
  participants: [
    { agentId: "Ada", sessionId: "s-ada", lastSeq: 0, status: "idle" },
  ],
  lastSeq: LAST,
  readSeq: LAST - unread,
  unread,
  preview: "",
  lastMessageAt: null,
  createdAt: 0,
  updatedAt: 0,
});

const timelineTo = (last: number, sent: MessageView[]): TimelineSection => ({
  messages: [...span(LATEST_FROM, last), ...sent],
  hasMore: true,
  held: [],
});

const otherMessage = (seq: number): MessageView => ({
  ...message(seq),
  id: `o${seq}`,
  conversationId: "other",
  text: `Other message ${seq}.`,
});

function answer(args: Args, scenario: string): HistoryResult {
  const conversationId = args.conversationId;
  const page = (
    from: number,
    to: number,
    hasMore: boolean,
    hasNewer: boolean,
  ) => ({
    conversationId,
    messages: span(from, to),
    hasMore,
    hasNewer,
  });
  if (args.aroundSeq !== undefined) {
    const seq = args.aroundSeq;
    if (scenario === "gap") {
      const to = Math.min(LAST, seq + 10);
      return page(seq + 1, to, true, to < LAST);
    }
    if (scenario === "gap-before") {
      const from = Math.max(1, seq - 10);
      return page(from, seq - 1, from > 1, true);
    }
    const from = Math.max(1, seq - 4);
    const to = Math.min(LAST, seq + 5);
    return page(from, to, from > 1, to < LAST);
  }
  if (args.beforeSeq !== undefined) {
    const from = Math.max(1, args.beforeSeq - 10);
    return page(from, args.beforeSeq - 1, from > 1, true);
  }
  const to = Math.min(LAST, (args.afterSeq ?? 0) + 10);
  return page((args.afterSeq ?? 0) + 1, to, true, to < LAST);
}

function Fixture() {
  const [layoutName = "desktop", scenario = "ok"] = (
    UrlScheme.url()?.replace("eta://fixture/", "") ?? ""
  ).split("/");
  const layout = layoutName as Layout;
  const host = createHost();
  const latestTo = signal(LAST);
  const which = signal("group");
  const anchor = signal<MessageAnchor | undefined>(undefined);
  const requests = signal<Args[]>([]);
  const lastRead = signal(0);
  const sent = signal("");
  const sentRows = signal<MessageView[]>([]);
  let historyCalls = 0;
  const publish = (to: number) =>
    host.state.update((s) => ({
      ...s,
      targets: {
        ...s.targets,
        "conversations.group": {
          version: 1,
          revisions: {},
          sections: { timeline: timelineTo(to, sentRows()) },
        },
      },
    }));
  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      agents: {
        version: 1,
        revisions: {},
        sections: { list: [{ id: "Ada", name: "Ada" }] },
      },
      inbox: { version: 1, revisions: {}, sections: { list: [] } },
      conversations: {
        version: 1,
        revisions: {},
        sections: {
          list: [summary("group", "Release", 3), summary("other", "Other", 0)],
        },
      },
      "conversations.group": {
        version: 1,
        revisions: {},
        sections: { timeline: timelineTo(LAST, []) },
      },
      "conversations.other": {
        version: 1,
        revisions: {},
        sections: {
          timeline: {
            messages: [1, 2, 3].map(otherMessage),
            hasMore: false,
            held: [],
          },
        },
      },
    },
  }));
  host.address.set({ origin: "http://example.invalid" });
  let holding = false;
  const parked: (() => void)[] = [];
  host.call = async <T,>(
    target: string,
    op: string,
    input?: unknown,
  ): Promise<T> => {
    if (target === "conversations" && op === "history") {
      const args = input as Args;
      historyCalls += 1;
      requests.set([...requests(), args]);
      if (
        scenario === "fail" ||
        (scenario === "fail-once" && historyCalls === 1)
      )
        throw new Error("history unavailable");
      const reply = answer(args, scenario) as T;
      if (!holding) return reply;
      return new Promise<T>((resolve) => {
        parked.push(() => resolve(reply));
      });
    }
    if (target === "conversations" && op === "read") {
      lastRead.set((input as { seq: number }).seq);
    }
    if (target === "conversations" && op === "send") {
      const text = (input as { text: string }).text;
      const row = { ...message(LAST + 1), id: "sent-1", text };
      sent.set(text);
      sentRows.set([...sentRows(), row]);
      publish(LAST);
      return { message: row, replies: [], joined: [], nobody: false } as T;
    }
    return undefined as T;
  };
  const open = (seq: number) => anchor.set(anchorAt("group", seq));
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <Text>{`requests: ${requests().length}`}</Text>
        <Text>{`last: ${JSON.stringify(requests().at(-1) ?? null)}`}</Text>
        <Text>{`read: ${lastRead()}`}</Text>
        <Text>{`Showing ${which()}`}</Text>
        <Text>{sent() ? `Sent ${sent()}` : "Nothing sent"}</Text>
        <Button label="Open 185" onPress={() => open(185)} />
        <Button label="Open 100" onPress={() => open(100)} />
        <Button label="Open 130" onPress={() => open(130)} />
        <Button
          label="Hold answers"
          onPress={() => {
            holding = true;
          }}
        />
        <Button
          label="Release answers"
          onPress={() => {
            holding = false;
            for (const release of parked.splice(0)) release();
          }}
        />
        <Button
          label="Add message"
          onPress={() => {
            latestTo.set(LAST + 1);
            publish(LAST + 1);
          }}
        />
        <Button
          label="Switch conversation"
          onPress={() => which.set(which() === "group" ? "other" : "group")}
        />
        <Each of={[which()]}>
          {(id) => (
            <Conversation
              id={id()}
              layout={layout}
              anchor={anchor()}
              onTask={() => {}}
              onRelatedTask={() => {}}
              onAccessLost={() => {}}
              onRoutines={() => {}}
              onCloseTask={() => {}}
            />
          )}
        </Each>
      </View>
    </Host.Provider>
  );
}
mount(Fixture);
