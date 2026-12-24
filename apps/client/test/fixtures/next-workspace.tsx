import type {
  AgentView,
  CaptainIdentitySection,
  ConversationSummary,
  InteractionView,
} from "@eta/client-contracts";
import type { Theme, UiVersion } from "../../src/shared/appearance-types";
import type { PaletteId } from "../../src/shared/palettes";
import { mount, signal, Storage } from "nsh";
import { createSavedHosts, SavedHosts } from "../../src/app/saved-hosts";
import { NextWorkspace } from "../../src/next/workspace";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const at = new Date(2026, 0, 2, 9, 0).getTime();

const conv = (
  id: string,
  name: string,
  preview: string,
  unread: number,
  participants: string[],
): ConversationSummary => ({
  id,
  projectId: "proj-1",
  kind: "group",
  name,
  archived: false,
  stewardId: participants[0] ?? "neon",
  participants: participants.map((agentId) => ({
    agentId,
    sessionId: null,
    lastSeq: 1,
    status: "idle",
  })),
  lastSeq: 5,
  readSeq: 5 - unread,
  unread,
  preview,
  lastMessageAt: at,
  createdAt: at,
  updatedAt: at,
});

function Fixture(props: { mode?: string; paletteId: PaletteId }) {
  const host = createHost();
  const savedHosts = createSavedHosts({ syncLegacy: false });
  const theme = signal<Theme>("light");
  const uiVersion = signal<UiVersion>("colorful");
  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const captainIdentity: { sections: { identity: CaptainIdentitySection } } = {
    sections: {
      identity: {
        agentId: "captain",
        name: "Captain",
        home: "/home/captain",
        model: "fake:model",
        conversationId: "captain-chat",
        createdAt: at,
        conversation: {
          ...conv("captain-chat", "Captain", "", 0, ["captain"]),
          kind: "captain",
        },
      },
    },
  };

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([
        conv("eta", "eta", "Phase 0 primitives ready", 2, [
          "neon",
          "gold",
          "hydrogen",
        ]),
        conv("design", "Swiss Redesign", "Tokens synced", 0, ["neon"]),
      ]),
      agents: list([
        { id: "captain", name: "Captain", systemRole: "captain" } as AgentView,
        { id: "neon", name: "Neon" } as AgentView,
        { id: "gold", name: "Gold" } as AgentView,
        { id: "hydrogen", name: "Hydrogen" } as AgentView,
      ]),
      inbox: list(
        props.mode === "settled"
          ? Array.from(
              { length: 9 },
              (_, i) =>
                ({
                  id: `settled-${i}`,
                  status: "answered",
                }) as InteractionView,
            )
          : [
              { id: "i1", status: "pending" } as InteractionView,
              { id: "i2", status: "pending" } as InteractionView,
            ],
      ),
      tasks: list([]),
      captain: { ...captainIdentity, revisions: {}, version: 0 },
    },
  }));
  host.address.set({ origin: "http://example.invalid" });
  host.call = async <T,>() => undefined as T;

  const c = () =>
    palette(theme() === "dark" ? "dark" : "light", props.paletteId);

  return (
    <Host.Provider value={host}>
      <SavedHosts.Provider value={savedHosts}>
        <Palette.Provider value={c}>
          <NextWorkspace
            layout="desktop"
            theme={theme()}
            onTheme={theme.set}
            paletteId={props.paletteId}
            onPalette={() => {}}
            flavor="mocha"
            onFlavor={() => {}}
            chatWidth="standard"
            onChatWidth={() => {}}
            chatRail={false}
            onChatRail={() => {}}
            onFonts={() => {}}
            uiVersion={uiVersion()}
            onUiVersion={uiVersion.set}
            onConnect={() => {}}
          />
        </Palette.Provider>
      </SavedHosts.Provider>
    </Host.Provider>
  );
}

void Promise.all([
  Storage.getItem("nextWorkspaceMode"),
  Storage.getItem("fixturePalette"),
]).then(([mode, id]) =>
  mount(() => (
    <Fixture
      mode={mode ?? undefined}
      paletteId={(id ?? "default") as PaletteId}
    />
  )),
);
