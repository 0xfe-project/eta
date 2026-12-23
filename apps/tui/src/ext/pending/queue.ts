import type { ItemKind, KindId, Targets } from "./kinds/types";
import { proposalKind } from "./kinds/proposal";
import { questionKind } from "./kinds/question";
import { routineDraftKind } from "./kinds/routine-draft";
import { routineFailureKind } from "./kinds/routine-failure";
import { taskKind } from "./kinds/task";
import { taskDraftKind } from "./kinds/task-draft";

export interface ItemRef {
  kind: KindId;
  id: string;
}

export interface QueueEntry extends ItemRef {
  key: string;
  since: number;
}

const KINDS: Record<KindId, ItemKind> = {
  question: questionKind,
  task: taskKind,
  "task-draft": taskDraftKind,
  proposal: proposalKind,
  "routine-draft": routineDraftKind,
  "routine-failure": routineFailureKind,
};

export const kindOf = (id: KindId): ItemKind => KINDS[id];

export const keyOf = (ref: ItemRef) => `${ref.kind}:${ref.id}`;

export const QUEUE_TARGETS: readonly string[] = [
  ...new Set(Object.values(KINDS).flatMap((kind) => kind.targets)),
];

export function pendingQueue(state: Targets): QueueEntry[] {
  return Object.values(KINDS)
    .flatMap((kind) =>
      kind.waiting(state).map(({ id, since }) => ({
        kind: kind.id,
        id,
        since,
        key: keyOf({ kind: kind.id, id }),
      })),
    )
    .sort((a, b) => a.since - b.since || a.key.localeCompare(b.key));
}

export const pendingCount = (state: Targets) => pendingQueue(state).length;
