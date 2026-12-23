import { signal, untracked } from "nsh";
import { conversationsApi } from "../api/domains/conversations";
import { sessionsApi } from "../api/domains/sessions";
import { useSubmit } from "../api/use-submit";
import { uiText } from "../i18n";
import { showToast } from "./toast-store";

/** Releases a member's external runtime process, one at a time per session. */
export function useReleaseSession() {
  const submit = useSubmit(conversationsApi.mutations.releaseSession, {
    errorPolicy: "banner",
    lock: "each",
    key: (vars) => vars.sessionId,
  });
  return {
    pending: submit.pending,
    release(vars: Parameters<typeof submit.run>[0], name: string) {
      void submit.run(vars, {
        onSuccess: ({ released }) =>
          showToast({
            title: uiText(
              released ? "agentProcessReleased" : "agentProcessNotRunning",
              { name },
            ),
            tone: released ? "green" : "blue",
          }),
      });
    },
  };
}

/** Stops a session's background tasks. A stop the runtime took stays asked until the task goes. */
export function useStopBackgroundTask(session: () => string | undefined) {
  const submit = useSubmit(sessionsApi.mutations.stopTask, {
    errorPolicy: "banner",
    lock: "each",
    key: (vars) => vars.taskId,
  });
  const asked = signal<Record<string, boolean>>({});
  const mark = (taskId: string, value: boolean) =>
    asked.update((all) => ({ ...all, [taskId]: value }));
  return {
    asked: (taskId: string) => asked()[taskId] === true,
    stop(taskId: string) {
      const id = session();
      if (!id || untracked(asked)[taskId]) return;
      mark(taskId, true);
      void submit.run(
        { session: id, taskId },
        {
          onSuccess: (result) => {
            if (result?.stopped !== true) mark(taskId, false);
          },
          onError: () => mark(taskId, false),
        },
      );
    },
  };
}
