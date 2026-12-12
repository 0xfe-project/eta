import type { AgentView, MemberView } from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { NextComposer } from "../../src/next/pages/chat/composer";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });
  const steward = signal<string | null>("neon");
  const lastSend = signal("");

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const agents: AgentView[] = [
    { id: "neon", name: "Neon" } as AgentView,
    { id: "gold", name: "Gold" } as AgentView,
  ];

  const members: MemberView[] = [
    { agentId: "neon", sessionId: "s-neon", status: "idle", lastSeq: 1 },
    { agentId: "gold", sessionId: "s-gold", status: "idle", lastSeq: 1 },
  ];

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      agents: list(agents),
    },
  }));

  host.call = (async (_ns: string, _method: string, params: unknown) => {
    const p = params as {
      conversationId: string;
      text: string;
      mentions?: string[];
    };
    lastSend.set(
      JSON.stringify({
        conversationId: p.conversationId,
        text: p.text,
        ...(p.mentions?.length ? { mentions: p.mentions } : {}),
      }),
    );
    return { message: { id: "m-new", data: {} } };
  }) as typeof host.call;

  const c = () => palette("light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ flex: 1 }}>
          <View
            testID="toggle-steward-btn"
            role="button"
            accessibilityLabel="Toggle steward"
            onPress={() => steward.set(steward() ? null : "neon")}
          >
            <Text>Toggle steward</Text>
          </View>
          <If when={lastSend()}>
            <Text>{`SENT:${lastSend()}`}</Text>
          </If>
          <NextComposer
            conversationId="conv-1"
            members={members}
            steward={steward()}
            kind="group"
          />
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
