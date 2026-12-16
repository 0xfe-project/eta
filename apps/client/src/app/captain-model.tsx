import { View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  Caption,
  colors,
  Label,
  row,
} from "../components";
import { ModelSelect, selectTriggerStyles } from "../components/model-select";
import { border, space } from "../components/tokens";
import { uiText } from "../i18n";
import { useCaptainModelControls } from "../shared/captain-model";
import { WarningLine } from "../ui";

/**
 * Captain's model and thinking level, the same block the simple panel shows on
 * its Context tab. Saving calls `captain.setModel` with both fields. A model
 * that does not take the current level clears it and says so.
 */
export function CaptainModelControls() {
  const c = colors();
  const ctrl = useCaptainModelControls();

  function thinkingHint() {
    const hint = ctrl.hint();
    return (
      <If
        when={hint?.kind === "warning"}
        else={
          <If when={hint?.kind === "note"}>
            <Label variant="caption" tone="muted">
              {hint!.text}
            </Label>
          </If>
        }
      >
        <WarningLine outline text={hint!.text} />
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
          <ModelSelect value={ctrl.draftModel()} onChange={ctrl.chooseModel} />
        </View>
        <Button
          label={uiText("saveModel")}
          tone="primary"
          disabled={!ctrl.canSave()}
          busy={ctrl.saving()}
          onPress={() => ctrl.save()}
        />
      </View>
      <Caption text={uiText("thinkingLevel")} />
      <ActionMenu
        label={uiText("thinkingLevel")}
        value={ctrl.shownThinking() ?? uiText("modelDefault")}
        truncateValue
        caretTone="muted"
        triggerStyle={selectTriggerStyles(c()).style}
        triggerHoverStyle={selectTriggerStyles(c()).hoverStyle}
      >
        <ActionItem
          label={uiText("modelDefault")}
          checked={!ctrl.shownThinking()}
          onSelect={() => ctrl.chooseThinking(null)}
        />
        <Each of={ctrl.levels().levels}>
          {(option) => (
            <ActionItem
              label={option()}
              checked={ctrl.shownThinking() === option()}
              onSelect={() => ctrl.chooseThinking(option())}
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
