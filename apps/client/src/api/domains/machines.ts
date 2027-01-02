import type { MachineArgs, MachineResults } from "@eta/client-contracts";
import type { ApiTransport } from "../transport";
import {
  LAN_ACCESS_CALL_TIMEOUT_MS,
  syncLocalSessionAuth,
  TAILSCALE_SERVE_CALL_TIMEOUT_MS,
} from "../../shared/remote-access";
import { etaMutationOptions, mutationOf } from "../eta-query";
import { queryKeys } from "../keys";

export const machinesApi = {
  queries: {
    /** `undefined` when the answer carries no Tailscale status. */
    addresses: (transport: ApiTransport) => ({
      queryKey: queryKeys.machines.addresses(),
      queryFn: async (): Promise<MachineResults["addresses"] | undefined> => {
        const result = await transport.trpc.machines.addresses.query({});
        return result?.tailscaleServe ? result : undefined;
      },
    }),
    removePreview: (
      transport: ApiTransport,
      vars: MachineArgs["removePreview"],
    ) => ({
      queryKey: queryKeys.machines.removePreview(vars.machineId),
      queryFn: () => transport.trpc.machines.removePreview.query(vars),
    }),
    sshHosts: (transport: ApiTransport) => ({
      queryKey: queryKeys.machines.sshHosts(),
      queryFn: () => transport.trpc.machines.sshHosts.query({}),
    }),
  },

  mutations: {
    rename: mutationOf((trpc) => trpc.machines.rename),
    setMaxActiveRuns: mutationOf((trpc) => trpc.machines.setMaxActiveRuns),
    remove: mutationOf((trpc) => trpc.machines.remove),
    approve: mutationOf((trpc) => trpc.machines.approve),
    enroll: mutationOf((trpc) => trpc.machines.enroll),
    install: mutationOf((trpc) => trpc.machines.install),

    /** Renames, then sets the run limit, each only when given; a failure stops there. */
    edit: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: async (vars: {
          machineId: string;
          name?: string;
          maxActiveRuns?: number;
        }) => {
          const { machineId, name, maxActiveRuns } = vars;
          if (name !== undefined)
            await transport.trpc.machines.rename.mutate({ machineId, name });
          if (maxActiveRuns !== undefined)
            await transport.trpc.machines.setMaxActiveRuns.mutate({
              machineId,
              maxActiveRuns,
            });
        },
      }),

    setTailscaleServe: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: async (vars: MachineArgs["setTailscaleServe"]) => {
          const result = await transport.trpc.machines.setTailscaleServe.mutate(
            vars,
            { context: { timeoutMs: TAILSCALE_SERVE_CALL_TIMEOUT_MS } },
          );
          if (result.accessToken)
            void syncLocalSessionAuth(transport.host, result.accessToken);
          return result;
        },
      }),

    /** Settles only once this session holds the token the host now asks for. */
    setLanAccess: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: async (vars: MachineArgs["setLanAccess"]) => {
          const result = await transport.trpc.machines.setLanAccess.mutate(
            vars,
            { context: { timeoutMs: LAN_ACCESS_CALL_TIMEOUT_MS } },
          );
          if (result.accessToken)
            await syncLocalSessionAuth(transport.host, result.accessToken);
          return result;
        },
      }),

    /** Settles only once this session holds the new token. */
    rotateAccessToken: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: async () => {
          const result = await transport.trpc.machines.rotateAccessToken.mutate(
            {},
          );
          await syncLocalSessionAuth(transport.host, result.accessToken);
          return result;
        },
      }),
  },
};
