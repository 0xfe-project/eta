import type { MachineResults } from "@eta/client-contracts";
import { mount, signal, Storage, Text, View } from "nsh";
import { palette, Palette } from "../../src/components/theme";
import { SshDeployStep } from "../../src/pages/onboarding/ssh-deploy-step";
import { createHost, Host } from "../../src/services/host";

// The first-start SSH step on a host with a ~/.ssh/config. Every `machines.install` is logged;
// the install is published as done so the step settles as it would on a real host.

const calls = signal<string[]>([]);
let noConfig = false;
const withConfig: MachineResults["sshHosts"] = {
  available: true,
  path: "/home/eta/.ssh/config",
  hosts: [
    {
      alias: "laptop",
      hostname: "10.0.0.9",
      user: "me",
      port: 2222,
      machineId: null,
    },
    {
      alias: "gpu-box",
      hostname: null,
      user: "cuda",
      port: null,
      machineId: "gpu",
    },
  ],
};
const sshConfig = (): MachineResults["sshHosts"] =>
  noConfig
    ? {
        available: false,
        reason: "No ~/.ssh/config on this host",
        hosts: [],
      }
    : withConfig;

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://host.invalid" });
  const closed = signal(false);
  const publish = (installs: unknown[] = []) =>
    host.state.update((state) => ({
      ...state,
      status: "open",
      ops: ["machines.install", "machines.sshHosts"],
      targets: {
        machines: {
          version: (state.targets.machines?.version ?? 0) + 1,
          revisions: {},
          sections: { list: [], installs },
        },
      },
    }));
  publish();

  host.call = (<T,>(
    name: string,
    action: string,
    args: Record<string, unknown>,
  ): Promise<T> => {
    if (action === "sshHosts") return Promise.resolve(sshConfig() as T);
    calls.update((all) => [
      ...all,
      `${name}.${action} ${JSON.stringify(args)}`,
    ]);
    if (action === "install") {
      publish([
        {
          id: "install-1",
          host: args.host,
          step: "done",
          error: null,
          machineId: "machine-1",
          startedAt: Date.now(),
        },
      ]);
      return Promise.resolve({ installId: "install-1" } as T);
    }
    return Promise.reject(new Error(`unexpected ${name}.${action}`));
  }) as typeof host.call;

  const Log = () => (
    <View>
      <Text testID="calls">{`calls:${calls().length}`}</Text>
      {calls().map((call, index) => (
        <Text>{`#${index + 1} ${call}`}</Text>
      ))}
      <Text testID="closed">{`closed:${closed()}`}</Text>
    </View>
  );

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette("light")}>
        <View style={{ flex: 1 }}>
          <Log />
          <If when={!closed()}>
            <SshDeployStep onClose={() => closed.set(true)} />
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

void Storage.getItem("noConfig")
  .catch(() => null)
  .then((value) => {
    noConfig = value === "true";
    mount(() => <Fixture />);
  });
