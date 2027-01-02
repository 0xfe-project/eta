import type {
  AgentView,
  CaptainIdentitySection,
  ConversationSummary,
} from "@eta/client-contracts";
import { mount, Storage, View } from "nsh";
import { CaptainCard } from "../../src/navigation/captain";
import { GroupRow } from "../../src/navigation/chat-list-rows";
import { NextPhoneChatList } from "../../src/next/navigation/phone-chat-list";
import { NextSidebar } from "../../src/next/navigation/sidebar";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const at = new Date(2026, 0, 2, 9, 0).getTime();

const makeGroup = (
  id: string,
  name: string,
  preview: string,
  unread: number,
  participants: string[],
  offsetMin: number,
): ConversationSummary => ({
  id,
  projectId: "proj-1",
  kind: "group",
  name,
  archived: false,
  stewardId: participants[0] ?? "neon",
  participants: participants.map((agentId) => ({
    agentId,
    sessionId: null,
    lastSeq: 1,
    status: "idle",
  })),
  lastSeq: 5,
  readSeq: 5 - unread,
  unread,
  preview,
  lastMessageAt: at - offsetMin * 60_000,
  createdAt: at - offsetMin * 60_000,
  updatedAt: at - offsetMin * 60_000,
});

const groups: ConversationSummary[] = [
  makeGroup("g0", "Empty room", "Waiting for first agent", 0, [], 1),
  makeGroup("g1", "Solo review", "1-member group preview", 1, ["neon"], 2),
  makeGroup(
    "g2",
    "Design pair",
    "2-member diagonal collage preview",
    0,
    ["neon", "gold"],
    3,
  ),
  makeGroup(
    "g3",
    "Core trio",
    "3-member triangle collage preview",
    3,
    ["neon", "gold", "hydrogen"],
    4,
  ),
  makeGroup(
    "g4",
    "Release squad",
    "4-member 2x2 grid collage preview",
    12,
    ["neon", "gold", "hydrogen", "carbon"],
    5,
  ),
  makeGroup(
    "g5",
    "All hands",
    "5-member capped at 2x2 grid preview",
    0,
    ["neon", "gold", "hydrogen", "carbon", "helium"],
    6,
  ),
];

function Fixture(props: { surface: string; mode: "light" | "dark" }) {
  const host = createHost();

  const captainIdentity: {
    sections: { identity: CaptainIdentitySection };
    revisions: Record<string, string>;
    version: number;
  } = {
    sections: {
      identity: {
        agentId: "captain",
        name: "Captain",
        home: "/home/captain",
        model: "fake:model",
        conversationId: "captain-chat",
        createdAt: at,
        conversation: {
          ...makeGroup("captain-chat", "Captain", "", 0, ["captain"], 0),
          kind: "captain",
        },
      },
    },
    revisions: {},
    version: 0,
  };

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: { sections: { list: groups }, revisions: {}, version: 0 },
      projects: {
        sections: {
          list: [
            {
              id: "proj-1",
              name: "eta",
              path: "/tmp/eta",
              display: "~/eta",
              createdAt: at,
              updatedAt: at,
            },
          ],
        },
        revisions: {},
        version: 0,
      },
      agents: {
        sections: {
          list: [
            {
              id: "captain",
              name: "Captain",
              systemRole: "captain",
            } as AgentView,
            { id: "neon", name: "Neon" } as AgentView,
            { id: "gold", name: "Gold" } as AgentView,
            { id: "hydrogen", name: "Hydrogen" } as AgentView,
            { id: "carbon", name: "Carbon" } as AgentView,
            { id: "helium", name: "Helium" } as AgentView,
          ],
        },
        revisions: {},
        version: 0,
      },
      captain: captainIdentity,
    },
  }));

  return (
    <Palette.Provider value={() => palette(props.mode)}>
      <Host.Provider value={host}>
        <View style={{ width: "100%", height: "100%" }}>
          {props.surface === "next-phone" ? (
            <NextPhoneChatList
              onOpenCaptain={() => {}}
              onSelectConversation={() => {}}
              onCreateGroup={() => {}}
              onSearch={() => {}}
            />
          ) : props.surface === "next-desktop" ? (
            <NextSidebar
              page="chat"
              selectedConversation="g3"
              collapsed={false}
              onToggleCollapse={() => {}}
              onNavigate={() => {}}
              onSelectConversation={() => {}}
              onAddHost={() => {}}
              onManageHosts={() => {}}
            />
          ) : props.surface === "legacy-desktop" ? (
            <View style={{ width: 288 }}>
              <CaptainCard onPress={() => {}} />
              <Each of={groups} key={(group) => group.id}>
                {(group) => (
                  <GroupRow
                    group={group()}
                    layout="desktop"
                    selected={group().id === "g3"}
                    onPress={() => {}}
                  />
                )}
              </Each>
            </View>
          ) : (
            <View style={{ width: 390 }}>
              <Each of={groups} key={(group) => group.id}>
                {(group) => (
                  <GroupRow
                    group={group()}
                    layout="phone"
                    selected={false}
                    onPress={() => {}}
                  />
                )}
              </Each>
            </View>
          )}
        </View>
      </Host.Provider>
    </Palette.Provider>
  );
}

void Promise.all([Storage.getItem("surface"), Storage.getItem("theme")]).then(
  ([surface, theme]) => {
    mount(() => (
      <Fixture
        surface={surface ?? "next-phone"}
        mode={theme === "dark" ? "dark" : "light"}
      />
    ));
  },
);
