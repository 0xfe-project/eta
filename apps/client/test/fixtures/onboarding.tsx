import type { AgentView, ProviderSummary } from "@eta/client-contracts";
import type { Layout } from "../../src/components";
import { colorScheme, mount, Storage, windowSize } from "nsh";
import { createAppearancePreferences } from "../../src/app/appearance-preferences";
import { createSavedHosts, SavedHosts } from "../../src/app/saved-hosts";
import { Workspace } from "../../src/app/workspace";
import { palette, Palette, Screen } from "../../src/components";
import { createLanguagePreference } from "../../src/i18n";
import { createHost, Host } from "../../src/services/host";

/**
 * A host the desktop app reaches, as it stands: `fresh` has nothing set up, `model` a source with
 * a model and no agents, `configured` a source and an agent.
 */
type HostSetup = "fresh" | "model" | "configured";

const source: ProviderSummary = {
  id: "deepseek",
  kind: "deepseek",
  name: "DeepSeek",
  baseUrl: "https://api.deepseek.com",
  hasApiKey: true,
  models: [{ id: "deepseek-chat", name: "DeepSeek Chat" }],
};

function Fixture(props: { setup: HostSetup; withAppearance: boolean }) {
  const host = createHost();
  const savedHosts = createSavedHosts({ syncLegacy: false });
  const appearance = createAppearancePreferences();
  createLanguagePreference();
  const layout = (): Layout =>
    windowSize().width < 600
      ? "phone"
      : windowSize().width < 1200
        ? "tablet"
        : "desktop";
  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 1,
  });
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      agents: list(
        props.setup === "configured"
          ? [{ id: "ada", name: "Ada", persona: "engineer" } as AgentView]
          : [],
      ),
      projects: list([]),
      conversations: list([]),
      personas: {
        sections: {
          cards: [
            {
              id: "engineer",
              name: "Engineer",
              description: "Writes and reviews code in your projects.",
            },
            {
              id: "researcher",
              name: "Researcher",
              description: "Reads sources and reports what they say.",
            },
          ],
        },
        revisions: {},
        version: 1,
      },
      providers: {
        sections: {
          config: {
            revision: "1",
            providers: props.setup === "fresh" ? [] : [source],
            privateNetwork: { allow: [], loopback: false, invalid: [] },
          },
        },
        revisions: {},
        version: 1,
      },
    },
  }));
  host.address.set({ origin: "http://127.0.0.1:49152" });
  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <SavedHosts.Provider value={savedHosts}>
        <Palette.Provider
          value={() => palette(colorScheme(), "default", "mocha")}
        >
          <Screen.Provider value={layout}>
            <Workspace
              layout={layout()}
              theme={props.withAppearance ? appearance.theme() : "system"}
              onTheme={props.withAppearance ? appearance.changeTheme : noop}
              paletteId="default"
              onPalette={noop}
              flavor="mocha"
              onFlavor={noop}
              chatWidth="wide"
              onChatWidth={noop}
              chatRail={false}
              onChatRail={noop}
              onFonts={noop}
              uiVersion={
                props.withAppearance ? appearance.uiVersion() : undefined
              }
              onUiVersion={
                props.withAppearance ? appearance.changeUiVersion : undefined
              }
              onConnect={noop}
            />
          </Screen.Provider>
        </Palette.Provider>
      </SavedHosts.Provider>
    </Host.Provider>
  );
}

void Promise.all([
  Storage.getItem("host"),
  Storage.getItem("withAppearance"),
]).then(([setup, withAppearance]) =>
  mount(() => (
    <Fixture
      setup={(setup ?? "fresh") as HostSetup}
      withAppearance={withAppearance === "1"}
    />
  )),
);
