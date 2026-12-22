import type { PluginArgs } from "@eta/client-contracts";
import type { ApiTransport } from "../transport";
import { COMPOSIO_NO_MANAGED_LOGIN } from "@eta/client-contracts";
import { uiText } from "../../i18n";
import { etaMutationOptions, mutationOf } from "../eta-query";
import { queryKeys } from "../keys";
import { thrownBy } from "../use-submit";

type OpenUrl = (url: string) => Promise<unknown>;

export const pluginsApi = {
  queries: {
    marketPreview: (
      transport: ApiTransport,
      vars: PluginArgs["marketPreview"],
    ) => ({
      queryKey: queryKeys.plugins.marketPreview(vars.source, vars.name),
      queryFn: () => transport.trpc.plugins.marketPreview.query(vars),
    }),
  },

  mutations: {
    add: mutationOf((trpc) => trpc.plugins.add),
    update: mutationOf((trpc) => trpc.plugins.update),
    remove: mutationOf((trpc) => trpc.plugins.remove),
    recheck: mutationOf((trpc) => trpc.plugins.recheck),
    configure: mutationOf((trpc) => trpc.plugins.configure),
    setLevel: mutationOf((trpc) => trpc.plugins.setLevel),
    setEnabled: mutationOf((trpc) => trpc.plugins.setEnabled),
    setEnv: mutationOf((trpc) => trpc.plugins.setEnv),
    setHeaders: mutationOf((trpc) => trpc.plugins.setHeaders),
    setTokenHeader: mutationOf((trpc) => trpc.plugins.setTokenHeader),
    testServer: mutationOf((trpc) => trpc.plugins.testServer),
    logoutServer: mutationOf((trpc) => trpc.plugins.logoutServer),
    cursorLoginStart: mutationOf((trpc) => trpc.plugins.cursorLoginStart),

    loginServer: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: async ({
          open,
          ...vars
        }: PluginArgs["loginServer"] & { open: OpenUrl }) => {
          const out = await transport.trpc.plugins.loginServer.mutate(vars);
          if (out?.authorizationUrl) await open(out.authorizationUrl);
        },
      }),

    /**
     * Saves the typed fields, then each server's variables, stopping at the first refusal. A
     * server's `env` is asked for as it is sent, so it holds what was saved meanwhile.
     */
    fillMissing: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: async (vars: {
          name: string;
          fields?: {
            values: PluginArgs["configure"]["values"];
            saved: () => void;
          };
          servers: {
            server: string;
            env: () => PluginArgs["setEnv"]["env"];
            saved: () => void;
          }[];
        }) => {
          const { name } = vars;
          if (vars.fields) {
            await transport.trpc.plugins.configure.mutate({
              name,
              values: vars.fields.values,
            });
            vars.fields.saved();
          }
          for (const { server, env, saved } of vars.servers) {
            await transport.trpc.plugins.setEnv.mutate({
              name,
              server,
              env: env(),
            });
            saved();
          }
        },
      }),

    previewGit: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: PluginArgs["previewGit"]) =>
          transport.trpc.plugins.previewGit.query(vars),
      }),

    marketCatalog: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: PluginArgs["marketCatalog"]) =>
          transport.trpc.plugins.marketCatalog.query(vars),
      }),

    /**
     * Installs at the commit of `shown`, read first when not given, then waits for `installed`.
     */
    marketInstall: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: async (
          vars: PluginArgs["marketPreview"] & {
            shown?: Awaited<
              ReturnType<
                ApiTransport["trpc"]["plugins"]["marketPreview"]["query"]
              >
            >;
            installed?: () => Promise<unknown>;
          },
        ) => {
          const { name, source } = vars;
          const shown =
            vars.shown ??
            (await transport.trpc.plugins.marketPreview.query({
              name,
              source,
            }));
          const result = await transport.trpc.plugins.marketInstall.mutate({
            name: shown.name,
            source,
            sha: shown.sha,
          });
          await vars.installed?.();
          return { shown, result };
        },
      }),

    marketAddSource: mutationOf((trpc) => trpc.plugins.marketAddSource),
    marketRemoveSource: mutationOf((trpc) => trpc.plugins.marketRemoveSource),
    marketSetSourceEnabled: mutationOf(
      (trpc) => trpc.plugins.marketSetSourceEnabled,
    ),
    marketSetProxy: mutationOf((trpc) => trpc.plugins.marketSetProxy),
    marketClearCache: mutationOf((trpc) => trpc.plugins.marketClearCache),

    composioSetKey: mutationOf((trpc) => trpc.plugins.composioSetKey),
    composioClearKey: mutationOf((trpc) => trpc.plugins.composioClearKey),
    composioAdd: mutationOf((trpc) => trpc.plugins.composioAdd),
    composioRemove: mutationOf((trpc) => trpc.plugins.composioRemove),
    composioDisconnect: mutationOf((trpc) => trpc.plugins.composioDisconnect),

    /** Starts a sign-in for one toolkit on Composio and opens its page. */
    connectComposio: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: async (vars: { slug: string; open: OpenUrl }) => {
          const link = await transport.trpc.plugins.composioLink
            .mutate({ slug: vars.slug })
            .catch((problem: unknown) => {
              const error = thrownBy(problem);
              // The host's text names a marker; the user reads the sentence in their language.
              throw error instanceof Error &&
                error.message.startsWith(COMPOSIO_NO_MANAGED_LOGIN)
                ? new Error(uiText("composioNoManagedLogin"))
                : error;
            });
          await vars.open(link.redirectUrl);
        },
      }),
  },
};
