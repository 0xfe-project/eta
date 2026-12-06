import type { NotificationView } from "@eta/client-contracts";
import type { Wire } from "@eta/client-contracts/wire";
import { mount, signal, View } from "nsh";
import { Button, Label } from "../../src/components";
import { SystemNotifications } from "../../src/components/system-notifications";
import { createHost, Host } from "../../src/services/host";

const askedAt = Date.now();

function Fixture() {
  const host = createHost();
  const enabled = signal(true);
  const opened = signal("");
  function publish(pending: NotificationView[]) {
    host.state.update((state) => ({
      ...state,
      status: "open",
      targets: {
        ...state.targets,
        notifications: {
          version: 1,
          revisions: {},
          sections: {
            pending: pending.filter((item) => item.kind === "waiting"),
            captain: pending.filter((item) => item.kind === "captain"),
          },
        },
      },
    }));
  }
  publish([]);
  host.conversation = (() => ({
    id: "group/1",
    name: "Planning",
  })) as unknown as typeof host.conversation;
  host.conversations = (() => [
    { id: "group/1", name: "Planning" },
  ]) as typeof host.conversations;
  let next = 0;
  return (
    <Host.Provider value={host}>
      <SystemNotifications enabled={enabled} onOpen={(id) => opened.set(id)} />
      <View>
        <Button
          label="Message"
          onPress={() =>
            publish([
              {
                kind: "captain",
                id: `captain:${++next}`,
                conversationId: "group/1",
                agentId: null,
                count: 1,
                excerpt: "A new update",
                askedAt,
              },
            ])
          }
        />
        <Button
          label="Question"
          onPress={() =>
            publish([
              {
                kind: "waiting",
                id: "question:1",
                conversationId: "group/1",
                agentId: null,
                count: 1,
                excerpt: "Need your answer",
                askedAt,
              },
            ])
          }
        />
        <Button
          label="Disconnect"
          onPress={() =>
            host.state.update((state) => ({ ...state, status: "reconnecting" }))
          }
        />
        <Button
          label="Open stale snapshot"
          onPress={() =>
            host.state.update((state) => ({ ...state, status: "open" }))
          }
        />
        <Button
          label="Reconnect with seen message"
          onPress={() =>
            publish([
              {
                kind: "captain",
                id: `captain:${next}`,
                conversationId: "group/1",
                agentId: null,
                count: 1,
                excerpt: "A new update",
                askedAt,
              },
            ])
          }
        />
        <Button
          label="Reconnect with new message"
          onPress={() =>
            publish([
              {
                kind: "captain",
                id: `captain:${++next}`,
                conversationId: "group/1",
                agentId: null,
                count: 1,
                excerpt: "Missed update",
                askedAt,
              },
            ])
          }
        />
        <Button
          label="Reconnect with burst update"
          onPress={() =>
            publish([
              {
                kind: "captain",
                id: `captain:${next}`,
                conversationId: "group/1",
                agentId: null,
                count: 2,
                excerpt: "A newer update",
                askedAt,
              },
            ])
          }
        />
        <Button
          label="Replace wire"
          onPress={() =>
            host.subscriptionWire.set({
              subscribe: () => () => {},
            } as unknown as Wire)
          }
        />
        <Button label="Mute" onPress={() => enabled.set(false)} />
        <Label>{`Opened: ${opened()}`}</Label>
      </View>
    </Host.Provider>
  );
}
mount(() => <Fixture />);
