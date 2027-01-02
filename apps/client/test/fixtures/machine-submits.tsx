import type {
  MachineRemoveResult,
  MachineResults,
  MachineRouteView,
  MachineView,
  TailscaleServeStatusView,
} from "@eta/client-contracts";
import { AUTH_SESSION_PATH } from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { host as nshHost, mount, platform, signal, Text, View } from "nsh";
import { palette, Palette } from "../../src/components/theme";
import { MachinesSection } from "../../src/next/pages/settings/crud-machines-hosts";
import { Machines } from "../../src/pages/settings/machines/machines";
import {
  createHost,
  Host,
  isConnectionWireError,
} from "../../src/services/host";
import { activeToasts } from "../../src/shared/toast-store";

// Settings › Machines in both skins on a Host that holds every submit until the test sends "ok",
// "fail" or "drop" for the oldest one. "addresses" and "phoneLink" answer at once unless
// "hold-addresses" was sent. Token syncs are logged, and held after "hold-auth".

const now = Date.now();
const calls = signal<string[]>([]);
const synced = signal<string[]>([]);
const mode = signal("");
const waiting: {
  action: string;
  args: Record<string, unknown>;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}[] = [];
let holdAddresses = false;
let serveRefuses = false;
let holdAuth = false;
let releaseAuth: (() => void)[] = [];

const base: MachineView = {
  id: "studio",
  kind: "primary",
  name: "studio",
  status: "online",
  fingerprint: null,
  home: "/home/studio",
  os: "linux",
  maxActiveRuns: 2,
  createdAt: now,
  lastSeenAt: now,
  version: "1.0.0",
  platform: "linux-x64",
  install: null,
  protocol: 1,
  updateError: null,
  tailnetNode: null,
  build: null,
};
const initialMachines: MachineView[] = [
  base,
  {
    ...base,
    id: "gpu",
    name: "gpu-box",
    kind: "daemon",
    install: "service",
    build: "current",
  },
  { ...base, id: "new", name: "newcomer", kind: "daemon", status: "pending" },
];

const serve: TailscaleServeStatusView = {
  installed: true,
  running: true,
  magicDnsName: "mac.tail.ts.net",
  httpsCapable: true,
  enabled: false,
  activeUrl: null,
  port: 443,
  holderStatus: "none",
};
const lanRoute: MachineRouteView = {
  kind: "lan",
  url: "http://192.168.1.42:8787",
  label: "LAN",
  reachable: true,
};
let token = "first-token";
let sshConfig: MachineResults["sshHosts"] = {
  available: false,
  reason: "No ~/.ssh/config on this host",
  hosts: [],
};
let serveNow = serve;
let lanOn = false;
let lanRefuses = false;
let daemonServiceOutcome: MachineRemoveResult["daemonService"];

