import type { ThinkingLevel } from "@eta/client-contracts";
import { signal, View } from "nsh";
import { uiText, useText } from "../../../i18n";
import {
  buildCaptainModelSelectOptions,
  buildCaptainThinkingSelectOptions,
  resolveCaptainEffortLabel,
  resolveCaptainModelLabel,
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
 * Defaults to a compact summary showing Captain's saved model and thinking effort
 * with an Edit button; clicking Edit opens the full Colorful selector form and
 * saving (or cancelling) returns to the compact summary view.
 */
export function NextCaptainModelControls() {
  const c = colors();
  const el = () => nextElevation(c());
  const text = useText();
  const ctrl = useCaptainModelControls();
  const editing = signal(false);

  const hasSavedModel = () => Boolean(ctrl.savedModel().trim());
  const summaryModelLabel = () =>
    resolveCaptainModelLabel(ctrl.models(), ctrl.savedModel());
  const summaryEffortLabel = () =>
    resolveCaptainEffortLabel(ctrl.savedThinking());

  const modelOptions = () =>
    buildCaptainModelSelectOptions(ctrl.models(), ctrl.draftModel());
  const thinkingOptions = () =>
    buildCaptainThinkingSelectOptions(ctrl.levels());
  const inactive = () => !ctrl.canSave() || ctrl.saving();

  return (
    <TonalCard
      testID="next-captain-model-controls"
      style={
        editing() ? { paddingVertical: space[12], gap: space[12] } : undefined
      }
    >
      <If
        when={editing()}
        else={
          <View
            testID="next-captain-model-summary"
            style={{ ...row, justifyContent: "space-between", gap: space[8] }}
          >
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <NextText
                variant="small"
                tone={hasSavedModel() ? "ink" : "muted"}
                weight={weight.strong}
                lines={1}
              >
                {summaryModelLabel()}
              </NextText>
              <View style={{ ...row, gap: space[4] }}>
                <NextText variant="caption" tone="muted">
                  {uiText("thinkingLevel")}
                </NextText>
                <View
                  testID="next-captain-model-effort"
                  style={{
                    paddingVertical: space[1],
                    paddingHorizontal: space[4],
                    borderRadius: radius.sm,
                    backgroundColor: c().selected,
                  }}
                >
                  <NextText variant="caption" tone="mutedInk" lines={1}>
                    {summaryEffortLabel()}
                  </NextText>
                </View>
              </View>
            </View>
            <View
              testID="next-captain-model-edit"
              role="button"
              accessibilityLabel={text("nextEdit")}
              onPress={() => editing.set(true)}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                gap: space[4],
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              <KubaiIcon name="pencil" sm />
              <NextText
                variant="caption"
                tone="mutedInk"
                weight={weight.medium}
              >
                {text("nextEdit")}
              </NextText>
            </View>
          </View>
        }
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
                <NextText
                  variant="caption"
                  tone="warningInk"
                  style={{ flex: 1 }}
                >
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
          <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
            <View
              testID="next-captain-model-cancel"
              role="button"
              accessibilityLabel={text("nextCancel")}
              accessibilityState={{ disabled: ctrl.saving() }}
              onPress={() => {
                if (ctrl.saving()) return;
                ctrl.reset();
                editing.set(false);
              }}
              hoverStyle={
                ctrl.saving() ? undefined : { backgroundColor: el().cardHover }
              }
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                opacity: ctrl.saving() ? opacity.disabled : 1,
                cursor: ctrl.saving() ? "default" : "pointer",
                flexShrink: 0,
              }}
            >
              <NextText
                variant="small"
                tone="mutedInk"
                weight={weight.medium}
                lines={1}
              >
                {text("nextCancel")}
              </NextText>
            </View>

            <View
              testID="next-captain-model-save"
              role="button"
              accessibilityLabel={uiText("saveModel")}
              accessibilityState={{
                disabled: inactive(),
                ...(ctrl.saving() ? { busy: true } : {}),
              }}
              onPress={() => {
                if (!inactive()) ctrl.save(() => editing.set(false));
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
                opacity:
                  !ctrl.canSave() && !ctrl.saving() ? opacity.disabled : 1,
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
      </If>
    </TonalCard>
  );
}
