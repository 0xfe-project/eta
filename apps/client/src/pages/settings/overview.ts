import type {
  AcpMachineList,
  BoardTaskView,
  ChannelView,
  DiagnosticsStatus,
  LlmAccounts,
  MachineView,
  McpServerView,
  MemoryGovernanceSettings,
  ProvidersView,
} from "@eta/client-contracts";
import type { IconName } from "../../components/icons";
import type { Message } from "../../i18n";
import type { AppearanceProps } from "./appearance";
import { effect } from "nsh";
import { useSavedHosts } from "../../app/saved-hosts";
import { uiText, useText } from "../../i18n";
import { follow, useHost } from "../../services/host";
import { onMac } from "../../services/mac-permissions";
import { needsAttention } from "./channels/model";
import { createRuntimeListing } from "./runtimes/listing";

export const sections = [
  ["Agents", "robot", "agents"],
  ["Model services", "plugsConnected", "modelServices"],
  ["Machines", "monitor", "machines"],
  ["MCP servers", "plug", "mcpServers"],
  ["Plugins", "plugins", "plugins"],
  ["External agents", "terminal", "externalAgents"],
  ["Tasks", "tasks", "tasks"],
  ["Memory", "book", "memory"],
  ["Chat channels", "chat", "chatChannels"],
  ["Runtimes", "cpu", "runtimes"],
  ["Network", "globe", "network"],
  ["Diagnostics", "scroll", "diagnostics"],
  ["Archived", "archive", "archived"],
  // The macOS app lists what macOS lets it do on the same page.
  [
    "Notifications",
    "bell",
    onMac ? "notificationsAndPermissions" : "notifications",
  ],
  ["Appearance", "palette", "appearance"],
  ["Hosts", "link", "hosts"],
  ["Update", "arrowCircleUp", "update"],
] as const satisfies readonly (readonly [string, IconName, Message])[];

export type SettingsSection = (typeof sections)[number][0];

