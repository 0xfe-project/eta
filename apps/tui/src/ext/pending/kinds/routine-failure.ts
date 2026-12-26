import type { RoutineSummary, RunView } from "@eta/client-contracts";
import type { ItemKind, Targets } from "./types";
import { byline, sectionOf } from "./shared";

const routines = (state: Targets) =>
  sectionOf<RoutineSummary>(state, "routines");

const failedRun = (routine: RoutineSummary) =>
  routine.runs.find((run) => run.status === "failed");

export const routineFailureKind: ItemKind = {
  id: "routine-failure",
  source: "routines",
  targets: ["routines", "conversations"],
  waiting: (state) =>
    routines(state)
      .filter((routine) => routine.unseenFailures > 0)
      .map((routine) => {
        const run = failedRun(routine);
        return {
          id: routine.id,
          since: run?.finishedAt ?? run?.startedAt ?? routine.updatedAt,
          conversationId: routine.conversationId,
        };
      }),
  line: (id, state, t) => {
    const routine = routines(state).find((one) => one.id === id);
    return routine && { name: t("routineFailedTitle", { name: routine.name }) };
  },
  open: (id, env) => {
    const current = () => routines(env.state()).find((one) => one.id === id);
    let lastSeen = current();
    const routine = () => {
      lastSeen = current() ?? lastSeen;
      return lastSeen;
    };
    const { t } = env;
    return {
      targets: ["routines", "conversations", `routines.${id}`],
      waiting: () => (current()?.unseenFailures ?? 0) > 0,
      back: () => false,
      gone: () =>
        t(current() === undefined ? "deletedElsewhere" : "seenElsewhere"),
      card: () => {
        const known = routine();
        if (known === undefined) return undefined;
        const run = failedRun(known);
        const error = sectionOf<RunView>(
          env.state(),
          `routines.${id}`,
          "runs",
        ).find((one) => one.id === run?.id)?.error;
        const supported = env.can("routines.seen");
        return {
          title: { name: t("routineFailedTitle", { name: known.name }) },
          conversationId: known.conversationId ?? undefined,
          blocks: [
            ...(supported
              ? []
              : [
                  {
                    tone: "error" as const,
                    text: t("upgradeHost", { ops: "routines.seen" }),
                  },
                ]),
            ...(known.conversationId
              ? [byline(env.state(), null, known.conversationId)]
              : []),
            { text: t("failedRuns", { count: known.unseenFailures }) },
            ...(error ? [{ text: error }] : []),
          ],
          rows: supported
            ? [
                {
                  key: "seen",
                  label: t("markSeen"),
                  run: () =>
                    env.send(
                      "routines.seen",
                      { routineId: id },
                      {
                        leaves: true,
                        receipt: () => t("receiptSeen", { name: known.name }),
                      },
                    ),
                },
              ]
            : [],
          verb: "keyChoose",
          step: "",
          loading: false,
        };
      },
    };
  },
};
