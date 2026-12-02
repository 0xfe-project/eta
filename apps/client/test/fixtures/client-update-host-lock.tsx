import { mount, Storage, View } from "nsh";
import { Screen } from "../../src/components";
import { ClientUpdateConfirm } from "../../src/pages/settings/updates/client-app";
import { clientUpdate } from "../../src/services/client-update";
import { createHost, Host } from "../../src/services/host";

function Fixture(props: {
  local: boolean;
  running: boolean;
  restarting: boolean;
}) {
  const host = createHost();
  clientUpdate.restarting.set(props.restarting);
  host.address.set({ origin: "http://127.0.0.1:4100", local: props.local });
  if (props.running)
    host.upgrade.set({
      id: "u1",
      state: "running",
      phase: "waiting",
      from: "1.0.0",
      startedAt: Date.now(),
      log: [],
    });
  return (
    <Screen.Provider value={() => "desktop"}>
      <Host.Provider value={host}>
        <View style={{ flex: 1 }}>
          <ClientUpdateConfirm onClose={() => {}} />
        </View>
      </Host.Provider>
    </Screen.Provider>
  );
}

void Promise.all([
  Storage.getItem("local"),
  Storage.getItem("running"),
  Storage.getItem("restarting"),
]).then(([local, running, restarting]) =>
  mount(() => (
    <Fixture
      local={local === "yes"}
      running={running === "yes"}
      restarting={restarting === "yes"}
    />
  )),
);
