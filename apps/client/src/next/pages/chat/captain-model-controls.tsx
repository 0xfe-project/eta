import type { ThinkingLevel } from "@eta/client-contracts";
import { View } from "nsh";
import { uiText } from "../../../i18n";
import {
  buildCaptainModelSelectOptions,
  buildCaptainThinkingSelectOptions,
  useCaptainModelControls,
} from "../../../shared/captain-model";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  border,
  control,
  icon,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  NextSelect,
  NextSpinner,
  NextText,
  TonalCard,
} from "../../ui";

/**
 * Native Next UI Captain model and thinking-level controls card.
 * Uses Colorful `TonalCard`, `NextSelect`, `NextText`, and rounded `radius.md`/`radius.lg`
 * primitives while preserving `captain.setModel` saving and thinking-level warnings.
 */
export function NextCaptainModelControls() {
  const c = colors();
  const el = () => nextElevation(c());
  const ctrl = useCaptainModelControls();

  const modelOptions = () =>
    buildCaptainModelSelectOptions(ctrl.models(), ctrl.draftModel());
  const thinkingOptions = () =>
    buildCaptainThinkingSelectOptions(ctrl.levels());
  const inactive = () => !ctrl.canSave() || ctrl.saving();

  return (
    <TonalCard
      testID="next-captain-model-controls"
      style={{ paddingVertical: space[12], gap: space[12] }}
    >
      <View style={{ gap: space[4] }}>
        <NextText variant="caption" tone="muted" weight={weight.strong}>
          {uiText("captainModel")}
        </NextText>
        <NextSelect
          testID="next-captain-model-select"
          popupTestID="next-captain-model-select-popup"
          label={uiText("model")}
          value={ctrl.draftModel()}
          placeholder={uiText("selectModel")}
          options={modelOptions()}
          disabled={modelOptions().length === 0}
          fullWidth
          onChange={ctrl.chooseModel}
        />
      </View>

      <View style={{ gap: space[4] }}>
        <NextText variant="caption" tone="muted" weight={weight.strong}>
          {uiText("thinkingLevel")}
        </NextText>
        <NextSelect
          testID="next-captain-thinking-select"
          popupTestID="next-captain-thinking-select-popup"
          label={uiText("thinkingLevel")}
          value={ctrl.shownThinking() ?? ""}
          options={thinkingOptions()}
          fullWidth
          onChange={(value) =>
            ctrl.chooseThinking(value ? (value as ThinkingLevel) : null)
          }
        />
        <If
          when={ctrl.hint()?.kind === "warning" ? ctrl.hint() : undefined}
          else={
            <If when={ctrl.hint()?.kind === "note" ? ctrl.hint() : undefined}>
              {(note) => (
                <View testID="next-captain-thinking-note">
                  <NextText variant="caption" tone="muted">
                    {note().text}
                  </NextText>
                </View>
              )}
            </If>
          }
        >
          {(warning) => (
            <View
              testID="next-captain-thinking-warning"
              style={{
                ...row,
                alignItems: "flex-start",
                gap: space[8],
                paddingVertical: space[8],
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                backgroundColor: c().warningFill,
                borderWidth: border.hair,
                borderColor: c().warningLine,
              }}
            >
              <View style={{ paddingTop: space[1], flexShrink: 0 }}>
                <KubaiIcon name="warning" sm tone="warning" />
              </View>
              <NextText variant="caption" tone="warningInk" style={{ flex: 1 }}>
                {warning().text}
              </NextText>
            </View>
          )}
        </If>
      </View>

      <View style={{ gap: space[8] }}>
        <NextText variant="caption" tone="muted">
          {uiText("chooseTheModelUsedForCaptains")}
        </NextText>
        <View style={{ ...row, justifyContent: "flex-end" }}>
          <View
            testID="next-captain-model-save"
            role="button"
            accessibilityLabel={uiText("saveModel")}
            accessibilityState={{
              disabled: inactive(),
              ...(ctrl.saving() ? { busy: true } : {}),
            }}
            onPress={() => {
              if (!inactive()) ctrl.save();
            }}
            hoverStyle={
              inactive()
                ? undefined
                : { backgroundColor: c().button, opacity: opacity.hover }
            }
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              gap: space[4],
              height: control.md,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: c().button,
              boxShadow: [...el().shadow.primary],
              opacity: !ctrl.canSave() && !ctrl.saving() ? opacity.disabled : 1,
              cursor: inactive() ? "default" : "pointer",
              flexShrink: 0,
            }}
          >
            <If when={ctrl.saving()}>
              <NextSpinner size={icon.sm} tone="buttonInk" />
            </If>
            <NextText
              variant="small"
              tone="buttonInk"
              weight={weight.strong}
              lines={1}
            >
              {uiText("saveModel")}
            </NextText>
          </View>
        </View>
      </View>
    </TonalCard>
  );
}