const addresses = (): MachineResults["addresses"] => ({
  tailnet: null,
  routes: lanOn ? [lanRoute] : [],
  preferredUrl: null,
  listeningHost: "127.0.0.1",
  port: 8787,
  tailscaleServe: serveNow,
  accessToken: token,
  lan: { available: true, enabled: lanOn, port: lanOn ? 8787 : null },
});

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://host.invalid" });
  let machines = initialMachines;
  const publish = () =>
    host.state.update((state) => ({
      ...state,
      status: "open",
      ops: [
        "machines.addresses",
        "machines.phoneLink",
        "machines.setTailscaleServe",
        "machines.setLanAccess",
        "machines.rotateAccessToken",
        "machines.rename",
        "machines.setMaxActiveRuns",
        "machines.removePreview",
        "machines.remove",
        "machines.approve",
        "machines.enroll",
        "machines.install",
        "machines.sshHosts",
      ],
      targets: {
        machines: {
          version: (state.targets.machines?.version ?? 0) + 1,
          revisions: {},
          sections: { list: machines, installs: [] },
        },
      },
    }));
  publish();

  host.setToken = (next: string) => {
    synced.update((all) => [...all, next]);
  };
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    if (String(input).endsWith(AUTH_SESSION_PATH)) {
      const header = (init?.headers as Record<string, string>).Authorization;
      synced.update((all) => [...all, header!.replace("Bearer ", "")]);
      if (holdAuth)
        await new Promise<void>((resolve) => releaseAuth.push(resolve));
    }
    return new Response(null, { status: 204 });
  }) as typeof fetch;

  function answer(action: string, args: Record<string, unknown>): unknown {
    if (action === "addresses") return addresses();
    if (action === "sshHosts") return sshConfig;
    if (action === "setTailscaleServe") {
      const enabled = args.enabled === true;
      serveNow = {
        ...serve,
        enabled,
        activeUrl: enabled ? "https://mac.tail.ts.net" : null,
      };
      return {
        ok: !serveRefuses,
        tailscaleServe: serveNow,
        routes: enabled
          ? [
              {
                kind: "tailscale_https",
                url: serveNow.activeUrl!,
                label: "Tailscale HTTPS",
                reachable: true,
              },
            ]
          : [],
        preferredUrl: serveNow.activeUrl,
        accessToken: "serve-token",
      };
    }
    if (action === "setLanAccess") {
      if (args.enabled === true && lanRefuses)
        return {
          lan: {
            available: true,
            enabled: false,
            port: null,
            error: "No port could be opened",
          },
          routes: [],
          preferredUrl: null,
        };
      lanOn = args.enabled === true;
      token = "lan-token";
      return {
        lan: { available: true, enabled: lanOn, port: lanOn ? 8787 : null },
        routes: lanOn ? [lanRoute] : [],
        preferredUrl: null,
        accessToken: token,
      };
    }
    if (action === "rotateAccessToken") {
      token = "second-token";
      return { accessToken: token };
    }
    if (action === "removePreview")
      return {
        machine: { id: "gpu", name: "gpu-box" },
        agents: [],
        projects: [{ id: "p", name: "remote-repo", path: "/srv/repo" }],
        conversations: [],
        activeRuns: 0,
        activeReplies: 0,
      };
    if (action === "remove") {
      machines = machines.filter((item) => item.id !== args.machineId);
      publish();
      return {
        machineId: args.machineId,
        ...(daemonServiceOutcome === undefined
          ? {}
          : { daemonService: daemonServiceOutcome }),
      };
    }
    if (action === "enroll")
      return {
        code: "c",
        expiresAt: now + 60_000,
        url: "http://host.invalid",
        command: "eta daemon enroll XYZ",
      };
    if (action === "install") return { installId: "install-1" };
    if (action === "phoneLink")
      return {
        url: String(args.url ?? "http://192.168.1.42:8787"),
        link: "eta://connect?token=t",
      };
    return { machine: base };
  }

  host.call = (<T,>(
    name: string,
    action: string,
    args: Record<string, unknown>,
    options?: { timeoutMs?: number; silent?: boolean },
  ): Promise<T> => {
    // The config host list is a read, not a submit: auto-answered without shifting the
    // numbered submit log that the tests assert on.
    if (action === "sshHosts" && !holdAddresses)
      return Promise.resolve(answer(action, args) as T);
    calls.update((all) => [
      ...all,
      `${name}.${action} ${JSON.stringify(args)}${options?.timeoutMs === undefined ? "" : ` timeoutMs=${options.timeoutMs}`}`,
    ]);
    if ((action === "addresses" || action === "phoneLink") && !holdAddresses)
      return Promise.resolve(answer(action, args) as T);
    return new Promise<T>((resolve, reject) => {
      waiting.push({
        action,
        args,
        resolve: resolve as (value: unknown) => void,
        reject: (error) => {
          if (!options?.silent && isConnectionWireError(error))
            host.noteBlocked();
          reject(error);
        },
      });
    });
  }) as typeof host.call;

  nshHost.on("loopback", () => {
    host.address.set({ origin: "http://127.0.0.1:54804" });
  });
  nshHost.on("lan-refuses", () => {
    lanRefuses = true;
  });
  nshHost.on("ok", () => {
    const call = waiting.shift();
    if (call) call.resolve(answer(call.action, call.args));
  });
  nshHost.on("ok-all", () => {
    for (const call of waiting.splice(0))
      call.resolve(answer(call.action, call.args));
  });
  nshHost.on("serve-refuses", () => {
    serveRefuses = true;
  });
  nshHost.on("removed-service-disabled", () => {
    daemonServiceOutcome = { status: "disabled" };
  });
  nshHost.on("removed-service-failed", () => {
    daemonServiceOutcome = { status: "failed", reason: "launchd is away" };
  });
  nshHost.on("fail", () => {
    waiting.shift()?.reject(new WireError("server", "refused by host"));
  });
  nshHost.on("drop", () => {
    host.state.update((state) => ({ ...state, status: "reconnecting" }));
    waiting
      .shift()
      ?.reject(new WireError("disconnected", "the connection dropped"));
  });
  nshHost.on("reopen", publish);
  nshHost.on("ssh-config", () => {
    sshConfig = {
      available: true,
      path: "/home/eta/.ssh/config",
      hosts: [
        {
          alias: "laptop",
          hostname: "10.0.0.9",
          user: "me",
          port: 2222,
          machineId: null,
          machineStatus: null,
        },
        {
          alias: "workbox",
          hostname: "10.0.0.10",
          user: "me",
          port: null,
          machineId: null,
          machineStatus: null,
        },
        {
          alias: "gpu-box",
          hostname: null,
          user: "cuda",
          port: null,
          machineId: "gpu",
          machineStatus: "online",
        },
        {
          alias: "newcomer",
          hostname: null,
          user: null,
          port: null,
          machineId: "new",
          machineStatus: "pending",
        },
      ],
    };
  });
  nshHost.on("hold-addresses", () => {
    holdAddresses = true;
  });
  nshHost.on("hold-auth", () => {
    holdAuth = true;
    Object.defineProperty(platform, "os", { value: "web", configurable: true });
  });
  nshHost.on("release-auth", () => {
    holdAuth = false;
    for (const release of releaseAuth.splice(0)) release();
  });
  for (const name of ["legacy", "next"])
    nshHost.on(`show-${name}`, () => mode.set(name));

  const Log = () => (
    <View>
      <Text testID="calls">{`calls:${calls().length}`}</Text>
      {calls().map((call, index) => (
        <Text>{`#${index + 1} ${call}`}</Text>
      ))}
      <Text>{`synced:${synced().join(",")}`}</Text>
      <Text>{`banner:${host.error()}`}</Text>
      <Text>{`disconnected:${host.disconnected()}`}</Text>
      <Text>{`toasts:${activeToasts()
        .map((toast) => `${toast.title}/${toast.body ?? ""}`)
        .join(";")}`}</Text>
    </View>
  );

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette("light")}>
        <View style={{ flex: 1 }}>
          <Log />
          <If when={mode() === "legacy"}>
            <Machines
              machines={host.list<MachineView>("machines")}
              layout="desktop"
              onTask={() => {}}
              onBack={() => {}}
            />
          </If>
          <If when={mode() === "next"}>
            <MachinesSection />
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
