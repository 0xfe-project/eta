import type { TaskDraftTimeout } from "@eta/client-contracts";
import {
  CROSS_GROUP_MODES,
  MAX_AUTO_WAKE_LIMIT,
  TASK_DRAFT_TIMEOUT_ACTIONS,
  TASK_DRAFT_TIMEOUT_MINUTES,
} from "@eta/client-contracts";
import { View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  colors,
  Field,
  grow,
  Label,
  row,
} from "../../components";
import { EmptyState } from "../../components/empty-state";
import { ToggleSwitch } from "../../components/toggle-switch";
import { control, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { useTaskSettings } from "../../shared/task-settings";
import { emptyStyle, SectionHeader } from "./section";

/** The draft timeout's minutes field and its action menu. */
const minutesWidth = 72;
const actionWidth = 160;

export function TaskSettings(props: { phone?: boolean }) {
  const host = useHost();
  const c = colors();
  const tasks = useTaskSettings();
  const { saving, save, crossGroupMode, timeout, minutes, wakeLimit } = tasks;
  const reacting = () => tasks.settings()?.reactToResults === true;
  const acceptance = () => tasks.settings()?.captainAcceptance;
  const autoAnswer = () => tasks.settings()?.autoAnswerAsks ?? false;
  const crossGroupModeLabel = (mode: (typeof CROSS_GROUP_MODES)[number]) =>
    uiText(
      mode === "captain" ? "crossGroupModeCaptain" : "crossGroupModeSteward",
    );
  const actionLabel = (action: TaskDraftTimeout["action"]) =>
    uiText(action === "accept" ? "draftTimeoutAccept" : "draftTimeoutDiscard");
  const rowStyle = {
    ...row,
    minHeight: space[40],
    gap: space[16],
    paddingHorizontal: space[16],
    paddingVertical: space[8],
    borderBottomWidth: 1,
    borderColor: c().border,
  };
  return (
    <View style={grow}>
      <If when={!host.can("tasks.setSettings")}>
        <EmptyState
          size="page"
          width="narrow"
          style={emptyStyle}
          status={host.state().ops.length ? "error" : "loading"}
          loading={uiText("loadingEllipsis")}
          error={{
            art: "tasks",
            tone: "quiet",
            title: uiText("taskSettingsUnsupported"),
            description: uiText("loadFailedUnsupported"),
          }}
          empty={{ title: uiText("taskSettingsUnsupported") }}
        />
      </If>
      <If when={host.can("tasks.setSettings")}>
        <SectionHeader title={uiText("taskFollowUp")} phone={props.phone} />
        <View
          style={{
            ...row,
            minHeight: space[40],
            gap: space[16],
            paddingHorizontal: space[16],
            paddingVertical: space[8],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <Label>{uiText("reactToResults")}</Label>
            <Label variant="small" tone="muted">
              {uiText("reactToResultsHint")}
            </Label>
          </View>
          <ToggleSwitch
            label={uiText("reactToResults")}
            checked={reacting()}
            disabled={saving()}
            onChange={(checked) => save({ reactToResults: checked })}
          />
        </View>
        <If when={acceptance() !== undefined}>
          <View style={rowStyle}>
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <Label>{uiText("captainAcceptance")}</Label>
              <Label variant="small" tone="muted">
                {uiText("captainAcceptanceHint")}
              </Label>
            </View>
            <ToggleSwitch
              label={uiText("captainAcceptance")}
              checked={acceptance() === true}
              disabled={saving()}
              onChange={(checked) => save({ captainAcceptance: checked })}
            />
          </View>
        </If>
        <View
          style={{
            ...row,
            minHeight: space[40],
            gap: space[16],
            paddingHorizontal: space[16],
            paddingVertical: space[8],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <Label>{uiText("taskAsksMakerFirst")}</Label>
            <Label variant="small" tone="muted">
              {uiText("taskAsksHint")}
            </Label>
          </View>
          <ToggleSwitch
            label={uiText("taskAsksMakerFirst")}
            checked={autoAnswer()}
            disabled={saving()}
            onChange={(value) => save({ autoAnswerAsks: value })}
          />
        </View>
        <View style={rowStyle}>
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <Label>{uiText("crossGroupMode")}</Label>
            <Label variant="small" tone="muted">
              {uiText("crossGroupModeHint")}
            </Label>
          </View>
          <ActionMenu
            label={uiText("crossGroupMode")}
            value={crossGroupModeLabel(crossGroupMode())}
            triggerStyle={{
              width: actionWidth,
              height: space[24],
              paddingLeft: space[12],
              paddingRight: space[8],
            }}
          >
            <Each of={[...CROSS_GROUP_MODES]}>
              {(choice) => (
                <ActionItem
                  label={crossGroupModeLabel(choice())}
                  checked={choice() === crossGroupMode()}
                  onSelect={() => tasks.setCrossGroupMode(choice())}
                />
              )}
            </Each>
          </ActionMenu>
        </View>
        <SectionHeader title={uiText("taskDraftTimeout")} phone={props.phone} />
        <View style={rowStyle}>
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <Label>{uiText("draftTimeoutEnabled")}</Label>
            <Label variant="small" tone="muted">
              {uiText("draftTimeoutEnabledHint")}
            </Label>
          </View>
          <ToggleSwitch
            label={uiText("draftTimeoutEnabled")}
            checked={timeout().enabled}
            disabled={saving()}
            onChange={(value) => save({ draftTimeout: { enabled: value } })}
          />
        </View>
        <View style={rowStyle}>
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <Label>{uiText("draftTimeoutMinutes")}</Label>
            <Label variant="small" tone={minutes.invalid() ? "red" : "muted"}>
              {uiText(
                minutes.invalid()
                  ? "draftTimeoutMinutesInvalid"
                  : "draftTimeoutMinutesHint",
                {
                  min: TASK_DRAFT_TIMEOUT_MINUTES.min,
                  max: TASK_DRAFT_TIMEOUT_MINUTES.max,
                },
              )}
            </Label>
          </View>
          <Field
            label={uiText("draftTimeoutMinutes")}
            value={minutes.shown()}
            maxLength={4}
            style={{ width: minutesWidth, height: control.md }}
            onChange={(value) => minutes.typed.set(value)}
            onSubmit={minutes.commit}
            onBlur={minutes.commit}
          />
          <Label variant="small" tone="muted">
            {uiText("draftTimeoutMinutesUnit")}
          </Label>
        </View>
        <View style={rowStyle}>
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <Label>{uiText("draftTimeoutAction")}</Label>
            <Label variant="small" tone="muted">
              {uiText("draftTimeoutActionHint")}
            </Label>
          </View>
          <ActionMenu
            label={uiText("draftTimeoutAction")}
            value={actionLabel(timeout().action)}
            triggerStyle={{
              width: actionWidth,
              height: space[24],
              paddingLeft: space[12],
              paddingRight: space[8],
            }}
          >
            <Each of={[...TASK_DRAFT_TIMEOUT_ACTIONS]}>
              {(choice) => (
                <ActionItem
                  label={actionLabel(choice())}
                  checked={choice() === timeout().action}
                  onSelect={() => tasks.setTimeoutAction(choice())}
                />
              )}
            </Each>
          </ActionMenu>
        </View>
        <SectionHeader
          title={uiText("autoWakeBudgetSection")}
          phone={props.phone}
        />
        <View style={rowStyle}>
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <Label>{uiText("maxAutoWakeLimit")}</Label>
            <Label variant="small" tone={wakeLimit.invalid() ? "red" : "muted"}>
              {uiText(
                wakeLimit.invalid()
                  ? "maxAutoWakeLimitInvalid"
                  : "maxAutoWakeLimitHint",
                {
                  min: MAX_AUTO_WAKE_LIMIT.min,
                  max: MAX_AUTO_WAKE_LIMIT.max,
                },
              )}
            </Label>
          </View>
          <Field
            label={uiText("maxAutoWakeLimit")}
            value={wakeLimit.shown()}
            maxLength={3}
            style={{ width: minutesWidth, height: control.md }}
            onChange={(value) => wakeLimit.typed.set(value)}
            onSubmit={wakeLimit.commit}
            onBlur={wakeLimit.commit}
          />
          <Label variant="small" tone="muted">
            {uiText("maxAutoWakeLimitUnit")}
          </Label>
        </View>
      </If>
    </View>
  );
}
