import type { ConversationSummary } from "@eta/client-contracts";
import { mount, View } from "nsh";
import { NextSidebar } from "../../src/next/navigation/sidebar";
import { createHost, Host } from "../../src/services/host";

const now = Date.now();

const list = <T,>(items: T[]) => ({
  sections: { list: items },
  revisions: {},
  version: 0,
});

function makeGroup(
  id: string,
  name: string,
  preview: string,
  lastMessageAt: number | null,
  updatedAt: number,
): ConversationSummary {
  return {
    id,
    projectId: "proj-1",
    kind: "group",
    name,
    archived: false,
    stewardId: null,
    participants: [],
    lastSeq: 0,
    readSeq: 0,
    unread: 0,
    preview,
    lastMessageAt,
    createdAt: updatedAt,
    updatedAt,
  };
}

function Fixture() {
  const host = createHost();

  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      conversations: list([
        makeGroup("conv-empty", "Empty Group", "", null, now),
        makeGroup("conv-spaces", "Whitespace Group", "   ", null, now - 1000),
        makeGroup(
          "conv-active",
          "Active Group",
          "Latest reply",
          now - 2000,
          now - 2000,
        ),
      ]),
      agents: list([]),
      projects: list([]),
      inbox: list([]),
      tasks: list([]),
      routines: list([]),
      artifacts: list([]),
      machines: list([]),
      plugins: list([]),
    },
  }));

  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <NextSidebar
          page="chat"
          selectedConversation="conv-empty"
          collapsed={false}
          onToggleCollapse={() => {}}
          onNavigate={() => {}}
          onSelectConversation={() => {}}
          onAddHost={() => {}}
          onManageHosts={() => {}}
        />
      </View>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
