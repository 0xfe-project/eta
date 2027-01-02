/**
 * The `machines` plugin: the computers sessions can run on.
 *
 * The list is the database, whose `status` the hub keeps true (a daemon is `online` exactly while
 * its link is up). What can be done: name a machine, make an install code for a new one, approve
 * a pending one by its fingerprint, remove one, bring one's daemon up to date, look at the tailnet
 * for computers to add, list the aliases in the host's `~/.ssh/config`, and put the daemon on one
 * or more of them over SSH.
 *
 * An install over SSH takes a while (a build is tens of megabytes): the call returns at once and
 * its steps are the `installs` section, which the page watches.
 */
import type {
  MachineInstallView,
  MachineRemovePreview,
  MachineRemoveResult,
  MachineResults,
  MachineView,
  TailnetPeerView,
} from "@eta/client-contracts";
import type { DaemonBuilds } from "./builds";
import type { MachineHub } from "./hub";
import type { SshRunner } from "./install";
import type { SshConfigDiscovery } from "./ssh-config";
import type { MachineRecord, MachineStore } from "./store";
import type { Tailscale } from "./tailscale";
import { Args, productPlugin, publish } from "../wire";
import { existingMachineForSshTarget } from "./host-target";
import { installDaemon } from "./install";
import { installCommand } from "./install-script";

export interface MachinesDeps {
  machines: MachineStore;
  hub: MachineHub;
  removePreview: (machineId: string) => MachineRemovePreview;
  remove: (
    machineId: string,
    options?: { disableDaemonService?: boolean },
  ) => Promise<MachineRemoveResult>;
  changed: () => void;
  /** Where a daemon should dial when the caller does not say: best daemon-reachable address. */
  defaultUrl: () => Promise<string>;
  /** Where a phone should dial when the caller does not say; defaults to `defaultUrl`. */
  phoneUrl?: (() => Promise<string>) | undefined;
  /** All reachable addresses & Tailscale HTTPS status for this host. */
  addresses: () => Promise<MachineResults["addresses"]>;
  /** Toggle Tailscale HTTPS (`tailscale serve`) on this host. */
  setTailscaleServe?:
    | ((input: {
        enabled: boolean;
        port?: number;
      }) => Promise<MachineResults["setTailscaleServe"]>)
    | undefined;
  /** Replace the host's access token. */
  rotateAccessToken?: (() => MachineResults["rotateAccessToken"]) | undefined;
  /** Listen on the local network beside this computer, or stop. */
  setLanAccess?:
    | ((input: { enabled: boolean }) => Promise<MachineResults["setLanAccess"]>)
    | undefined;
  /** Tailscale on this host, for discovery; without it the tailnet is never looked at. */
  tailscale?: Tailscale | undefined;
  /** The daemon builds carried, what `install` sends. */
  builds?: DaemonBuilds | undefined;
  /** How `install` reaches a computer. */
  ssh: SshRunner;
  /** The host's `~/.ssh/config` aliases, for `sshHosts`. */
  sshConfig: () => Promise<SshConfigDiscovery>;
  /** The live token a client needs, when the host asks for one. */
  accessToken?: string | (() => string | undefined) | undefined;
  now?: (() => number) | undefined;
}

/** The installs kept for the page: enough to see a batch of deploys, never a history. */
const KEEP_INSTALLS = 20;

/** An address a daemon can dial: `http(s)://host[:port]`, and nothing after it. */
function originOf(url: string, action: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
      throw new Error("not http(s)");
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    throw new Error(`machines.${action}: not an address: ${url}`);
  }
}

