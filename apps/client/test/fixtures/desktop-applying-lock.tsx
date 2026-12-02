import { mount, signal, Storage, Text, View } from "nsh";
import { useHostUpdate } from "../../src/pages/settings/updates/host-update";
import { createClientUpdate } from "../../src/services/client-update";
import { createHost, Host } from "../../src/services/host";

function Fixture(props: { local: boolean }) {
  const host = createHost();
  const app = createClientUpdate();
  const calls = signal(0);
  host.address.set({ origin: "http://127.0.0.1:4100", local: props.local });
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: ["upgrade.start"],
  }));
  host.upgradeCheck.set({
    version: "1.0.0",
    latest: "2.0.0",
    available: true,
    prerelease: false,
    heldOnPrerelease: false,
    blocked: null,
    busy: [],
    upstream: { label: "eta", source: "build", saved: null, fallback: "eta" },
    token: { host: null, from: null, saved: null },
    notes: null,
    error: null,
  });
  host.call = (async () => {
    calls.set(calls() + 1);
    return { id: "upgrade-1" };
  }) as typeof host.call;
  function Controls() {
    const update = useHostUpdate(app);
    const button = (label: string, onPress: () => void) => (
      <View role="button" accessibilityLabel={label} onPress={onPress}>
        <Text>{label}</Text>
      </View>
    );
    return (
      <View>
        <Text>{`blocked:${update.applying()} allowed:${update.canUpdate()} calls:${calls()}`}</Text>
        {button("Download", () => app.downloading.set(true))}
        {button("Restart", () => {
          app.downloading.set(false);
          app.restarting.set(true);
        })}
        {button("Fail", () => app.restarting.set(false))}
        {button(
          "Request",
          () => void update.request("start", { force: false }),
        )}
      </View>
    );
  }
  return (
    <Host.Provider value={host}>
      <Controls />
    </Host.Provider>
  );
}
void Storage.getItem("local").then((local) =>
  mount(() => <Fixture local={local !== "no"} />),
);
