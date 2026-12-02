import type { MemberView, UpgradeStatusView } from "@eta/client-contracts";
import { mount, signal, Storage, Text, View } from "nsh";
import { Button } from "../../src/components";
import { Composer } from "../../src/pages/chat/composer";
import { resumeComposerOutbox } from "../../src/pages/chat/composer-draft";
import { createHost, Host } from "../../src/services/host";

function Fixture(props: { local: boolean }) {
  const host = createHost();
  host.address.set(
    props.local
      ? { origin: "http://127.0.0.1:54321", local: true }
      : { origin: "https://prod.example.com" },
  );
  host.state.update((state) => ({ ...state, status: "open" }));
  const result = signal("");

  const setUpgrade = (phase: UpgradeStatusView["phase"]) =>
    host.upgrade.set({
      id: "u1",
      state: "running",
      phase,
      from: "0.9.0",
      to: "0.9.1",
      startedAt: Date.now(),
      log: [],
    });

  Object.assign(host, {
    agent: (id: string) => ({ id, name: id }),
    tasks: () => [],
    async call(_target: string, action: string, args: Record<string, unknown>) {
      if (action === "send") {
        result.set(`sent ${JSON.stringify(args.text)}`);
        return { message: { data: { held: false, woke: [] } } };
      }
      return {};
    },
  });
  resumeComposerOutbox(host);

  const members: MemberView[] = [
    { agentId: "Ada", sessionId: null, lastSeq: 0, status: "idle" },
  ];

  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <Button label="Waiting" onPress={() => setUpgrade("waiting")} />
        <Button label="Downloading" onPress={() => setUpgrade("downloading")} />
        <Button
          label="Updated"
          onPress={() =>
            host.upgrade.set({
              id: "u1",
              state: "done",
              phase: "verifying",
              from: "0.9.0",
              to: "0.9.1",
              startedAt: Date.now(),
              finishedAt: Date.now(),
              log: [],
            })
          }
        />
        <Composer
          id="alpha"
          name="alpha"
          members={members}
          group
          phone={false}
          tablet={false}
          writing
          projectId="project"
          held={[]}
        />
        <Text>{result()}</Text>
      </View>
    </Host.Provider>
  );
}

void Storage.getItem("local").then((local) =>
  mount(() => <Fixture local={local === "true"} />),
);
