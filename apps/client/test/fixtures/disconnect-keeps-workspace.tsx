import type { WireSocketEvents } from "@eta/client-contracts/wire";
import { mount, Text, View } from "nsh";
import { Button } from "../../src/components";
import { createHost, follow, Host, useHost } from "../../src/services/host";

/**
 * The sidebar's two facts — the groups and Captain — read the way the workspace reads them
 * (`follow` + the host's lists), over sockets driven by the buttons: "Greet" (the host says hello
 * and sends its snapshots), "Hello only" (a hello whose snapshots have not landed yet), "Renamed"
 * (a fresh snapshot with a group renamed), "Drop" (the socket closes), "Wake" (the app returns to
 * the foreground), "Retry" (a region's Retry) and "Switch host" (the user picks another host).
 */
function Sidebar() {
  const host = useHost();
  follow(() => "conversations");
  follow(() => "agents");
  const groups = () =>
    host
      .list<{ name: string }>("conversations")
      .map((group) => group.name)
      .join(", ") || "none";
  const captain = () => {
    const found = host.captain();
    return found ? `${found.name} ${found.avatarSeed}` : "none";
  };
  return (
    <View>
      <Text>{"Groups: " + groups()}</Text>
      <Text>{"Captain: " + captain()}</Text>
      <Text>{"Disconnected " + (host.disconnected() ? "yes" : "no")}</Text>
      <Text>{"Paused " + (host.paused() ? "yes" : "no")}</Text>
    </View>
  );
}

function Fixture() {
  const sockets: WireSocketEvents[] = [];
  const host = createHost({
    openSocket: (_address, events) => {
      sockets.push(events);
      return { send: () => {}, close: () => {} };
    },
  });
  const address = { origin: "http://fixture.invalid" };
  const say = (frame: unknown) =>
    sockets.at(-1)?.message(JSON.stringify(frame));
  const hello = () => say({ type: "hello", ops: [], mounted: [], state: {} });
  const snapshot = (target: string, list: unknown[]) =>
    say({
      type: "state",
      target,
      version: 1,
      snapshot: { sections: { list }, revisions: { list: "1" } },
    });
  const captain = {
    id: "captain",
    name: "Skipper",
    systemRole: "captain",
    avatarSeed: "harbor",
  };
  const greet = (website = "Website") => {
    hello();
    snapshot("conversations", [
      { id: "c1", name: website },
      { id: "c2", name: "GPU lab" },
    ]);
    snapshot("agents", [captain, { id: "ada", name: "Ada" }]);
  };
  host.start(address);
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1, paddingTop: 48, gap: 8 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button label="Greet" onPress={() => greet()} />
          <Button label="Hello only" onPress={hello} />
          <Button label="Renamed" onPress={() => greet("Website v2")} />
          <Button label="Drop" onPress={() => sockets.at(-1)?.close()} />
          <Button
            label="Wake"
            onPress={() => host.start(address, { keepWorkspace: true })}
          />
          <Button label="Retry" onPress={() => host.retry()} />
          <Button
            label="Switch host"
            onPress={() => host.start({ origin: "http://other.invalid" })}
          />
        </View>
        <Sidebar />
      </View>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
