import type { RoutineSummary } from "@eta/client-contracts";
import { cleanup } from "nsh";
import { routinesApi } from "../../api/domains/routines";
import { useSubmit } from "../../api/use-submit";
import { uiText } from "../../i18n";
import { showToast } from "../toast-store";
import { routineIsRunning } from "./automations";

/** The switch and "Run now" of a group's automations popover. */
export function useRoutinePillActions() {
  const setEnabled = useSubmit(routinesApi.mutations.setEnabled, {
    errorPolicy: "inline",
    lock: "open",
  });
  const run = useSubmit(routinesApi.mutations.run, {
    errorPolicy: "inline",
    lock: "each",
    key: (vars) => vars.routineId,
  });
  let unmounted = false;
  cleanup(() => {
    unmounted = true;
  });

  const toastFailure = (title: string) => (problem: unknown) => {
    if (unmounted) return;
    showToast({
      title,
      body: problem instanceof Error ? problem.message : String(problem),
      tone: "red",
    });
  };
  const isRunning = (item: RoutineSummary) =>
    run.pending(item.id) || routineIsRunning(item);

  return {
    isRunning,
    toggle(item: RoutineSummary) {
      void setEnabled.run(
        { routineId: item.id, enabled: !item.enabled },
        { onError: toastFailure(uiText("saveFailed")) },
      );
    },
    runNow(item: RoutineSummary, captainOn: boolean) {
      if (!captainOn || isRunning(item)) return;
      void run.run(
        { routineId: item.id },
        { onError: toastFailure(uiText("runFailed")) },
      );
    },
  };
}
