import type { NotificationView } from "@eta/client-contracts";
import { mount, signal, View } from "nsh";
import { Button } from "../../src/components";
import { SystemNotifications } from "../../src/components/system-notifications";
import { createHost, Host } from "../../src/services/host";

/** A host whose first snapshot already holds an old Captain reply. */
function Fixture() {
  const host = createHost();
  const enabled = signal(true);
  let next = 0;
  function publish(captain: NotificationView[]) {
    host.state.update((state) => ({
      ...state,
      status: "open",
      targets: {
        ...state.targets,
        notifications: {
          version: 1,
          revisions: {},
          sections: { pending: [], captain },
        },
      },
    }));
  }
  const reply = (excerpt: string): NotificationView[] => [
    {
      kind: "captain",
      id: `reply-${++next}`,
      conversationId: "captain/1",
      agentId: "captain",
      count: 1,
      excerpt,
      askedAt: 1_000,
    },
  ];
  publish(reply("Old reply"));
  return (
    <Host.Provider value={host}>
      <SystemNotifications enabled={enabled} onOpen={() => {}} />
      <View>
        <Button label="Reply" onPress={() => publish(reply("New reply"))} />
        <Button
          label="Disconnect"
          onPress={() =>
            host.state.update((state) => ({ ...state, status: "reconnecting" }))
          }
        />
        <Button
          label="Reconnect"
          onPress={() => publish(reply("Missed reply"))}
        />
        <Button label="Mute" onPress={() => enabled.set(false)} />
      </View>
    </Host.Provider>
  );
}
mount(() => <Fixture />);
