import { uiText } from "../../i18n";
import { useHost } from "../../services/host";

/**
 * A local Host upgrade in `waiting` is held back by running work; starting a task would only keep
 * it waiting, so the task-creation entries hold their start back (#642).
 */
export function useTaskUpdateLock() {
  const host = useHost();
  const blocked = () => {
    const status = host.upgrade();
    return (
      !!host.address()?.local &&
      status?.state === "running" &&
      status.phase === "waiting"
    );
  };
  const reason = () => uiText("newTasksPausedForUpdate");
  return { blocked, reason };
}
