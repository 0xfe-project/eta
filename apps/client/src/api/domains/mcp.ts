import type {
  McpArgs,
  McpFileScope,
  McpResults,
  McpServerView,
} from "@eta/client-contracts";
import type { ErrorPolicy } from "../eta-query";
import type { ApiTransport } from "../transport";
import type { SubscriptionReader } from "../use-subscription";
import { queryOptions, skipToken } from "tanstack-query-nsh";
import { etaMutationOptions } from "../eta-query";
import { queryKeys } from "../keys";

export const mcpApi = {
  subscriptions: {
    servers: () => ({
      target: "mcp",
      ready: (reader: SubscriptionReader) =>
        reader.section<McpServerView[]>("list") !== undefined,
      select: (reader: SubscriptionReader) => reader.list<McpServerView>(),
    }),
  },

  queries: {
    servers: (
      transport: ApiTransport,
      scope: McpFileScope,
      options?: { enabled?: boolean; errorPolicy?: ErrorPolicy },
    ) =>
      queryOptions({
        queryKey: queryKeys.mcp.servers(scope),
        queryFn:
          options?.enabled === false
            ? skipToken
            : () => transport.trpc.mcp.servers.query({ scope }),
        staleTime: 0,
        meta: { errorPolicy: options?.errorPolicy ?? ("inline" as const) },
      }),
  },

  mutations: {
    saveServer: (
      transport: ApiTransport,
      errorPolicy: ErrorPolicy = "inline",
    ) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: McpArgs["saveServer"]) =>
          transport.trpc.mcp.saveServer.mutate(vars),
        invalidates: (
          _data: McpResults["saveServer"],
          vars: McpArgs["saveServer"],
        ) => [queryKeys.mcp.servers(vars.scope)],
        errorPolicy,
      }),

    deleteServer: (
      transport: ApiTransport,
      errorPolicy: ErrorPolicy = "inline",
    ) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: McpArgs["deleteServer"]) =>
          transport.trpc.mcp.deleteServer.mutate(vars),
        invalidates: (
          _data: McpResults["deleteServer"],
          vars: McpArgs["deleteServer"],
        ) => [queryKeys.mcp.servers(vars.scope)],
        errorPolicy,
      }),

    login: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: McpArgs["login"]) =>
          transport.trpc.mcp.login.mutate(vars),
        errorPolicy: "global" as const,
      }),

    completeLogin: (
      transport: ApiTransport,
      errorPolicy: ErrorPolicy = "global",
    ) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: McpArgs["completeLogin"]) =>
          transport.trpc.mcp.completeLogin.mutate(vars),
        invalidates: [queryKeys.mcp.serversAll()],
        errorPolicy,
      }),

    reconnect: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: McpArgs["reconnect"]) =>
          transport.trpc.mcp.reconnect.mutate(vars),
        errorPolicy: "global" as const,
      }),

    logout: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: McpArgs["logout"]) =>
          transport.trpc.mcp.logout.mutate(vars),
        invalidates: [queryKeys.mcp.serversAll()],
        errorPolicy: "global" as const,
      }),
  },
};
