import type { AgentView, MemberView } from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { NextComposer } from "../../src/next/pages/chat/composer";
import { NextMembersTab } from "../../src/next/pages/chat/members-tab";
import { Composer } from "../../src/pages/chat/composer";
import { ConversationMembers } from "../../src/pages/chat/member-list";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });
  const mode = signal<"next" | "legacy">("next");
  const captainJoined = signal(false);
  const lastSend = signal("");

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const agents: AgentView[] = [
    { id: "neon", name: "Neon", systemRole: null } as AgentView,
    { id: "gold", name: "Gold", systemRole: null } as AgentView,
    { id: "captain", name: "Captain", systemRole: "captain" } as AgentView,
  ];

  const baseMembers: MemberView[] = [
    { agentId: "neon", sessionId: "s-neon", status: "working", lastSeq: 1 },
    { agentId: "gold", sessionId: "s-gold", status: "idle", lastSeq: 1 },
  ];

  const members = (): MemberView[] =>
    captainJoined()
      ? [
          ...baseMembers,
          {
            agentId: "captain",
            sessionId: "s-cap",
            status: "idle",
            lastSeq: 1,
          },
        ]
      : baseMembers;

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      agents: list(agents),
      channels: list([]),
      "conversations.conv-1": {
        sections: {
          timeline: { messages: [], held: [], hasMore: false },
          members: baseMembers,
          info: {
            id: "conv-1",
            kind: "group",
            name: "Alpha",
            projectId: "proj-1",
            archived: false,
            stewardId: "neon",
          },
        },
        revisions: {},
        version: 0,
      },
    },
  }));

  host.call = (async (ns: string, method: string, params: unknown) => {
    if (ns === "projects" && method === "files") return { files: [] };
    if (ns === "conversations" && method === "skills") return { skills: [] };
    if (ns === "conversations" && method === "send") {
      const p = params as {
        conversationId: string;
        text: string;
        mentions?: string[];
      };
      lastSend.set(
        JSON.stringify({
          conversationId: p.conversationId,
          text: p.text,
          mentions: p.mentions ?? [],
        }),
      );
      return { message: { id: "m-new", data: {} } };
    }
    return {};
  }) as typeof host.call;

  const c = () => palette("light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ flex: 1 }}>
          <View
            testID="switch-ui-mode"
            role="button"
            accessibilityLabel="Switch UI"
            onPress={() => mode.set(mode() === "next" ? "legacy" : "next")}
          >
            <Text>Switch UI</Text>
          </View>
          <View
            testID="toggle-captain-joined"
            role="button"
            accessibilityLabel="Toggle Captain joined"
            onPress={() => captainJoined.set(!captainJoined())}
          >
            <Text>Toggle Captain joined</Text>
          </View>
          <If when={lastSend()}>
            <Text>{`SENT:${lastSend()}`}</Text>
          </If>
          <If
            when={mode() === "next"}
            else={
              <View style={{ flex: 1 }}>
                <ConversationMembers
                  members={members()}
                  group
                  info={{
                    id: "conv-1",
                    kind: "group",
                    name: "Alpha",
                    projectId: "proj-1",
                    archived: false,
                    stewardId: "neon",
                    readSeq: 0,
                    lastSeq: 0,
                    createdAt: 0,
                    updatedAt: 0,
                  }}
                  expandedSession=""
                  onToggleSteps={() => {}}
                  onInspect={() => {}}
                  onInvite={() => {}}
                  onRemove={() => {}}
                />
                <Composer
                  id="conv-1"
                  name="Alpha"
                  members={members()}
                  steward="neon"
                  group
                  kind="group"
                  projectId="proj-1"
                  tablet={false}
                  writing
                  phone={false}
                  held={[]}
                />
              </View>
            }
          >
            <View style={{ flex: 1 }}>
              <NextMembersTab
                conversationId="conv-1"
                conversationName="Alpha"
                isGroup
                archived={false}
                stewardId="neon"
                members={members()}
                tasks={[]}
                onOpenTask={() => {}}
                onOpenCaptain={() => {}}
              />
              <NextComposer
                conversationId="conv-1"
                name="Alpha"
                members={members()}
                steward="neon"
                group
                kind="group"
                projectId="proj-1"
                writing
                held={[]}
              />
            </View>
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
