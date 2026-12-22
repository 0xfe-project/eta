import type {
  AgentView,
  ConversationSummary,
  MessageView,
  TimelineSection,
} from "@eta/client-contracts";
import type { Theme } from "../../src/shared/appearance-types";
import { mount, signal, Text, View } from "nsh";
import { createSavedHosts, SavedHosts } from "../../src/app/saved-hosts";
import { NextWorkspace } from "../../src/next/workspace";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

/*
 * Shell-search parity fixture (#58 rows 6–8): a live group "eta" whose latest window holds
 * seq 1–2 only, an archived group "Old group", and a stubbed `conversations.search` that
 * answers per query. Every `conversations.history` around-page and every created task's
 * title is published as text for the test to read.
 */
const at = new Date(2026, 0, 2, 9, 0).getTime();

const message = (seq: number, text: string): MessageView => ({
  id: `m${seq}`,
  conversationId: "eta",
  seq,
  kind: "message",
  author: seq % 2 === 0 ? "agent" : "user",
  status: "done",
  revision: 1,
  agentId: seq % 2 === 0 ? "neon" : null,
  text,
  thinking: "",
  rootMessageId: null,
  replyToId: null,
  mentions: [],
  createdAt: at + seq,
  updatedAt: at + seq,
  data: {},
});

const conv = (
  id: string,
  name: string,
  archived: boolean,
): ConversationSummary => ({
  id,
  projectId: "proj-1",
  kind: "group",
  name,
  archived,
  stewardId: "neon",
  participants: [
    { agentId: "neon", sessionId: null, lastSeq: 5, status: "idle" },
  ],
  lastSeq: 6,
  readSeq: 6,
  unread: 0,
  preview: "",
  lastMessageAt: at,
  createdAt: at,
  updatedAt: at,
});

const timeline: TimelineSection = {
  messages: [message(1, "Message one."), message(2, "Message two.")],
  hasMore: true,
  held: [],
};

function Fixture() {
  const host = createHost();
  const savedHosts = createSavedHosts({ syncLegacy: false });
  const theme = signal<Theme>("light");
  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const jumped = signal("no-jump");
  const createdTitle = signal("");

  host.state.update((s) => ({
    ...s,
    status: "open",
    ops: ["conversations.search", "conversations.history", "tasks.create"],
    targets: {
      ...s.targets,
      conversations: list([
        conv("eta", "eta", false),
        conv("arch", "Old group", true),
      ]),
      agents: list([
        { id: "captain", name: "Captain", systemRole: "captain" } as AgentView,
        { id: "neon", name: "Neon" } as AgentView,
      ]),
      tasks: list([]),
      "conversations.eta": {
        version: 1,
        revisions: {},
        sections: { timeline },
      },
    },
  }));
  host.address.set({ origin: "http://example.invalid" });
  host.call = async <T,>(
    target: string,
    action: string,
    args?: unknown,
  ): Promise<T> => {
    if (target === "conversations" && action === "search") {
      const { query } = (args ?? {}) as { query: string };
      if (query === "clickme") {
        return {
          hits: [
            {
              conversationId: "eta",
              messageId: "m5",
              seq: 5,
              author: "user",
              createdAt: at + 5,
              archived: false,
              snippet: {
                text: "clickme target sentence",
                before: false,
                after: false,
              },
            },
          ],
        } as T;
      }
      if (query === "findme") {
        return {
          hits: [
            {
              conversationId: "eta",
              messageId: "m4",
              seq: 4,
              author: "agent",
              agentId: "neon",
              createdAt: at + 4,
              archived: true,
              snippet: {
                text: "a findme note in the archive",
                before: false,
                after: false,
              },
            },
          ],
          indexing: { indexed: 3, total: 9 },
        } as T;
      }
      return { hits: [] } as T;
    }
    if (target === "conversations" && action === "history") {
      const page = (args ?? {}) as { aroundSeq?: number };
      jumped.set(`history:${page.aroundSeq ?? "?"}`);
      return {
        conversationId: "eta",
        messages: [
          message(4, "Message four."),
          message(5, "Message five."),
          message(6, "Message six."),
        ],
        hasMore: true,
        hasNewer: true,
      } as T;
    }
    if (target === "tasks" && action === "create") {
      const body = (args ?? {}) as {
        tasks?: { title?: string; branch?: string }[];
      };
      const title = body.tasks?.[0]?.title ?? "";
      const branch = body.tasks?.[0]?.branch ?? "";
      createdTitle.set(branch ? `${title}:${branch}` : title);
      return { tasks: [{ id: "t-new", number: 7, title }] } as T;
    }
    return undefined as T;
  };

  const c = () => palette(theme() === "dark" ? "dark" : "light");

  return (
    <Host.Provider value={host}>
      <SavedHosts.Provider value={savedHosts}>
        <Palette.Provider value={c}>
          <View style={{ flex: 1 }}>
            <Text testID="fixture-jumped">{jumped()}</Text>
            <Text>{`created:${createdTitle()}`}</Text>
            <NextWorkspace
              layout="desktop"
              theme={theme()}
              onTheme={theme.set}
              paletteId="default"
              onPalette={() => {}}
              flavor="mocha"
              onFlavor={() => {}}
              chatWidth="standard"
              onChatWidth={() => {}}
              chatRail={false}
              onChatRail={() => {}}
              onFonts={() => {}}
              uiVersion="colorful"
              onUiVersion={() => {}}
              onConnect={() => {}}
            />
          </View>
        </Palette.Provider>
      </SavedHosts.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