export function useSettingsOverview(theme: () => AppearanceProps["theme"]) {
  const host = useHost();
  const savedHosts = useSavedHosts();
  const text = useText();
  const providers = () => host.section<ProvidersView>("providers", "config");
  const machines = () => host.list<MachineView>("machines");
  const acp = () =>
    host.section<Record<string, AcpMachineList>>("acp", "machines") ?? {};
  const externalAgents = () =>
    Object.entries(acp()).flatMap(([machineId, value]) =>
      (value.agents ?? []).map((agent) => ({ machineId, agent })),
    );
  follow(() => "machines");
  follow(() => "mcp");
  follow(() => "acp");
  follow(() => (host.can("diagnostics.logs") ? "diagnostics" : undefined));
  follow(() => "channels");
  follow(() => (host.can("memory.setSettings") ? "memory" : undefined));
  // A daemon's external agents are in the `acp` section only once it was asked while online:
  // ask each online daemon once, and again after it was offline.
  const askedAcp = new Set<string>();
  effect(() => {
    if (host.state().status !== "open" || !host.can("acp.refresh")) return;
    for (const machine of machines()) {
      if (machine.kind !== "daemon") continue;
      if (machine.status !== "online") {
        askedAcp.delete(machine.id);
        continue;
      }
      if (askedAcp.has(machine.id)) continue;
      askedAcp.add(machine.id);
      void host
        .call("acp", "refresh", { machineId: machine.id }, { silent: true })
        .catch(() => askedAcp.delete(machine.id));
    }
  });
  const runtimes = createRuntimeListing();
  // The Update row says which build runs, so read it once the host allows
  // it rather than waiting for the Update pane to be opened.
  let checking = false;
  effect(() => {
    if (
      checking ||
      host.upgradeCheck() ||
      host.state().status !== "open" ||
      !host.can("upgrade.check")
    )
      return;
    checking = true;
    void host.checkUpgrade().catch(() => {
      checking = false;
    });
  });
  const summary = (
    name: SettingsSection,
  ): {
    text: string;
    tone?: "warning" | "red";
    /** The short count or version beside the section in the desktop column. */
    badge?: string;
  } => {
    switch (name) {
      case "Agents": {
        const count = host.people().length;
        return {
          text: String(count),
          badge: count ? String(count) : undefined,
        };
      }
      case "Model services": {
        const sources = [
          ...(providers()?.providers ?? []).map(
            (source) => source.models.length > 0,
          ),
          ...(
            host.section<LlmAccounts>("llm", "accounts")?.connections ?? []
          ).map((connection) => connection.state !== "needs_login"),
        ];
        const count = sources.filter((works) => !works).length;
        return count
          ? {
              text: uiText("settingsNeedsAttentionCount", { count }),
              tone: "warning",
              badge: String(count),
            }
          : {
              text: String(sources.length),
              badge: sources.length ? String(sources.length) : undefined,
            };
      }
      case "Machines": {
        const online = machines().filter(
          (item) => item.status === "online",
        ).length;
        return {
          text: uiText("machinesOnlineCount", { count: online }),
          badge: online ? String(online) : undefined,
        };
      }
      case "MCP servers": {
        const servers = host.list<McpServerView>("mcp");
        const needsLogin = new Set(
          servers
            .filter((item) => item.auth === "needs_login")
            .map((item) => item.server),
        ).size;
        const count = new Set(servers.map((item) => item.server)).size;
        return needsLogin
          ? {
              text: uiText("settingsNeedsSignInCount", { count: needsLogin }),
              tone: "warning",
              badge: String(needsLogin),
            }
          : { text: String(count), badge: count ? String(count) : undefined };
      }
      case "Plugins":
        return { text: "" };
      case "External agents": {
        const count = externalAgents().length;
        return {
          text: String(count),
          badge: count ? String(count) : undefined,
        };
      }
      case "Tasks":
        return { text: "" };
      case "Memory": {
        const mem = host.section<MemoryGovernanceSettings>(
          "memory",
          "settings",
        );
        if (mem === undefined) return { text: "" };
        return {
          text: uiText(mem.autoConsolidate ? "memoryAutoOn" : "memoryAutoOff"),
        };
      }
      case "Chat channels": {
        const channels = host.list<ChannelView>("channels");
        const count = channels.filter(needsAttention).length;
        return count
          ? {
              text: uiText("settingsNeedsAttentionCount", { count }),
              tone: "warning",
              badge: String(count),
            }
          : {
              text: String(channels.length),
              badge: channels.length ? String(channels.length) : undefined,
            };
      }
      case "Runtimes": {
        const count = runtimes.available();
        return {
          text: uiText("runtimesAvailableCount", { count }),
          badge: count ? String(count) : undefined,
        };
      }
      case "Network": {
        const open = providers()?.privateNetwork;
        const invalid = open?.invalid.length ?? 0;
        if (invalid)
          return {
            text: uiText("settingsNeedsAttentionCount", { count: invalid }),
            tone: "warning",
            badge: String(invalid),
          };
        const allowed = open?.allow.length ?? 0;
        return {
          text: [
            String(allowed),
            ...(open?.loopback ? ["localhost"] : []),
          ].join(" · "),
          badge: allowed ? String(allowed) : undefined,
        };
      }
      case "Diagnostics": {
        const errors =
          host.section<DiagnosticsStatus>("diagnostics", "status")?.errors ?? 0;
        return errors
          ? { text: String(errors), tone: "warning", badge: String(errors) }
          : { text: "" };
      }
      case "Archived": {
        const count =
          host.conversations().filter((item) => item.archived).length +
          host.list<BoardTaskView>("tasks", "archived").length;
        return {
          text: String(count),
          badge: count ? String(count) : undefined,
        };
      }
      case "Notifications":
        return { text: "" };
      case "Appearance":
        return {
          text: text(theme()),
        };
      case "Hosts": {
        const origin = host.address()?.origin;
        const count = savedHosts.hosts().length;
        return {
          text: origin ? savedHosts.displayName(origin) : String(count),
          badge: count ? String(count) : undefined,
        };
      }
      case "Update": {
        const check = host.upgradeCheck();
        if (!check) return { text: "" };
        return check.available && check.latest
          ? {
              text: uiText("settingsUpdateAvailable", {
                version: check.version,
                latest: check.latest,
              }),
              tone: "warning",
              badge: check.latest,
            }
          : {
              text: uiText("settingsUpdateUpToDate", {
                version: check.version,
              }),
            };
      }
    }
  };

  return { providers, machines, externalAgents, runtimes, summary };
}
