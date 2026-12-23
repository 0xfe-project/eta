import type {
  CrossGroupMode,
  TaskBoardSettings,
  TaskDraftTimeout,
} from "@eta/client-contracts";
import {
  MAX_AUTO_WAKE_LIMIT,
  TASK_DRAFT_TIMEOUT_MINUTES,
} from "@eta/client-contracts";
import { signal } from "nsh";
import { tasksApi } from "../api/domains/tasks";
import { useSubmit } from "../api/use-submit";
import { useHost } from "../services/host";

/** A number field that keeps what is typed until it is committed; a value outside `range` is not sent. */
function createNumberDraft(
  range: { min: number; max: number },
  kept: () => number,
  send: (value: number) => void,
) {
  const typed = signal<string | undefined>(undefined);
  const invalid = signal(false);
  return {
    typed,
    invalid,
    shown: () => typed() ?? String(kept()),
    commit() {
      const text = (typed() ?? "").trim();
      typed.set(undefined);
      const value = Number(text);
      const refused =
        text !== "" &&
        (!Number.isInteger(value) || value < range.min || value > range.max);
      invalid.set(refused);
      if (text !== "" && !refused && value !== kept()) send(value);
    },
  };
}

/** The task board's settings and the one save all its controls share. */
export function useTaskSettings() {
  const host = useHost();
  const submit = useSubmit(tasksApi.mutations.setSettings, {
    errorPolicy: "banner",
  });
  const settings = () => host.section<TaskBoardSettings>("tasks", "settings");
  const save = (change: Parameters<typeof submit.run>[0]) =>
    void submit.run(change);
  const crossGroupMode = () => settings()?.crossGroupMode ?? "steward";
  const timeout = (): TaskDraftTimeout =>
    settings()?.draftTimeout ?? {
      enabled: false,
      minutes: TASK_DRAFT_TIMEOUT_MINUTES.default,
      action: "discard",
    };
  const minutes = createNumberDraft(
    TASK_DRAFT_TIMEOUT_MINUTES,
    () => timeout().minutes,
    (value) => save({ draftTimeout: { minutes: value } }),
  );
  const wakeLimit = createNumberDraft(
    MAX_AUTO_WAKE_LIMIT,
    () => settings()?.maxAutoWakeLimit ?? MAX_AUTO_WAKE_LIMIT.default,
    (value) => save({ maxAutoWakeLimit: value }),
  );
  return {
    settings,
    saving: () => submit.pending(),
    save,
    crossGroupMode,
    setCrossGroupMode(mode: CrossGroupMode) {
      if (mode !== crossGroupMode()) save({ crossGroupMode: mode });
    },
    timeout,
    setTimeoutAction(action: TaskDraftTimeout["action"]) {
      if (action !== timeout().action) save({ draftTimeout: { action } });
    },
    minutes,
    wakeLimit: {
      ...wakeLimit,
      commit() {
        if (wakeLimit.typed() !== undefined) wakeLimit.commit();
      },
    },
  };
}
