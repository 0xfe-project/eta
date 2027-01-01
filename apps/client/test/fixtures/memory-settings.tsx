import type {
  MemoryConsolidateResultView,
  MemoryEntryView,
  MemoryGovernanceSettings,
  MemoryInspectResult,
} from "@eta/client-contracts";
import { mount, signal, Storage, View, windowSize } from "nsh";
import { MemorySettings } from "../../src/pages/settings/memory";
import { createHost, Host } from "../../src/services/host";

const memSettings = signal<Required<MemoryGovernanceSettings>>({
  autoConsolidate: true,
  trashDays: 30,
  agentHotCap: 3000,
});

const coreNotes = signal<MemoryEntryView[]>([
  {
    id: "eta~1234#1",
    num: 1,
    tier: "core",
    section: "decision",
    text: "Always run checks before release",
    date: "2026-12-09",
    author: "Atlas",
  },
]);

const archivedNotes = signal<MemoryEntryView[]>([
  {
    id: "eta~1234#9",
    num: 9,
    tier: "archive",
    section: "lesson",
    text: "Obsolete fork pin",
    archivedAt: "2026-12-08",
    archiveReason: "superseded",
  },
]);

const hotChars = signal(12_400);

function Fixture() {
  const host = createHost();
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: [
      "memory.setSettings",
      "memory.inspect",
      "memory.consolidate",
      "memory.archive",
      "memory.restore",
    ],
  }));

  const stub = Object.assign(host, {
    can: (op: string) =>
      [
        "memory.setSettings",
        "memory.inspect",
        "memory.consolidate",
        "memory.archive",
        "memory.restore",
      ].includes(op),
    section: <T,>(target: string, key: string): T | undefined => {
      if (target === "memory" && key === "settings") {
        return memSettings() as T;
      }
      return undefined;
    },
    projects: () => [
      {
        id: "proj-1",
        machineId: "m1",
        name: "eta",
        path: "/work/eta",
        kind: "project" as const,
        ownerAgentId: null,
        archived: false,
      },
    ],
    people: () => [
      {
        id: "agent-1",
        name: "Atlas",
        instructions: "",
        persona: "",
        model: "",
        thinkingLevel: "medium" as const,
        machineId: null,
        runtime: null,
        systemRole: null,
        avatar: null,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    call: async (
      _target: string,
      action: string,
      args: Record<string, unknown>,
    ) => {
      if (action === "setSettings") {
        const next: Required<MemoryGovernanceSettings> = {
          agentHotCap:
            typeof args.agentHotCap === "number"
              ? args.agentHotCap
              : memSettings().agentHotCap,
          autoConsolidate:
            typeof args.autoConsolidate === "boolean"
              ? args.autoConsolidate
              : memSettings().autoConsolidate,
          trashDays:
            typeof args.trashDays === "number"
              ? args.trashDays
              : memSettings().trashDays,
        };
        memSettings.set(next);
        return { settings: next };
      }
      if (action === "inspect") {
        // Storage `inspect` "refused": the host cannot read the notes.
        if ((await Storage.getItem("inspect")) === "refused")
          throw new Error("the notes are locked");
        const result: MemoryInspectResult = {
          overview: {
            scope: "project",
            id: "proj-1",
            name: "eta",
            mainPath: "/work/eta/.eta/MEMORY.md",
            isV2: true,
            hotChars: hotChars(),
            hotCap: 8_000,
            softCap: 10_000,
            needsConsolidation: hotChars() > 10_000,
            pinned: ["- Never force-push main"],
            core: coreNotes(),
            topics: [
              {
                slug: "im-channels",
                title: "IM Channels",
                updated: "2026-12-09",
                triggers: ["telegram", "weixin"],
                summary: "Telegram and WeChat channel rules",
                count: 5,
              },
            ],
            journalMonths: ["2026-12"],
            archivedCount: archivedNotes().length,
          },
          ...(args.topic === "im-channels"
            ? {
                topicEntries: [
                  {
                    id: "eta~1234#5",
                    num: 5,
                    tier: "topic" as const,
                    topic: "im-channels",
                    section: "decision" as const,
                    text: "Hide raw sender ids in channel headers",
                    date: "2026-12-09",
                    author: "Forge",
                  },
                ],
              }
            : {}),
          ...(args.includeArchived === true
            ? { archived: archivedNotes() }
            : {}),
        };
        return result;
      }
      if (action === "consolidate") {
        hotChars.set(4_200);
        const res: MemoryConsolidateResultView = {
          ran: true,
          beforeChars: 12_400,
          afterChars: 4_200,
          keptInCore: 1,
          movedToTopics: 8,
          movedToJournal: 3,
          archived: 0,
          prunedArchive: 0,
          indexLines: 2,
        };
        return res;
      }
      if (action === "archive") {
        const target = coreNotes().find((n) => n.id === args.id);
        if (target) {
          coreNotes.set(coreNotes().filter((n) => n.id !== args.id));
          archivedNotes.set([
            ...archivedNotes(),
            { ...target, tier: "archive", archiveReason: "archived in UI" },
          ]);
        }
        return { entry: target };
      }
      if (action === "restore") {
        const target = archivedNotes().find((n) => n.id === args.id);
        if (target) {
          archivedNotes.set(archivedNotes().filter((n) => n.id !== args.id));
          coreNotes.set([...coreNotes(), { ...target, tier: "core" }]);
        }
        return { entry: target };
      }
      return undefined;
    },
    action: async <T,>(run: () => Promise<T>) => await run(),
  });

  return (
    <Host.Provider value={stub}>
      <View style={{ flex: 1 }}>
        <MemorySettings phone={windowSize().width < 600} />
      </View>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
