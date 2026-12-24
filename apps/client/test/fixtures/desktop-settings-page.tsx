import type { ConversationSummary } from "@eta/client-contracts";
import type { Layout } from "../../src/components";
import type { PaletteId } from "../../src/components/palettes";
import { mount, Storage, View, windowSize } from "nsh";
import { Workspace } from "../../src/app/workspace";
import { createHost, Host } from "../../src/services/host";
import { Palette, palette } from "../../src/shared/theme";

const group: ConversationSummary = {
  id: "group-1",
  projectId: "project-1",
  kind: "group",
  name: "Design review",
  archived: false,
  stewardId: null,
  participants: [],
  lastSeq: 0,
  readSeq: 0,
  unread: 0,
  preview: "",
  lastMessageAt: null,
  createdAt: 0,
  updatedAt: 0,
};

function Fixture(props: { paletteId: PaletteId }) {
  const host = createHost();
  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      agents: list([]),
      projects: list([]),
      conversations: list([group]),
      "conversations.group-1": {
        sections: { timeline: { messages: [], hasMore: false, held: [] } },
        revisions: {},
        version: 0,
      },
    },
  }));
  host.address.set({ origin: "http://example.invalid" });
  const layout = (): Layout =>
    windowSize().width < 600
      ? "phone"
      : windowSize().width < 1200
        ? "tablet"
        : "desktop";
  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette("light", props.paletteId)}>
        <View style={{ flex: 1 }}>
          <Workspace
            layout={layout()}
            theme="light"
            onTheme={noop}
            paletteId={props.paletteId}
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
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

void Storage.getItem("fixturePalette").then((id) =>
  mount(() => <Fixture paletteId={(id ?? "default") as PaletteId} />),
);
