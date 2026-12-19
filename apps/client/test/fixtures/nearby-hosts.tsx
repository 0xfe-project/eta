import type { NearbyHost } from "../../src/services/nearby-hosts";
import { mount, signal, Storage, Text, View } from "nsh";
import { NearbyHostsList } from "../../src/pages/connection/nearby-hosts-list";

/**
 * The hosts found on this network, from a stand-in for the search: storage `found` is `denied`
 * (the system refused to look), or empty for the two hosts below, one of them saved already.
 * "Picked: …" names the host pressed.
 */
const hosts: NearbyHost[] = [
  { name: "Studio", origin: "http://192.168.1.3:8787", hostId: "h1" },
  { name: "Saved box", origin: "http://192.168.1.9:8787", hostId: "h2" },
];

function Fixture(props: { denied: boolean }) {
  const picked = signal("");
  return (
    <View style={{ flex: 1, padding: 16, gap: 12 }}>
      <NearbyHostsList
        saved={["http://192.168.1.9:8787"]}
        phone={false}
        boxed
        find={() =>
          props.denied
            ? Promise.reject(
                Object.assign(new Error("denied"), {
                  code: "ERR_ACCESS_DENIED",
                }),
              )
            : Promise.resolve(hosts)
        }
        onPick={(host) => picked.set(host.origin)}
      />
      <Text>{`Picked: ${picked()}`}</Text>
    </View>
  );
}

void Storage.getItem("found").then((found) =>
  mount(() => <Fixture denied={found === "denied"} />),
);
