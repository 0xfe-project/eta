import type { MarketSettings } from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { Button } from "../../src/components";
import { PluginsSettingsSection } from "../../src/next/pages/settings/section-plugins";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

function Fixture() {
  let settingsState: MarketSettings = {
    sources: [
      {
        name: "Composio",
        url: "composio",
        enabled: true,
        kind: "composio",
      },
      {
        name: "Cursor",
        url: "https://cursor.test/marketplace.json",
        enabled: true,
      },
    ],
    proxy: "",
  };

  let resolveSettings: ((value: MarketSettings) => void) | undefined;
  let rejectSettings: ((err: Error) => void) | undefined;
  let resolveKey: ((value: { hasKey: boolean }) => void) | undefined;
  const settingsCalls = signal(0);

  const host = createHost();
  host.state.update((s) => ({
    ...s,
    status: "open",
    ops: ["plugins.marketClearCache"],
  }));

  host.call = ((
    _section: string,
    method: string,
    args: Record<string, unknown> = {},
  ) => {
    if (method === "marketSettings") {
      settingsCalls.update((n) => n + 1);
      return new Promise<MarketSettings>((resolve, reject) => {
        resolveSettings = resolve;
        rejectSettings = reject;
      });
    }
    if (method === "composioStatus") {
      return new Promise<{ hasKey: boolean }>((resolve) => {
        resolveKey = resolve;
      });
    }
    if (method === "marketAddSource") {
      settingsState = {
        ...settingsState,
        sources: [
          ...settingsState.sources,
          {
            url: String(args.url ?? ""),
            name: String(args.name ?? ""),
            enabled: true,
          },
        ],
      };
      return Promise.resolve(settingsState);
    }
    return Promise.resolve(settingsState);
  }) as typeof host.call;

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette("light")}>
        <View style={{ flex: 1, padding: 16, gap: 12 }}>
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            <Button
              label="resolve settings composio"
              onPress={() => {
                resolveSettings?.(settingsState);
                resolveSettings = undefined;
                rejectSettings = undefined;
              }}
            />
            <Button
              label="resolve settings empty"
              onPress={() => {
                settingsState = { sources: [], proxy: "" };
                resolveSettings?.(settingsState);
                resolveSettings = undefined;
                rejectSettings = undefined;
              }}
            />
            <Button
              label="reject settings"
              onPress={() => {
                rejectSettings?.(new Error("Host unreachable"));
                resolveSettings = undefined;
                rejectSettings = undefined;
              }}
            />
            <Button
              label="resolve key false"
              onPress={() => {
                resolveKey?.({ hasKey: false });
                resolveKey = undefined;
              }}
            />
            <Button
              label="resolve key true"
              onPress={() => {
                resolveKey?.({ hasKey: true });
                resolveKey = undefined;
              }}
            />
            <Text>{`settings-calls:${settingsCalls()}`}</Text>
          </View>
          <PluginsSettingsSection />
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
