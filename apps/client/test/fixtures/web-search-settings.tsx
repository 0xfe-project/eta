import type {
  ProvidersView,
  WebSearchMode,
  WebSearchProviderId,
} from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { NetworkSection } from "../../src/next/pages/settings/sections-general";
import { NetworkSettings } from "../../src/pages/settings/network";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

function Fixture() {
  const host = createHost();
  const ui = signal<"next" | "legacy">("next");
  const lastCall = signal("");
  const storedKeys = new Map<WebSearchProviderId, string>();

  const currentConfig: ProvidersView = {
    revision: "rev-1",
    providers: [],
    network: { mode: "system" },
    webSearch: { mode: "off", hasApiKey: false },
  };

  host.state.update((s) => ({
    ...s,
    status: "open",
    ops: ["providers.setPrivateNetwork", "providers.setWebSearch"],
    targets: {
      providers: {
        sections: { config: currentConfig },
        revisions: {},
        version: 0,
      },
    },
  }));

  const originalCall = host.call.bind(host);
  host.call = (async (target, action, args, options) => {
    if (target === "providers" && action === "setWebSearch") {
      const payload = args as {
        revision: string;
        mode: WebSearchMode;
        provider?: WebSearchProviderId;
        apiKey?: string | null;
      };
      lastCall.set(
        JSON.stringify({
          mode: payload.mode,
          provider: payload.provider ?? null,
          hasApiKeyArg: payload.apiKey !== undefined,
          cleared: payload.apiKey === null,
        }),
      );
      const nextProvider =
        payload.provider ?? currentConfig.webSearch?.provider;
      if (payload.apiKey !== undefined && nextProvider !== undefined) {
        if (payload.apiKey === null || payload.apiKey.trim() === "") {
          storedKeys.delete(nextProvider);
        } else {
          storedKeys.set(nextProvider, payload.apiKey.trim());
        }
      }
      const configuredProviders = [...storedKeys.keys()];
      const nextWebSearch = {
        mode: payload.mode,
        ...(nextProvider === undefined ? {} : { provider: nextProvider }),
        hasApiKey: nextProvider !== undefined && storedKeys.has(nextProvider),
        ...(configuredProviders.length > 0 ? { configuredProviders } : {}),
      };
      currentConfig.webSearch = nextWebSearch;
      currentConfig.revision = `rev-${Date.now()}`;
      host.state.update((s) => ({
        ...s,
        targets: {
          ...s.targets,
          providers: {
            sections: { config: { ...currentConfig } },
            revisions: {},
            version: (s.targets.providers?.version ?? 0) + 1,
          },
        },
      }));
      return { revision: currentConfig.revision, webSearch: nextWebSearch };
    }
    return originalCall(target, action, args, options);
  }) as typeof host.call;

  const c = () => palette("light", "default", "mocha");
  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", gap: 8, padding: 8 }}>
            <View
              testID="switch-next"
              role="button"
              accessibilityLabel="Switch to Next"
              onPress={() => ui.set("next")}
            >
              <Text>Next</Text>
            </View>
            <View
              testID="switch-legacy"
              role="button"
              accessibilityLabel="Switch to Legacy"
              onPress={() => ui.set("legacy")}
            >
              <Text>Legacy</Text>
            </View>
            <Text testID="last-call">{lastCall()}</Text>
          </View>
          <If when={ui() === "next"} else={<NetworkSettings phone={false} />}>
            <NetworkSection />
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(Fixture);
