import type {
  RoutineScriptExecution,
  RoutineTrigger,
  ScriptVerificationReport,
} from "@eta/client-contracts";
import { signal } from "nsh";
import { routinesApi } from "../../api/domains/routines";
import { useSubmit } from "../../api/use-submit";
import { uiText } from "../../i18n";
import { problemText } from "../../services/problem-text";

const NOOP_PROBE_SCRIPT = `import { routine } from "eta:routine";
export async function run() {
  return routine.noNews();
}`;

/** The routine form's two dry runs on the Host: of its script and of its event trigger. */
export function useScriptChecks(
  form: () => {
    routineId: string | undefined;
    name: string;
    isScript: boolean;
    script: string;
    execution: () => RoutineScriptExecution;
    /** Only an event trigger filled in validly. */
    trigger: RoutineTrigger | null | undefined;
  },
) {
  const scriptRun = useSubmit(routinesApi.mutations.verifyScript, {
    errorPolicy: "inline",
  });
  const triggerRun = useSubmit(routinesApi.mutations.verifyScript, {
    errorPolicy: "inline",
  });
  const verifyReport = signal<ScriptVerificationReport | null>(null);
  const verifyError = signal("");
  const triggerTestNotice = signal("");
  const triggerTestError = signal("");

  const request = (routineId: string | undefined, name: string) => ({
    ...(routineId ? { routineId } : {}),
    name: name.trim() || undefined,
  });

  function verifyCurrentScript() {
    const { routineId, name, script, trigger, execution } = form();
    if (scriptRun.pending() || !script.trim()) return;
    verifyError.set("");
    void scriptRun.run(
      {
        ...request(routineId, name),
        ...(trigger !== undefined ? { trigger } : {}),
        execution: execution(),
      },
      {
        onSuccess: (report) => {
          verifyReport.set(report);
          if (!report.ok && report.errors.length > 0) {
            verifyError.set(report.errors.join("\n"));
          }
        },
        onError: (error) => verifyError.set(problemText(error)),
      },
    );
  }

  function testCurrentTrigger() {
    if (triggerRun.pending()) return;
    triggerTestNotice.set("");
    triggerTestError.set("");
    const { routineId, name, isScript, script, trigger, execution } = form();
    if (!trigger) {
      triggerTestError.set(uiText("autoTestTriggerInvalid"));
      return;
    }
    const hasRealScript = isScript && script.trim().length > 0;
    void triggerRun.run(
      {
        ...request(routineId, name),
        trigger,
        execution: hasRealScript
          ? execution()
          : { mode: "script", script: NOOP_PROBE_SCRIPT },
      },
      {
        onSuccess: (report) => {
          if (hasRealScript) {
            verifyReport.set(report);
            verifyError.set(report.ok ? "" : report.errors.join("\n"));
          }
          if (!report.ok) {
            triggerTestError.set(
              report.errors.join("\n") || uiText("autoTestTriggerInvalid"),
            );
          } else {
            triggerTestNotice.set(uiText("autoTestTriggerPassed"));
          }
        },
        onError: (error) => triggerTestError.set(problemText(error)),
      },
    );
  }

  return {
    verifyReport,
    verifyError,
    verifying: () => scriptRun.pending(),
    triggerTestNotice,
    triggerTestError,
    testingTrigger: () => triggerRun.pending(),
    verifyCurrentScript,
    testCurrentTrigger,
  };
}
