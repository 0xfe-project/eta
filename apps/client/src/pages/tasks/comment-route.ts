import type { TaskDetailState } from "./task-detail-state";
import { useCommentRoute as useSharedCommentRoute } from "../../shared/comment-route";

export function useCommentRoute(
  state: TaskDetailState,
  mentions: () => readonly string[],
  note: () => boolean,
) {
  return useSharedCommentRoute(
    {
      id: () => state.id,
      task: state.task,
      executorName: () => state.executor()?.name,
    },
    mentions,
    note,
  );
}
