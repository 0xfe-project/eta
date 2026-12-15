import type { McpServerView } from "@eta/client-contracts";
import { uiText } from "../i18n";

const stateLabels = {
  connected: "mcpConnected",
  cached: "mcpCached",
  "not-connected": "mcpNotConnected",
  failed: "failed",
  "needs-auth": "mcpNeedsSignIn",
  disabled: "mcpDisabled",
} as const;

const lifecycleLabels = {
  lazy: "mcpLazy",
  "keep-alive": "mcpKeepAlive",
  "lazy-keep-alive": "mcpLazyKeepAlive",
} as const;

const transports = { stdio: "stdio", http: "HTTP", sse: "SSE" } as const;

/** Localized status label prioritizing `needs_login` auth state over transport state. */
export function serverStatus(item: McpServerView): string {
  if (item.auth === "needs_login") return uiText("mcpNeedsSignIn");
  const key = stateLabels[item.state];
  if (key) return uiText(key);
  if ((item.state as string) === "ready") return uiText("mcpConnected");
  return String(item.state || uiText("mcpNotConnected"));
}

/** Short transport name (`stdio`, `HTTP`, or `SSE`). */
export function transportName(item: McpServerView): string {
  return transports[item.transport] ?? String(item.transport);
}

/** Formatted transport + lifecycle description string. */
export function transportDescription(item: McpServerView): string {
  const transport = transportName(item);
  const lifecycleKey = lifecycleLabels[item.lifecycle];
  const lifecycle = lifecycleKey
    ? uiText(lifecycleKey)
    : String(item.lifecycle);
  return `${transport} · ${lifecycle}`;
}

/** Localized tool count summary for an MCP server. */
export function toolsDescription(count: number): string {
  return uiText(count === 1 ? "mcpOneTool" : "mcpToolCount", { count });
}

/** Semantic color tone for an MCP server's connection/auth state. */
export function statusTone(
  item: McpServerView,
): "red" | "warning" | "green" | "muted" {
  if (item.state === "failed") return "red";
  if (item.auth === "needs_login") return "warning";
  return item.state === "connected" || (item.state as string) === "ready"
    ? "green"
    : "muted";
}

/** Stable composite identifier for an active MCP connection row. */
export function mcpServerKey(
  item: Pick<McpServerView, "agentId" | "source" | "server">,
): string {
  return JSON.stringify([item.agentId, item.source, item.server]);
}
