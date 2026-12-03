import type { Layout } from "../../src/components";
import { colorScheme, mount, Storage, windowSize } from "nsh";
import { createSavedHosts, SavedHosts } from "../../src/app/saved-hosts";
import { Workspace } from "../../src/app/workspace";
import { palette, Palette, Screen } from "../../src/components";
import { createLanguagePreference } from "../../src/i18n";
import { createHost, Host } from "../../src/services/host";

/** A host the desktop app reaches, as it stands: `fresh` has nothing set up yet. */
type HostSetup = "fresh";

function Fixture(_props: { setup: HostSetup }) {
  const host = createHost();
  const savedHosts = createSavedHosts({ syncLegacy: false });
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
      agents: list([]),
      projects: list([]),
      conversations: list([]),
      personas: {
        sections: { cards: [] },
        revisions: {},
        version: 1,
      },
      providers: {
        sections: {
          config: {
            revision: "1",
            providers: [],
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
              theme="system"
              onTheme={noop}
              paletteId="default"
              onPalette={noop}
              flavor="mocha"
              onFlavor={noop}
              chatWidth="wide"
              onChatWidth={noop}
              chatRail={false}
              onChatRail={noop}
              onFonts={noop}
              onConnect={noop}
            />
          </Screen.Provider>
        </Palette.Provider>
      </SavedHosts.Provider>
    </Host.Provider>
  );
}

void Storage.getItem("host").then((setup) =>
  mount(() => <Fixture setup={(setup ?? "fresh") as HostSetup} />),
);
