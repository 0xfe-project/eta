import { mount, signal, Text, UrlScheme, View } from "nsh";
import { NewTask } from "../../src/pages/tasks/new-task";
import { createHost, Host } from "../../src/services/host";

function Fixture() {
  const host = createHost();
  const remote = UrlScheme.url() === "eta://fixture/remote";
  host.address.set({
    origin: remote ? "https://remote.example.com" : "http://127.0.0.1:4100",
    local: !remote,
  });
  host.upgrade.set({
    id: "upgrade-1",
    state: "running",
    phase: "waiting",
    from: "1.0.0",
    startedAt: Date.now(),
    busy: [{ kind: "task", name: "Existing" }],
    log: [],
  });
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      agents: {
        version: 1,
        revisions: {},
        sections: { list: [{ id: "ada", name: "Ada" }] },
      },
      conversations: {
        version: 1,
        revisions: {},
        sections: { list: [] },
      },
      tasks: {
        version: 1,
        revisions: {},
        sections: { list: [] },
      },
    },
  }));
  const calls = signal<string[]>([]);
  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    calls.update((log) => [
      ...log,
      `${target}.${action} ${JSON.stringify(args)}`,
    ]);
    return undefined as T;
  };
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <Text>{`Calls: ${calls().join(", ")}`}</Text>
        <NewTask phone={false} onOpen={() => {}} onClose={() => {}} />
      </View>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
