import type {
  MachineResults,
  TailscaleServeStatusView,
} from "@eta/client-contracts";
import { mount, Storage, View, windowSize } from "nsh";
import { Screen } from "../../src/components/theme";
import { MachinesSection } from "../../src/next/pages/settings/crud-machines-hosts";
import { Machines } from "../../src/pages/settings/machines/machines";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

/**
 * Settings › Machines on a Host whose access token can be shown, copied and replaced: the
 * Minimalist page (storage `ui` empty) or the Colorful one (`ui` = `colorful`). Storage `gated`
 * empty is a Host only this computer can reach, with no token. Each `machines.rotateAccessToken`
 * answers with the next token of `tokens`.
 */
const tokens = ["first-token-aaaaaaaaaaaa", "second-token-bbbbbbbbbbb"];

const tailscaleServe: TailscaleServeStatusView = {
  installed: false,
  running: false,
  magicDnsName: null,
  httpsCapable: null,
  enabled: false,
  activeUrl: null,
  port: 443,
};

function Fixture(props: { ui: string; gated: boolean }) {
  const host = createHost();
  let current = 0;
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: ["machines.addresses", "machines.rotateAccessToken"],
  }));
  host.call = (async (target: string, action: string) => {
    if (target === "machines" && action === "addresses") {
      const result: MachineResults["addresses"] = {
        tailnet: null,
        routes: [],
        preferredUrl: null,
        listeningHost: props.gated ? "0.0.0.0" : "127.0.0.1",
        port: 8787,
        tailscaleServe,
        ...(props.gated ? { accessToken: tokens[current] } : {}),
      };
      return result;
    }
    if (target === "machines" && action === "rotateAccessToken") {
      current += 1;
      return { accessToken: tokens[current] };
    }
    return {};
  }) as typeof host.call;
  const layout = () => (windowSize().width < 600 ? "phone" : "desktop");
  return (
    <Host.Provider value={host}>
      <Screen.Provider value={layout}>
        <Palette.Provider value={() => palette("light")}>
          <View style={{ flex: 1 }}>
            <If
              when={props.ui === "colorful"}
              else={
                <Machines
                  machines={[]}
                  layout={layout()}
                  onTask={() => {}}
                  onBack={() => {}}
                />
              }
            >
              <MachinesSection />
            </If>
          </View>
        </Palette.Provider>
      </Screen.Provider>
    </Host.Provider>
  );
}

void Promise.all([Storage.getItem("ui"), Storage.getItem("gated")]).then(
  ([ui, gated]) =>
    mount(() => <Fixture ui={ui ?? ""} gated={Boolean(gated)} />),
);
