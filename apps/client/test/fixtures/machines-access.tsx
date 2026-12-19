import type {
  LanAccessView,
  MachineResults,
  MachineRouteView,
  TailscaleServeStatusView,
} from "@eta/client-contracts";
import { mount, Storage, View, windowSize } from "nsh";
import { Screen } from "../../src/components/theme";
import { MachinesSection } from "../../src/next/pages/settings/crud-machines-hosts";
import { Machines } from "../../src/pages/settings/machines/machines";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

/**
 * Settings › Machines on a Host whose LAN access can be switched and whose access token can be
 * shown, copied and replaced: the Minimalist page (storage `ui` empty) or the Colorful one (`ui` =
 * `colorful`). Storage `gated` empty is a Host only this computer can reach, with no token. Each
 * `machines.rotateAccessToken` answers with the next token of `tokens`. `machines.setLanAccess`
 * on opens port 8787 at a LAN address and turns the gate on; off closes it, and the gate goes
 * with it.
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
  let lan = false;
  const gated = () => props.gated || lan;
  const routes = (): MachineRouteView[] =>
    lan
      ? [
          {
            kind: "lan",
            url: "http://192.168.1.42:8787",
            label: "LAN",
            reachable: true,
          },
        ]
      : [];
  const lanView = (): LanAccessView => ({
    available: true,
    enabled: lan,
    port: lan ? 8787 : null,
  });
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: [
      "machines.addresses",
      "machines.rotateAccessToken",
      "machines.setLanAccess",
    ],
  }));
  host.call = (async (
    target: string,
    action: string,
    args: { enabled?: boolean } = {},
  ) => {
    if (target === "machines" && action === "addresses") {
      const result: MachineResults["addresses"] = {
        tailnet: null,
        routes: routes(),
        preferredUrl: routes()[0]?.url ?? null,
        listeningHost: "127.0.0.1",
        port: 51550,
        tailscaleServe,
        lan: lanView(),
        ...(gated() ? { accessToken: tokens[current] } : {}),
      };
      return result;
    }
    if (target === "machines" && action === "setLanAccess") {
      lan = args.enabled === true;
      const result: MachineResults["setLanAccess"] = {
        lan: lanView(),
        routes: routes(),
        preferredUrl: routes()[0]?.url ?? null,
        ...(gated() ? { accessToken: tokens[current] } : {}),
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
