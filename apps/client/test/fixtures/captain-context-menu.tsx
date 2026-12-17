import type {
  AgentView,
  CaptainIdentitySection,
  ConversationSummary,
} from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { NotificationHost } from "../../src/components/notifications";
import { Screen } from "../../src/shared/theme";
import { PhoneTabItem } from "../../src/navigation/phone-tabs";
import { Button } from "../../src/components";
import { CaptainCard, RailCaptain } from "../../src/navigation/captain";
import { createHost, Host } from "../../src/services/host";

/** 2026-01-02 10:00 local: an old date, so the card spells the day out. */
const at = new Date(2026, 0, 2, 10, 0).getTime();

const row = (
  id: string,
  kind: ConversationSummary["kind"],
  lastMessageAt: number | null,
  activeReplyId?: string,
): ConversationSummary => ({
  id,
  projectId: "project",
  kind,
  name: kind === "captain" ? "Captain" : "Website",
  archived: false,
  stewardId: kind === "captain" ? "captain" : "ada",
  participants: [
    {
      agentId: kind === "captain" ? "captain" : "ada",
      sessionId: null,
      lastSeq: 0,
      status: activeReplyId ? "working" : "idle",
      ...(activeReplyId ? { activeReplyId } : {}),
    },
  ],
  lastSeq: lastMessageAt === null ? 0 : 2,
  readSeq: 0,
  unread: 0,
  preview: "",
  lastMessageAt,
  createdAt: 0,
  updatedAt: 0,
});

const identity = (
  lastMessageAt: number | null,
  activeReplyId?: string,
): { sections: { identity: CaptainIdentitySection } } => ({
  sections: {
    identity: {
      agentId: "captain",
      name: "Captain",
      home: "/home/captain",
      model: "fake:model",
      conversationId: "captain-chat",
      createdAt: 0,
      conversation: row(
        "captain-chat",
        "captain",
        lastMessageAt,
        activeReplyId,
      ),
    },
  },
});

/**
 * The Captain card/rail with context menu: controls for toggling gates (host.can and working state)
 * and both CaptainCard and RailCaptain views.
 */
function Fixture() {
  const host = createHost();
  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const surface = signal("card");
  const sent = signal("");
  const fail = signal(false);
  let working = false;
  let supported = true;
  const sync = () =>
    host.state.update((s) => ({
      ...s,
      status: "open",
      ops: supported ? ["conversations.resetContext"] : [],
      targets: {
        ...s.targets,
        conversations: list([row("group", "group", at)]),
        agents: list([
          {
            id: "captain",
            name: "Captain",
            systemRole: "captain",
          } as AgentView,
        ]),
        captain: {
          ...identity(at, working ? "reply" : undefined),
          revisions: {},
          version: 1,
        },
      },
    }));
  sync();
  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    if (fail()) throw new Error("reset failed");
    sent.set(`${target}.${action}:${JSON.stringify(args)}`);
    return { cleared: 1 } as T;
  };
  return (
    <Host.Provider value={host}>
      <Screen.Provider
        value={() => (surface() === "phone" ? "phone" : "desktop")}
      >
        <View style={{ flex: 1 }}>
          <Button
            label="Toggle support"
            onPress={() => {
              supported = !supported;
              sync();
            }}
          />
          <Button
            label="Toggle working"
            onPress={() => {
              working = !working;
              sync();
            }}
          />
          <Button label="Toggle failure" onPress={() => fail.set(!fail())} />
          <Button label="Rail" onPress={() => surface.set("rail")} />
          <Button label="Phone" onPress={() => surface.set("phone")} />
          <Text>{sent()}</Text>
          <Text>{host.error()}</Text>
          <If when={surface() === "card"}>
            <CaptainCard onPress={() => {}} />
          </If>
          <If when={surface() === "rail"}>
            <RailCaptain selected={false} onPress={() => {}} />
          </If>
          <If when={surface() === "phone"}>
            <PhoneTabItem
              tab={["captain", "captain"]}
              selected={false}
              count={0}
              onPress={() => {}}
            />
          </If>
          <NotificationHost />
        </View>
      </Screen.Provider>
    </Host.Provider>
  );
}
mount(Fixture);
