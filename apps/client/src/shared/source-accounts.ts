import type { LlmConnection } from "@eta/client-contracts";
import { signal } from "nsh";
import { llmApi } from "../api/domains/llm";
import { useSubmit } from "../api/use-submit";

const SETTLE_MS = 1500;

/**
 * The accounts as the switches show them: a switch flips at once, and returns to what the host says
 * when it refuses, or a moment after it agreed.
 */
export function useAccountSwitches(
  reported: () => LlmConnection[],
  onFailed: (cause: unknown, id: string, enabled: boolean) => void,
) {
  const setEnabled = useSubmit(llmApi.mutations.setEnabled, {
    errorPolicy: "inline",
    lock: "open",
  });
  const pendingEnabled = signal<Record<string, boolean>>({});

  const accounts = (): LlmConnection[] => {
    const overrides = pendingEnabled();
    if (!Object.keys(overrides).length) return reported();
    return reported().map((account) => {
      if (!(account.id in overrides)) return account;
      const enabled = overrides[account.id];
      return {
        ...account,
        state: enabled
          ? account.state === "disabled"
            ? ("active" as const)
            : account.state
          : ("disabled" as const),
      };
    });
  };

  function drop(id: string, enabled: boolean) {
    pendingEnabled.update((all) => {
      if (all[id] !== enabled) return all;
      const { [id]: _, ...rest } = all;
      return rest;
    });
  }

  function toggle(id: string, enabled: boolean) {
    pendingEnabled.update((all) => ({ ...all, [id]: enabled }));
    void setEnabled.run(
      { id, enabled },
      {
        onSuccess: () => {
          setTimeout(drop, SETTLE_MS, id, enabled);
        },
        onError: (cause) => {
          drop(id, enabled);
          onFailed(cause, id, enabled);
        },
      },
    );
  }

  return { accounts, toggle };
}
