import type { McpFileScope } from "@eta/client-contracts";
/**
 * The `mcp` plugin: the settings page's view of every agent's MCP servers, and the calls that
 * connect them, sign in to them, and edit the files they are declared in.
 *
 * One section, `list`. `login` returns the provider's address for the browser to open; the browser
 * comes back to the host's callback route (`service.route`), or, when the host cannot be reached
 * from the browser the user is in front of, the user pastes the redirect URL into `completeLogin`.
 *
 * The file calls take a `scope` (`client-contracts`' `McpFileScope`): the user's `~/.eta/mcp.json`,
 * or a project's `.mcp.json` by its project id — the host resolves the path, so a call never
 * names one. Plugin servers live in the plugin, not in these files, and have no file calls.
 */
import type { CallFrame } from "@eta/client-wire-proto";
import type { McpService } from "./service";
import { Args, productPlugin, publish } from "../wire";

export interface McpPluginDeps {
  service: McpService;
}

/** The `server` argument, as the caller sent it; the service checks what is in it. */
function serverOf(call: CallFrame): unknown {
  const server = (call.args as { server?: unknown } | null | undefined)?.server;
  if (typeof server !== "object" || server === null || Array.isArray(server))
    throw new Error(`${call.target}.${call.action} needs server`);
  return server;
}

/** The scope argument, checked here so every file call takes the same shape. */
function scopeOf(call: CallFrame): McpFileScope {
  const raw = (call.args as { scope?: unknown } | null | undefined)?.scope;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new Error(`${call.target}.${call.action} needs scope`);
  const scope = raw as Record<string, unknown>;
  if (scope.kind === "global") return { kind: "global" };
  if (
    scope.kind === "project" &&
    typeof scope.projectId === "string" &&
    scope.projectId.trim() !== ""
  )
    return { kind: "project", projectId: scope.projectId };
  throw new Error(
    `${call.target}.${call.action}: scope is { kind: "global" } or { kind: "project", projectId }`,
  );
}

export function mcpPlugin(deps: McpPluginDeps, applied: () => void) {
  const { service } = deps;
  return productPlugin(
    "mcp",
    ({ wire }) => {
      const offs = [
        publish(wire, "mcp", { list: () => service.list() }),

        wire.handle("mcp", "connect", async (call) => {
          const args = new Args(call);
          return {
            result: await service.connect(
              args.string("agentId"),
              args.string("server"),
              false,
            ),
          };
        }),

        wire.handle("mcp", "reconnect", async (call) => {
          const args = new Args(call);
          return {
            result: await service.connect(
              args.string("agentId"),
              args.string("server"),
              true,
            ),
          };
        }),

        wire.handle("mcp", "login", async (call) => {
          const args = new Args(call);
          return {
            result: await service.login(
              args.string("agentId"),
              args.string("server"),
              args.optionalString("redirectOrigin"),
            ),
          };
        }),

        wire.handle("mcp", "completeLogin", async (call) => {
          const args = new Args(call);
          await service.completeLogin(
            args.string("pendingId"),
            args.string("callbackUrl"),
          );
          return { result: { ok: true } };
        }),

        wire.handle("mcp", "logout", async (call) => {
          const args = new Args(call);
          await service.logout(args.string("agentId"), args.string("server"));
          return { result: {} };
        }),

        wire.handle("mcp", "servers", (call) => {
          return { result: service.fileServers(scopeOf(call)) };
        }),

        wire.handle("mcp", "saveServer", (call) => {
          const args = new Args(call);
          return {
            result: service.saveServer(
              scopeOf(call),
              serverOf(call),
              args.optionalString("previousName"),
            ),
          };
        }),

        wire.handle("mcp", "deleteServer", (call) => {
          const args = new Args(call);
          return {
            result: service.deleteServer(scopeOf(call), args.string("name")),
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
