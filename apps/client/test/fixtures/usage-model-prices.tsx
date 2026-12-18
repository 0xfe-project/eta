import type {
  UsageQueryArgs,
  UsageQueryResult,
  UsageSubscriptionsResult,
} from "@eta/client-contracts";
import { mount, UrlScheme } from "nsh";
import {
  Fonts,
  palette as legacyPalette,
  Palette,
  Screen,
} from "../../src/components";
import { createLanguagePreference, LanguageSettings } from "../../src/i18n";
import { UsagePage as NextUsagePage } from "../../src/next/pages/usage";
import { UsagePage as LegacyUsagePage } from "../../src/pages/usage/usage-page";
import { createHost, Host } from "../../src/services/host";
import {
  palette as nextPalette,
  Palette as NextPalette,
} from "../../src/shared/theme";

const parsed = new URL(UrlScheme.url() ?? "https://eta.example/usage");
const uiMode = parsed.searchParams.get("ui") ?? "next";
const allUnknown = parsed.searchParams.get("allUnknown") === "1";

const MODELS_DEV_FIXTURE = {
  anthropic: {
    id: "anthropic",
    models: {
      "claude-sonnet-4-6": {
        id: "claude-sonnet-4-6",
        cost: { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
      },
    },
  },
};

globalThis.fetch = (async (input: string | URL | Request) => {
  if (String(input).startsWith("https://models.dev/api.json")) {
    return new Response(JSON.stringify(MODELS_DEV_FIXTURE), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
  return new Response("Not found", { status: 404 });
}) as typeof fetch;

const knownModel = {
  provider: "claude",
  model: "claude-sonnet-4-6",
  requests: 10,
  failed: 0,
  input: 1_000_000, // $3.00
  output: 200_000, // $3.00
  cacheRead: 1_000_000, // $0.30
  cacheWrite: 0,
  reasoning: 0,
  total: 2_200_000,
  cost: 0,
};

const unknownModel = {
  provider: "custom",
  model: "my-custom-local-model",
  requests: 5,
  failed: 0,
  input: 400_000,
  output: 100_000,
  cacheRead: 0,
  cacheWrite: 0,
  reasoning: 0,
  total: 500_000,
  cost: 0,
};

function makeReport(args: UsageQueryArgs): UsageQueryResult {
  const models = allUnknown ? [unknownModel] : [knownModel, unknownModel];
  const asOf = Date.now();
  const totalRequests = models.reduce((s, m) => s + m.requests, 0);
  const totalInput = models.reduce((s, m) => s + m.input, 0);
  const totalOutput = models.reduce((s, m) => s + m.output, 0);
  const totalCacheRead = models.reduce((s, m) => s + m.cacheRead, 0);
  const totalTokens = models.reduce((s, m) => s + m.total, 0);
  const todayIso = new Date(asOf).toISOString().slice(0, 10);
  return {
    window: args.window,
    provider: args.provider ?? null,
    asOf,
    totals: {
      requests: totalRequests,
      failed: 0,
      input: totalInput,
      output: totalOutput,
      cacheRead: totalCacheRead,
      cacheWrite: 0,
      reasoning: 0,
      total: totalTokens,
      cost: 0,
    },
    priorTotals: null,
    days: [
      {
        day: todayIso,
        requests: totalRequests,
        failed: 0,
        input: totalInput,
        output: totalOutput,
        cacheRead: totalCacheRead,
        cacheWrite: 0,
        reasoning: 0,
        total: totalTokens,
        cost: 0,
        costByProvider: {},
      },
    ],
    models,
    providers: models.map((m) => ({
      provider: m.provider,
      requests: m.requests,
      failed: m.failed,
      input: m.input,
      output: m.output,
      cacheRead: m.cacheRead,
      cacheWrite: m.cacheWrite,
      reasoning: m.reasoning,
      total: m.total,
      cost: 0,
    })),
    agents: [],
    routines: [],
  };
}

const subscriptionsResult: UsageSubscriptionsResult = {
  observedAt: new Date().toISOString(),
  subscriptions: [],
};

const host = createHost();
host.state.update((s) => ({
  ...s,
  status: "open",
  ops: ["usage.query", "usage.subscriptions"],
  targets: {
    ...s.targets,
    usage: {
      sections: {},
      revisions: {},
      version: 1,
    },
  },
}));
host.address.set({ origin: "http://example.invalid" });
host.call = async <T,>(target: string, method: string, args: unknown) => {
  if (target === "usage" && method === "query") {
    return makeReport(args as UsageQueryArgs) as T;
  }
  if (target === "usage" && method === "subscriptions") {
    return subscriptionsResult as T;
  }
  return undefined as T;
};

const langPref = createLanguagePreference();

function App() {
  return (
    <Host.Provider value={host}>
      <LanguageSettings.Provider value={langPref}>
        <If
          when={uiMode === "next"}
          else={
            <Fonts.Provider value={() => ({ interface: "", mono: "" })}>
              <Palette.Provider value={() => legacyPalette("light")}>
                <Screen.Provider value={() => "desktop"}>
                  <LegacyUsagePage
                    layout="desktop"
                    onOpenModelServices={() => {}}
                  />
                </Screen.Provider>
              </Palette.Provider>
            </Fonts.Provider>
          }
        >
          <NextPalette.Provider value={() => nextPalette("light")}>
            <NextUsagePage onOpenModelServices={() => {}} />
          </NextPalette.Provider>
        </If>
      </LanguageSettings.Provider>
    </Host.Provider>
  );
}

mount(() => <App />);
