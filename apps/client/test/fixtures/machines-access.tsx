import type {
  LanAccessView,
  MachineResults,
  MachineRouteView,
  TailscaleServeStatusView,
} from "@eta/client-contracts";
import { mount, signal, Storage, Text, View, windowSize } from "nsh";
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
 * with it. Storage `firewall` is a Windows Host whose firewall blocks it: turning LAN access on
 * waits for the "Windows: Yes" or "Windows: No" button, and `on` starts with LAN access on.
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

function Fixture(props: { ui: string; gated: boolean; firewall: string }) {
  const host = createHost();
  let current = 0;
  let lan = props.firewall === "on";
  let blocked = props.firewall !== "";
  const answer = signal<((yes: boolean) => void) | undefined>(undefined);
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
    ...(props.firewall ? { firewall: blocked ? "blocked" : "open" } : {}),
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
    options: { timeoutMs?: number } = {},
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
      if (args.enabled && blocked) {
        // Windows leaves its prompt open for two minutes.
        if ((options.timeoutMs ?? 0) < 120_000)
          throw new Error("The call ended while Windows was asking.");
        blocked = !(await new Promise<boolean>((resolve) =>
          answer.set(resolve),
        ));
        answer.set(undefined);
        lan ||= !blocked;
      } else {
        lan = args.enabled === true;
      }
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
            <If when={answer()}>
              {(reply) => (
                <View style={{ flexDirection: "row", gap: 12, padding: 12 }}>
                  <View role="button" onPress={() => reply()(true)}>
                    <Text>Windows: Yes</Text>
                  </View>
                  <View role="button" onPress={() => reply()(false)}>
                    <Text>Windows: No</Text>
                  </View>
                </View>
              )}
            </If>
          </View>
        </Palette.Provider>
      </Screen.Provider>
    </Host.Provider>
  );
}

void Promise.all([
  Storage.getItem("ui"),
  Storage.getItem("gated"),
  Storage.getItem("firewall"),
]).then(([ui, gated, firewall]) =>
  mount(() => (
    <Fixture ui={ui ?? ""} gated={Boolean(gated)} firewall={firewall ?? ""} />
  )),
);
