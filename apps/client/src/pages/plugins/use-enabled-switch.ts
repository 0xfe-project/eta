import { effect, signal } from "nsh";
import { pluginsApi } from "../../api/domains/plugins";
import { useSubmit } from "../../api/use-submit";
import { showToast } from "../../components/toast";
import { uiText } from "../../i18n";

/**
 * The user's switch for one plugin, for every agent. It shows the flip at once; only the last flip
 * may undo it, and its failure offers a retry. `taken` runs once the host has the last flip.
 */
export function useEnabledSwitch(
  plugin: () => { name: string; enabled: boolean },
  taken?: () => void,
) {
  const enable = useSubmit(pluginsApi.mutations.setEnabled, {
    errorPolicy: "inline",
    lock: "open",
  });
  const pending = signal<boolean | undefined>(undefined);
  let turn = 0;
  effect(() => {
    if (pending() !== undefined && plugin().enabled === pending())
      pending.set(undefined);
  });
  function apply(enabled: boolean) {
    const currentTurn = ++turn;
    pending.set(enabled);
    void enable.run(
      { name: plugin().name, enabled },
      {
        onSuccess: () => {
          if (turn !== currentTurn) return;
          taken?.();
          setTimeout(() => {
            if (turn === currentTurn) pending.set(undefined);
          }, 1500);
        },
        onError: (problem) => {
          if (turn !== currentTurn) return;
          pending.set(undefined);
          showToast({
            title: uiText("saveFailed"),
            body: problem instanceof Error ? problem.message : String(problem),
            tone: "red",
            action: {
              label: uiText("retry"),
              onPress: () => apply(enabled),
            },
          });
        },
      },
    );
  }
  return { checked: () => pending() ?? plugin().enabled, apply };
}
