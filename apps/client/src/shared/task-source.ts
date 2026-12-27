import type { TaskSourceView } from "@eta/client-contracts";
import { context } from "nsh";
import { useQuery } from "tanstack-query-nsh";
import { tasksApi } from "../api/domains/tasks";
import { useTransport } from "../api/transport";
import { uiText } from "../i18n";

export const TaskSourceNavigation = context<
  ((source: TaskSourceView) => void) | undefined
>(undefined);

export function useTaskSource(taskId: () => string | undefined) {
  const open = TaskSourceNavigation();
  const transport = useTransport();
  const query = useQuery(() =>
    tasksApi.queries.source(
      transport,
      open && transport.host.can("tasks.source") ? taskId() : undefined,
    ),
  );

  return () => {
    const source = query.data()?.source;
    if (!source || !open) return undefined;
    return {
      label: uiText(
        source.kind === "conversation"
          ? "taskSourceConversation"
          : "taskSourceMessage",
      ),
      open: () => open(source),
    };
  };
}
