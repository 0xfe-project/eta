import type { MessageView, RoutineSummary } from "@eta/client-contracts";
import { View } from "nsh";
import {
  ChromeText,
  colors,
  focusRing,
  Icon,
  Label,
  row,
} from "../../components";
import { border, icon, opacity, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { systemNoticeText } from "../../shared/chat-timeline";
import { routineReportDeliveryOf } from "../../shared/routines/automations";
import { MonoKubaiIcon } from "../routines/mono-kubai-icon";

/** How wide a notice's text runs between its rules. */
const noticeWidth = 560;

/**
 * A system row: something that happened to the conversation, not something said in it. One
 * centred line between two hairlines, in the reader's language; no face, no bubble, no time.
 * Routine reports with a `routineId` render as a sharp clickable summary row deep-linking to
 * `/automations/<routineId>?run=<runId>`.
 */
export function SystemNotice(props: {
  item: MessageView;
  phone: boolean;
  onOpenRoutine?: (routineId: string, runId?: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = () => systemNoticeText(props.item, (id) => host.agent(id)?.name);
  const report = () => {
    const parsed = routineReportDeliveryOf(
      props.item,
      host.list<RoutineSummary>("routines"),
    );
    return parsed && parsed.routineId ? parsed : undefined;
  };
  const rule = () => (
    <View
      style={{
        flex: 1,
        minWidth: space[16],
        height: 1,
        backgroundColor: c().border,
      }}
    />
  );
  return (
    <If
      when={report()}
      else={
        <View
          testID="system-notice"
          style={{
            ...row,
            alignSelf: "stretch",
            gap: space[12],
            paddingVertical: space[8],
            paddingHorizontal: props.phone ? 0 : space[16],
          }}
        >
          {rule()}
          <View selectable style={{ flexShrink: 1, maxWidth: noticeWidth }}>
            <Label
              variant="caption"
              tone="muted"
              style={{ textAlign: "center" }}
            >
              {text()}
            </Label>
          </View>
          {rule()}
        </View>
      }
    >
      {(r) => (
        <View
          style={{
            ...row,
            alignSelf: "stretch",
            gap: space[12],
            paddingVertical: space[8],
            paddingHorizontal: props.phone ? 0 : space[16],
          }}
        >
          {rule()}
          <View
            testID="legacy-routine-report-row"
            role="button"
            focusable
            accessibilityLabel={text()}
            onPress={() =>
              props.onOpenRoutine?.(r().routineId!, r().runId ?? undefined)
            }
            hoverStyle={{ backgroundColor: c().selected }}
            activeStyle={{ opacity: opacity.hover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              flexShrink: 1,
              maxWidth: noticeWidth,
              gap: space[8],
              paddingVertical: space[4],
              paddingHorizontal: space[8],
              borderWidth: border.hair,
              borderColor: c().border,
              borderRadius: 0,
              backgroundColor: c().canvas,
              cursor: "pointer",
            }}
          >
            <ChromeText>
              <MonoKubaiIcon name="workflow" size={icon.sm} tone="ink" />
              <Label
                variant="caption"
                tone="ink"
                weight={weight.strong}
                lines={1}
                style={{ flexShrink: 0 }}
              >
                {r().routineName}
              </Label>
              <Label
                variant="caption"
                tone="muted"
                lines={1}
                style={{ flexShrink: 1, minWidth: 0 }}
              >
                {r().title ?? uiText("autoReportUntitled")}
              </Label>
              <If when={r().durationLabel}>
                {(dur) => (
                  <Label
                    variant="caption"
                    tone="muted"
                    style={{ flexShrink: 0 }}
                  >
                    {dur()}
                  </Label>
                )}
              </If>
              <Icon name="right" size={icon.sm} tone="muted" />
            </ChromeText>
          </View>
          {rule()}
        </View>
      )}
    </If>
  );
}
