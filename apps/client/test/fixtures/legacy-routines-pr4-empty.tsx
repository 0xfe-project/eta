import type {
  ConversationSummary,
  RoutineArgs,
  RoutineSummary,
} from "@eta/client-contracts";
import { mount, signal, Text, windowSize } from "nsh";
import { palette, Palette } from "../../src/components/theme";
import { Routines } from "../../src/pages/routines/routines";
import { createHost, Host } from "../../src/services/host";

const now = Date.now();

function EmptyFixture() {
  const host = createHost();
  const createdLog = signal("");
  let routinesList: RoutineSummary[] = [];

  const sync = () => {
    host.state.update((s) => ({
      ...s,
      status: "open",
      ops: [
        "routines.create",
        "routines.update",
        "routines.delete",
        "routines.run",
        "routines.cancelRun",
        "routines.seen",
        "routines.triggers",
        "routines.verifyScript",
      ],
      targets: {
        ...s.targets,
        conversations: {
          sections: {
            list: [
              {
                id: "g-eta",
                projectId: "p1",
                kind: "group",
                name: "eta",
                archived: false,
                stewardId: "captain",
                participants: [],
                lastSeq: 1,
                readSeq: 1,
                unread: 0,
                preview: "",
                lastMessageAt: now,
                createdAt: now,
                updatedAt: now,
              } satisfies ConversationSummary,
            ],
          },
          revisions: {},
          version: 0,
        },
        routines: {
          sections: {
            list: routinesList,
            status: { captainOn: true, reason: null },
          },
          revisions: {},
          version: 0,
        },
      },
    }));
  };
  sync();

  host.call = async <T,>(
    _target: string,
    action: string,
    args?: unknown,
  ): Promise<T> => {
    if (action === "create") {
      const fields = args as RoutineArgs["create"];
      createdLog.set(`created:${fields.name}:${fields.execution?.mode ?? ""}`);
      const created: RoutineSummary = {
        id: `r-empty-${routinesList.length + 1}`,
        name: fields.name,
        conversationId: fields.conversationId ?? null,
        schedule: fields.schedule,
        trigger: null,
        execution: fields.execution ?? null,
        timezone: fields.timezone,
        enabled: true,
        nextRunAt: now + 3_600_000,
        revising: false,
        unseenReports: 0,
        unseenFailures: 0,
        createdAt: now,
        updatedAt: now,
        runs: [],
      };
      routinesList = [created];
      sync();
      return { routine: created } as T;
    }
    return undefined as T;
  };

  const c = () => palette("light");
  const layout = () => {
    const w = windowSize().width;
    return w < 768 ? "phone" : w < 1100 ? "tablet" : "desktop";
  };

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <Routines layout={layout()} onCaptain={() => {}} />
        <Text testID="legacy-routines-empty-log">{createdLog()}</Text>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <EmptyFixture />);
