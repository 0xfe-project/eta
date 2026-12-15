import type { ModelThinking, ThinkingLevel } from "@eta/client-contracts";
import { agentThinking, keptLevel, levelSupport } from "@eta/client-contracts";
import { signal, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  Caption,
  colors,
  Label,
  row,
} from "../components";
import {
  ModelSelect,
  selectTriggerStyles,
  useModels,
} from "../components/model-select";
import { border, space } from "../components/tokens";
import { uiText } from "../i18n";
import { useHost } from "../services/host";
import { WarningLine } from "../ui";

/**
 * Captain's model and thinking level, the same block the simple panel shows on
 * its Context tab. Saving calls `captain.setModel` with both fields. A model
 * that does not take the current level clears it and says so.
 */
export function CaptainModelControls() {
  const host = useHost();
  const c = colors();
  const models = useModels();
  const model = signal("");
  const savingModel = signal(false);
  /** Undefined until the menu is touched: the stored level shows, and a save sends that. */
  const thinking = signal<ThinkingLevel | null | undefined>(undefined);
  /** The level the last model change cleared, because the new model does not take it. */
  const thinkingCleared = signal<ThinkingLevel | undefined>(undefined);
  const savedModel = () => host.captain()?.model ?? "";
  const savedThinking = () => host.captain()?.thinkingLevel ?? null;
  const draftModel = () => model() || savedModel();
  const shownThinking = () =>
    thinking() === undefined ? savedThinking() : thinking()!;
  /** The levels the model in the menu declares (`etaModelThinking`), via the model list. */
  function thinkingOf(chosen: string): ModelThinking {
    const found = models().find((entry) => entry.id === chosen.trim());
    if (found !== undefined) return found.thinking;
    return agentThinking("eta", chosen, {});
  }
  const levels = () => thinkingOf(draftModel());
  function chooseModel(next: string) {
    // The first pick of the model already stored still counts: saving it pushes the model again.
    if (next === draftModel() && model() !== "") return;
    const level = shownThinking();
    model.set(next);
    const kept = keptLevel(levels(), level);
    thinkingCleared.set(kept === level ? undefined : (level ?? undefined));
    thinking.set(kept);
  }
  function chooseThinking(next: ThinkingLevel | null) {
    thinkingCleared.set(undefined);
    thinking.set(next);
  }
  const thinkingDirty = () =>
    thinking() !== undefined && thinking() !== savedThinking();
  // A model pick (even the one already stored) or a level change. Nothing chosen yet stays disabled.
  const canSaveModel = () =>
    Boolean(draftModel()) && (model() !== "" || thinkingDirty());
  /**
   * What the level menu has to say: a level the last model change cleared, a kept level the
   * model does not take, else why the model offers what it does.
   */
  function thinkingHint() {
    const level = shownThinking();
    const warning = thinkingCleared()
      ? uiText("thinkingCleared", { level: thinkingCleared()! })
      : level && levelSupport(levels(), level) === "unsupported"
        ? uiText("thinkingUnsupported", { level })
        : undefined;
    const basis = levels().basis;
    const note =
      basis === "unknown"
        ? uiText("thinkingUnknown")
        : basis === "undeclared"
          ? uiText("thinkingUndeclared")
          : basis === "none"
            ? uiText("thinkingNone")
            : undefined;
    return (
      <If
        when={warning}
        else={
          <If when={note}>
            <Label variant="caption" tone="muted">
              {note}
            </Label>
          </If>
        }
      >
        <WarningLine outline text={warning!} />
      </If>
    );
  }
  return (
    <View
      testID="captain-model-controls"
      style={{
        padding: space[12],
        gap: space[4],
        borderBottomWidth: border.hair,
        borderColor: c().border,
      }}
    >
      <Caption text={uiText("captainModel")} />
      <View style={{ ...row, gap: space[8] }}>
        <View style={{ flex: 1 }}>
          <ModelSelect value={draftModel()} onChange={chooseModel} />
        </View>
        <Button
          label={uiText("saveModel")}
          tone="primary"
          disabled={!canSaveModel()}
          busy={savingModel()}
          onPress={() => {
            if (savingModel() || !canSaveModel()) return;
            savingModel.set(true);
            void host
              .action(async () => {
                await host.call("captain", "setModel", {
                  model: draftModel(),
                  thinkingLevel: shownThinking(),
                });
                model.set("");
                thinking.set(undefined);
              })
              .finally(() => savingModel.set(false));
          }}
        />
      </View>
      <Caption text={uiText("thinkingLevel")} />
      <ActionMenu
        label={uiText("thinkingLevel")}
        value={shownThinking() ?? uiText("modelDefault")}
        truncateValue
        caretTone="muted"
        triggerStyle={selectTriggerStyles(c()).style}
        triggerHoverStyle={selectTriggerStyles(c()).hoverStyle}
      >
        <ActionItem
          label={uiText("modelDefault")}
          checked={!shownThinking()}
          onSelect={() => chooseThinking(null)}
        />
        <Each of={levels().levels}>
          {(option) => (
            <ActionItem
              label={option()}
              checked={shownThinking() === option()}
              onSelect={() => chooseThinking(option())}
            />
          )}
        </Each>
      </ActionMenu>
      {thinkingHint()}
      <Label variant="caption" tone="muted">
        {uiText("chooseTheModelUsedForCaptains")}
      </Label>
    </View>
  );
}
