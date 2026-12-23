import type {
  EtaModelConfig,
  LlmAccounts,
  ProviderHeaders,
  ProviderSummary,
  SourceSummariesVisit,
  SourceSummaryUpdate,
} from "@eta/client-contracts";
import type { WireEvent } from "@eta/client-contracts/wire";
import { mount, signal, Text, UrlScheme, View, windowSize } from "nsh";
import { Settings } from "../../src/pages/settings/settings";
import { createHost, Host } from "../../src/services/host";

function Fixture() {
  const host = createHost();
  const calls = signal("");
  const providerCalls = signal<string[]>([]);
  const mounted = signal(true);
  const mode = UrlScheme.url()?.split("/").pop();
  const connections: LlmAccounts["connections"] = ["one", "two"].map((id) => ({
    id,
    label: id === "one" ? "Lab" : "Other",
    connector: "codex",
    state: "active",
    quotaRevision: id,
    plan: "Team",
    createdAt: "2026-01-01",
  }));
  const configured: ProviderSummary =
    mode === "connection"
      ? {
          id: "source",
          balanceRevision: "first",
          kind: "deepseek",
          name: "Source",
          baseUrl: "https://api.deepseek.com",
          hasApiKey: true,
          headers: { "X-Existing": "one" },
          models: [
            { id: "model-a", name: "Model A" },
            { id: "model-b", name: "Model B" },
          ],
        }
      : {
          id: "source",
          balanceRevision: "first",
          kind: "deepseek",
          name: "Source",
          baseUrl: "https://api.deepseek.com",
          hasApiKey: true,
          models: [{ id: "model" }, { id: "another" }],
        };
  host.state.update((prev) => ({
    ...prev,
    status: "open",
    ops:
      mode === "legacy"
        ? ["providers.readBalance"]
        : ["billing.startSourceSummaries"],
    targets: {
      llm: {
        version: 1,
        revisions: {},
        sections: {
          accounts: {
            ready: true,
            connections,
            connectors: [{ id: "codex", name: "Codex", flow: "oauth_device" }],
          },
          quota: [],
          models: [],
        },
      },
      providers: {
        version: 1,
        revisions: {},
        sections: { config: { revision: "r1", providers: [configured] } },
      },
    },
  }));
  let visits = 0;
  let releaseFirst: (() => void) | undefined;
  let releaseCurrent: (() => void) | undefined;
  let listener: ((event: WireEvent) => void) | undefined;
  host.onEvent = (target, callback) => {
    if (target !== "billing") throw new Error("unexpected event target");
    listener = callback;
    return () => {
      if (listener === callback) listener = undefined;
    };
  };
  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    if (action === "startSourceSummaries") {
      const { visitId } = args as SourceSummariesVisit;
      if (target !== "billing" || !visitId)
        throw new Error("unexpected billing call");
      const visit = ++visits;
      calls.set(`visits ${visit}`);
      if (mode === "offline") throw new Error("offline");
      const send = (summary: SourceSummaryUpdate) =>
        listener?.({ name: "sourceSummary", data: { ...summary, visitId } });
      const account = (id: string, usedPercent: number) =>
        send({
          source: "account",
          id,
          quotaRevision: id,
          value: {
            quota: { period: "weekly", usedPercent },
          },
        });
      const balances = () =>
        send({
          source: "provider",
          id: "source",
          balanceRevision: "first",
          value: {
            balance: {
              lines: [
                { currency: "USD", available: String(visit) },
                { currency: "CNY", available: "0" },
              ],
            },
          },
        });
      const done = () =>
        listener?.({ name: "sourceSummariesDone", data: { visitId } });
      const finish = () => {
        balances();
        account("one", 37.5);
        account("two", 0);
        done();
      };
      if (visit === 1 && mode === "race") releaseFirst = finish;
      else if (visit === 2 && mode === "stale") {
        releaseCurrent = () => {
          send({
            source: "provider",
            id: "source",
            balanceRevision: "first",
            value: null,
          });
          account("one", 42);
          done();
          account("two", 99);
        };
      } else finish();
      return {} as T;
    }
    calls.set(target + "." + action);
    if (
      mode === "connection" &&
      target === "providers" &&
      (action === "save" || action === "delete")
    ) {
      providerCalls.update((prev) => [
        ...prev,
        `${target}.${action} ${JSON.stringify(args ?? {})}`,
      ]);
      if (action === "save") {
        const payload = args as {
          revision: string;
          provider: {
            id: string;
            name?: string;
            baseUrl: string;
            apiKey?: string | null;
            headers?: ProviderHeaders | null;
            models: EtaModelConfig[];
          };
        };
        host.state.update((prev) => {
          const prevProviders = (
            prev.targets.providers?.sections.config as {
              revision: string;
              providers: ProviderSummary[];
            }
          ).providers;
          const nextVersion = (prev.targets.providers?.version ?? 1) + 1;
          const nextProviders = prevProviders.map((entry) => {
            if (entry.id !== payload.provider.id) return entry;
            const nextHasKey =
              payload.provider.apiKey === null
                ? false
                : typeof payload.provider.apiKey === "string"
                  ? payload.provider.apiKey.trim().length > 0
                  : entry.hasApiKey;
            const nextHeaders =
              payload.provider.headers === null
                ? undefined
                : payload.provider.headers !== undefined
                  ? payload.provider.headers
                  : entry.headers;
            const { headers: _old, ...rest } = entry;
            return {
              ...rest,
              ...(payload.provider.name === undefined
                ? {}
                : { name: payload.provider.name }),
              baseUrl: payload.provider.baseUrl,
              hasApiKey: nextHasKey,
              ...(nextHeaders === undefined ? {} : { headers: nextHeaders }),
              models: payload.provider.models,
            };
          });
          return {
            ...prev,
            targets: {
              ...prev.targets,
              providers: {
                ...prev.targets.providers!,
                version: nextVersion,
                sections: {
                  config: {
                    revision: `r${nextVersion}`,
                    providers: nextProviders,
                  },
                },
              },
            },
          };
        });
      } else {
        const payload = args as { id: string };
        host.state.update((prev) => {
          const prevProviders = (
            prev.targets.providers?.sections.config as {
              revision: string;
              providers: ProviderSummary[];
            }
          ).providers;
          const nextVersion = (prev.targets.providers?.version ?? 1) + 1;
          return {
            ...prev,
            targets: {
              ...prev.targets,
              providers: {
                ...prev.targets.providers!,
                version: nextVersion,
                sections: {
                  config: {
                    revision: `r${nextVersion}`,
                    providers: prevProviders.filter(
                      (entry) => entry.id !== payload.id,
                    ),
                  },
                },
              },
            },
          };
        });
      }
    }
    if (action === "check")
      return {
        checks: { source: { state: "ok", checkedAt: "2026-01-01" } },
      } as T;
    return {} as T;
  };
  function setProvider(revision?: string) {
    host.state.update((prev) => ({
      ...prev,
      targets: {
        ...prev.targets,
        providers: {
          version: 2,
          revisions: {},
          sections: {
            config: {
              revision: "r2",
              providers: revision
                ? [{ ...configured, balanceRevision: revision }]
                : [],
            },
          },
        },
      },
    }));
  }
  const width = windowSize().width;
  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <Text>{calls()}</Text>
        <Each of={mode === "connection" ? providerCalls() : []}>
          {(line) => <Text>{line()}</Text>}
        </Each>
        <View
          role="button"
          accessibilityLabel="Release first"
          onPress={() => releaseFirst?.()}
        >
          <Text>Release first</Text>
        </View>
        <View role="button" onPress={() => releaseCurrent?.()}>
          <Text>Release current</Text>
        </View>
        <View
          role="button"
          onPress={() =>
            host.state.update((prev) => ({
              ...prev,
              status: prev.status === "open" ? "reconnecting" : "open",
            }))
          }
        >
          <Text>Toggle connection</Text>
        </View>
        <View
          role="button"
          accessibilityLabel="Switch Host"
          onPress={() => host.address.set({ origin: "http://second.test" })}
        >
          <Text>Switch Host</Text>
        </View>
        <View
          role="button"
          accessibilityLabel="Rotate"
          onPress={() => setProvider("second")}
        >
          <Text>Rotate</Text>
        </View>
        <View role="button" onPress={() => setProvider()}>
          <Text>Remove row</Text>
        </View>
        <View role="button" onPress={() => setProvider("first")}>
          <Text>Restore row</Text>
        </View>

        <View role="button" onPress={() => mounted.update((value) => !value)}>
          <Text>Toggle settings</Text>
        </View>
        <If when={mounted()}>
          <Settings
            initial="Model services"
            layout={width < 600 ? "phone" : width < 1200 ? "tablet" : "desktop"}
            theme="light"
            chatWidth="standard"
            chatRail
            paletteId="default"
            flavor="mocha"
            onTheme={noop}
            onPalette={noop}
            onFlavor={noop}
            onChatWidth={noop}
            onChatRail={noop}
            onFonts={noop}
            onConnect={noop}
            onTask={noop}
            onClose={noop}
          />
        </If>
      </View>
    </Host.Provider>
  );
}
mount(Fixture);
