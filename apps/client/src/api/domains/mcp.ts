import type {
  McpArgs,
  McpFileScope,
  McpResults,
  McpServerView,
} from "@eta/client-contracts";
import type { ErrorPolicy } from "../eta-query";
import type { ApiTransport } from "../transport";
import { queryOptions, skipToken } from "tanstack-query-nsh";
import { etaMutationOptions } from "../eta-query";
import { queryKeys } from "../keys";

export const mcpApi = {
  subscriptions: {
    servers: () => ({
      target: "mcp",
      ready: () => true,
      select: (reader: { list: <T>(key?: string) => T[] }) =>
        reader.list<McpServerView>(),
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
            : () => transport.rpc("mcp", "servers", { scope }),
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
          transport.rpc("mcp", "saveServer", vars),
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
          transport.rpc("mcp", "deleteServer", vars),
        invalidates: (
          _data: McpResults["deleteServer"],
          vars: McpArgs["deleteServer"],
        ) => [queryKeys.mcp.servers(vars.scope)],
        errorPolicy,
      }),

    login: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: McpArgs["login"]) =>
          transport.rpc("mcp", "login", vars),
        errorPolicy: "global" as const,
      }),

    completeLogin: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: McpArgs["completeLogin"]) =>
          transport.rpc("mcp", "completeLogin", vars),
        invalidates: [queryKeys.mcp.serversAll()],
        errorPolicy: "global" as const,
      }),

    reconnect: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: McpArgs["reconnect"]) =>
          transport.rpc("mcp", "reconnect", vars),
        errorPolicy: "global" as const,
      }),

    logout: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: McpArgs["logout"]) =>
          transport.rpc("mcp", "logout", vars),
        invalidates: [queryKeys.mcp.serversAll()],
        errorPolicy: "global" as const,
      }),
  },
};
