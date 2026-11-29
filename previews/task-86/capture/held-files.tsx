import type {
  AgentView,
  ConversationSummary,
  MemberStatus,
  MemberView,
  MessageView,
} from "@eta/client-contracts";
import type { Layout } from "../../src/components";
import { mount, View, windowSize } from "nsh";
import { Conversation } from "../../src/pages/chat/conversation";
import { resumeComposerOutbox } from "../../src/pages/chat/composer-draft";
import { createHost, Host } from "../../src/services/host";

/**
 * A group with Ada, its steward, answering: a message sent now waits in the queue. Two are already
 * there, as the host gives them back: one with a picture and notes, one with words alone. The
 * composer around them is the real one: "Pull back to edit" on a card takes that message into the
 * box, files and all.
 */
const member = (status: MemberStatus): MemberView => ({
  agentId: "ada",
  sessionId: "s-ada",
  lastSeq: 0,
  status,
});
const summary = (status: MemberStatus): ConversationSummary => ({
  id: "group",
  projectId: "project",
  kind: "group",
  name: "Website redesign",
  archived: false,
  stewardId: "ada",
  participants: [member(status)],
  lastSeq: 0,
  readSeq: 0,
  unread: 0,
  preview: "",
  lastMessageAt: null,
  createdAt: 0,
  updatedAt: 0,
});

const rowOf = (
  id: string,
  seq: number,
  text: string,
  data: Record<string, unknown>,
): MessageView => ({
  id,
  conversationId: "group",
  seq,
  kind: "message",
  author: "user",
  agentId: null,
  text,
  thinking: "",
  status: "done",
  revision: 1,
  mentions: [],
  rootMessageId: id,
  replyToId: null,
  data,
  createdAt: 1000,
  updatedAt: 1000,
});

function Fixture() {
  const host = createHost();
  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });
  const status: MemberStatus = "working";
  const held: MessageView[] = [
    rowOf("held-picture", 2, "嗯", {
      woke: ["ada"],
      held: true,
      attachments: [
        {
          id: "file-shot",
          name: "shot.png",
          contentType: "image/png",
          size: 1024,
        },
        {
          id: "file-notes",
          name: "notes.pdf",
          contentType: "application/pdf",
          size: 2048,
        },
      ],
    }),
    rowOf("held-words", 3, "and then?", { woke: ["ada"], held: true }),
  ];
  function publish() {
    host.state.update((state) => ({
      ...state,
      targets: {
        ...state.targets,
        conversations: list([summary(status)]),
        agents: list([{ id: "ada", name: "Ada" } as AgentView]),
        "conversations.group": {
          sections: {
            timeline: { messages: [], hasMore: false, held: [...held] },
            members: [member(status)],
          },
          revisions: {},
          version: 1,
        },
      },
    }));
  }
  publish();
  host.address.set({ origin: "http://example.invalid" });
  host.state.update((state) => ({ ...state, status: "open" }));
  host.call = async <T,>(
    _target: string,
    action: string,
    raw?: unknown,
  ) => {
    // The host takes the card's message out of the queue, as it would.
    if (action === "recall") {
      const messageId = (raw as { messageId?: string }).messageId;
      const at = held.findIndex((message) => message.id === messageId);
      if (at !== -1) held.splice(at, 1);
      publish();
      return { recalled: true } as T;
    }
    return undefined as T;
  };
  resumeComposerOutbox(host);
  const layout = (): Layout => (windowSize().width < 600 ? "phone" : "desktop");
  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <Conversation
        id="group"
        layout={layout()}
        onTask={noop}
        onRelatedTask={noop}
        onAccessLost={noop}
        onRoutines={noop}
        onCloseTask={noop}
      />
    </Host.Provider>
  );
}
mount(Fixture);