export function machinesPlugin(deps: MachinesDeps, applied: () => void) {
  const installs: MachineInstallView[] = [];
  const viewOf = (machine: MachineRecord): MachineView => ({
    ...machine,
    build: deps.hub.buildOf(machine),
  });

  const urlFor = async (
    asked: string | undefined,
    action: string,
    fallback: () => Promise<string> = deps.defaultUrl,
  ) =>
    originOf(
      asked === undefined || asked.trim() === ""
        ? await fallback()
        : asked.trim(),
      action,
    );

  return productPlugin(
    "machines",
    ({ wire }) => {
      const offs = [
        publish(
          wire,
          "machines",
          {
            list: () => deps.machines.list().map(viewOf),
            installs: () => installs.map((install) => ({ ...install })),
          },
          { eager: true },
        ),
        wire.handle("machines", "rename", (call) => {
          const args = new Args(call);
          const machine = deps.machines.rename(
            args.string("machineId"),
            args.string("name").trim(),
          );
          if (machine === undefined) throw new Error("no such machine");
          deps.changed();
          return { result: { machine: viewOf(machine) } };
        }),
        wire.handle("machines", "setMaxActiveRuns", (call) => {
          const args = new Args(call);
          const machine = deps.machines.setMaxActiveRuns(
            args.string("machineId"),
            args.integer("maxActiveRuns"),
          );
          if (machine === undefined) throw new Error("no such machine");
          deps.changed();
          return { result: { machine: viewOf(machine) } };
        }),
        wire.handle("machines", "enroll", async (call) => {
          const args = new Args(call);
          const url = await urlFor(args.optionalString("url"), "enroll");
          const { code, expiresAt } = deps.machines.enroll(
            args.optionalString("name"),
          );
          return {
            result: {
              code,
              expiresAt,
              url,
              command: installCommand(url, code),
            },
          };
        }),
        // The token goes to a client that is already in: this socket can do all the token can.
        wire.handle("machines", "phoneLink", async (call) => {
          const url = await urlFor(
            new Args(call).optionalString("url"),
            "phoneLink",
            deps.phoneUrl ?? deps.defaultUrl,
          );
          const token =
            typeof deps.accessToken === "function"
              ? deps.accessToken()
              : deps.accessToken;
          const query = new URLSearchParams({
            address: url,
            ...(token === undefined ? {} : { token }),
          });
          return { result: { link: `eta://connect?${query}`, url } };
        }),
        wire.handle("machines", "approve", (call) => {
          const args = new Args(call);
          const machine = deps.hub.approve(
            args.string("machineId"),
            args.string("fingerprint"),
          );
          return { result: { machine: viewOf(machine) } };
        }),
        wire.handle("machines", "removePreview", (call) => {
          const args = new Args(call);
          return { result: deps.removePreview(args.string("machineId")) };
        }),
        wire.handle("machines", "remove", async (call) => {
          const args = new Args(call);
          return {
            result: await deps.remove(args.string("machineId"), {
              ...(args.optionalBoolean("disableDaemonService") === true
                ? { disableDaemonService: true }
                : {}),
            }),
          };
        }),
        wire.handle("machines", "upgrade", async (call) => {
          const machine = await deps.hub.upgrade(
            new Args(call).string("machineId"),
          );
          deps.changed();
          return { result: { machine: viewOf(machine) } };
        }),
        wire.handle("machines", "discover", async () => {
          const status = await deps.tailscale?.status();
          if (status === undefined)
            return {
              result: {
                available: false,
                reason:
                  deps.tailscale?.installed === true
                    ? "Tailscale is not running on this host"
                    : "Tailscale is not installed on this host",
                peers: [],
              },
            };
          const machines = deps.machines.list();
          const peers: TailnetPeerView[] = status.peers.map((peer) => {
            // A node that came in over the tailnet is known by its id; one added by hand may still
            // be recognised by its name.
            const known =
              deps.machines.byTailnetNode(peer.node) ??
              machines.find(
                (machine) =>
                  machine.kind === "daemon" &&
                  machine.name.toLowerCase() === peer.name.toLowerCase(),
              );
            return {
              node: peer.node,
              name: peer.name,
              dnsName: peer.dnsName,
              os: peer.os,
              online: peer.online,
              login: peer.login,
              own:
                peer.login !== null &&
                status.self.login !== null &&
                peer.login === status.self.login,
              machineId: known?.id ?? null,
            };
          });
          return {
            result: {
              available: true,
              self: {
                name: status.self.name,
                dnsName: status.self.dnsName,
                login: status.self.login,
              },
              peers,
            },
          };
        }),
        wire.handle("machines", "addresses", async () => ({
          result: await deps.addresses(),
        })),
        wire.handle("machines", "setLanAccess", async (call) => {
          const enabled = new Args(call).optionalBoolean("enabled");
          if (enabled === undefined)
            throw new Error("machines.setLanAccess needs enabled");
          if (deps.setLanAccess === undefined)
            throw new Error("LAN access is not available on this host");
          return { result: await deps.setLanAccess({ enabled }) };
        }),
        wire.handle("machines", "rotateAccessToken", async () => {
          if (deps.rotateAccessToken === undefined)
            throw new Error("this host has no token gate");
          return { result: deps.rotateAccessToken() };
        }),
        wire.handle("machines", "setTailscaleServe", async (call) => {
          const args = new Args(call);
          const enabled = args.optionalBoolean("enabled");
          if (enabled === undefined)
            throw new Error("machines.setTailscaleServe needs enabled");
          const port = args.optionalInteger("port");
          if (port !== undefined && (port < 1 || port > 65_535))
            throw new Error(
              "machines.setTailscaleServe: port must be between 1 and 65535",
            );
          if (deps.setTailscaleServe === undefined)
            throw new Error("Tailscale Serve is not available on this host");
          return {
            result: await deps.setTailscaleServe(
              port === undefined ? { enabled } : { enabled, port },
            ),
          };
        }),
        wire.handle("machines", "install", async (call) => {
          const args = new Args(call);
          const host = args.string("host").trim();
          // Something `ssh` would read as an option is not a host.
          if (host === "" || host.startsWith("-") || /\s/.test(host))
            throw new Error(`machines.install: not a host: ${host}`);
          const builds = deps.builds;
          if (builds === undefined)
            throw new Error("this primary carries no daemon builds");
          const url = await urlFor(args.optionalString("url"), "install");
          const name = args.optionalString("name")?.trim();
          const password = args.optionalString("password");
          const port = args.optionalInteger("port");
          if (port !== undefined && (port < 1 || port > 65_535))
            throw new Error(
              "machines.install: port must be between 1 and 65535",
            );
          const bareHost = host.replace(/^.*@/, "").trim().toLowerCase();
          const inFlight = installs.find(
            (item) =>
              item.step !== "done" &&
              item.step !== "failed" &&
              item.host.replace(/^.*@/, "").trim().toLowerCase() === bareHost,
          );
          if (inFlight !== undefined)
            throw new Error(`${host} is already being installed`);
          const existing = await existingMachineForSshTarget({
            machines: deps.machines,
            sshConfig: deps.sshConfig,
            host,
            name: name === undefined || name === "" ? undefined : name,
          });
          if (existing !== undefined)
            throw new Error(
              existing.status === "pending"
                ? `${existing.name} is already waiting for approval; approve it in Machines instead of adding it again`
                : `${existing.name} is already a machine; remove it first to install it again`,
            );
          const { code } = deps.machines.enroll(
            name === undefined || name === ""
              ? host.replace(/^.*@/, "").split(".")[0]
              : name,
          );
          const install: MachineInstallView = {
            id: crypto.randomUUID(),
            host,
            step: "connect",
            error: null,
            machineId: null,
            startedAt: (deps.now ?? Date.now)(),
          };
          installs.unshift(install);
          installs.splice(KEEP_INSTALLS);
          const moved = (): void => wire.pushNow("machines");
          moved();
          // The call is answered now; the install goes on, and its steps are the section.
          void installDaemon(
            { host, url, code, password, port },
            {
              builds,
              ssh: deps.ssh,
              onStep: (step) => {
                install.step = step;
                moved();
              },
            },
          ).then(
            () => {
              install.step = "done";
              const machine = deps.machines.enrolledWith(code);
              install.machineId = machine?.id ?? null;
              // Installed over SSH by this host: the user's own ssh login is the authorization,
              // so the machine comes in now instead of waiting for a fingerprint to be typed.
              if (machine?.status === "pending") {
                try {
                  deps.hub.admit(machine.id);
                } catch {
                  // Removed while the install ran: nothing to admit.
                }
              }
              deps.changed();
              moved();
            },
            (error: unknown) => {
              install.step = "failed";
              install.error =
                error instanceof Error ? error.message : String(error);
              moved();
            },
          );
          return { result: { installId: install.id } };
        }),
        wire.handle("machines", "sshHosts", async () => {
          const found = await deps.sshConfig();
          // Mark aliases that are already machines here, by alias or by HostName. An approved
          // machine wins over a pending one if both carry the same name.
          const rank = { online: 3, offline: 2, pending: 1 } as const;
          const names = new Map<
            string,
            { id: string; status: MachineRecord["status"] }
          >();
          for (const machine of deps.machines.list()) {
            if (machine.kind !== "daemon") continue;
            const key = machine.name.toLowerCase();
            const current = names.get(key);
            if (
              current === undefined ||
              rank[machine.status] > rank[current.status]
            )
              names.set(key, { id: machine.id, status: machine.status });
          }
          return {
            result: {
              ...found,
              hosts: found.hosts.map((host) => {
                const match =
                  names.get(host.alias.toLowerCase()) ??
                  (host.hostname === null
                    ? undefined
                    : names.get(host.hostname.toLowerCase()));
                return {
                  ...host,
                  machineId: match?.id ?? null,
                  machineStatus: match?.status ?? null,
                };
              }),
            },
          };
        }),
      ];
      return () => {
        for (const off of offs.splice(0)) off();
      };
    },
    applied,
  );
}
