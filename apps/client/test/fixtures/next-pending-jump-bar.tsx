import type { MessageView } from "@eta/client-contracts";
import { mount, View } from "nsh";
import { NextPendingJumpBar } from "../../src/next/pages/chat/decision-cards";
import { collectPendingChatDecisions } from "../../src/shared/chat-decisions";

// The bar over a chat with one automation draft and one task draft waiting, the automation first.
const draft = (id: string, seq: number, kind: string, data: object) =>
  ({
    id,
    conversationId: "group",
    seq,
    kind,
    author: "agent",
    agentId: "ada",
    text: "",
    status: "done",
    revision: 1,
    mentions: [],
    data,
    createdAt: seq,
  }) as unknown as MessageView;

const items = collectPendingChatDecisions({
  conversationId: "group",
  isCaptainConversation: false,
  pendingQuestions: [],
  operations: [],
  publishedDrafts: undefined,
  loadedMessages: [
    draft("r1", 1, "routine_draft", { name: "Morning digest" }),
    draft("t1", 2, "task_draft", { title: "Tidy the settings page" }),
  ],
  historyExhausted: true,
});

mount(() => (
  <View style={{ flex: 1 }}>
    <NextPendingJumpBar items={items} onJump={() => {}} />
  </View>
));
