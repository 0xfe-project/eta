import type { JSX } from "nsh";
import type { CaptainReviewItem } from "../../../shared/captain-review";
import { signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import {
  reviewKindMeta,
  reviewToneColor,
} from "../../../shared/captain-review";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import { border, radius, space, weight } from "../../../shared/tokens";
import { KubaiIcon, NextText, TonalCard } from "../../ui";

const toneDotSize = space[8];

function NextReviewObservation(props: {
  item: CaptainReviewItem;
  first: boolean;
  onOpenTask?: (taskId: string) => void;
  onPending?: (focus?: string) => void;
}) {
  const c = colors();
  const host = useHost();
  const expanded = signal(false);
  const meta = () => reviewKindMeta(props.item.kind);
  const tone = () => meta().tone;
  const ordinary = () => tone() === "neutral";

  const contextChips = () => {
    const data = props.item.data;
    const values: { label: string; onPress?: () => void }[] = [];
    if (typeof data.agentId === "string") {
      const name = host.agent(data.agentId)?.name;
      if (name) values.push({ label: name });
    }
    if (typeof data.taskNumber === "number") {
      const taskId =
        typeof data.taskId === "string"
          ? data.taskId
          : host.tasks().find((t) => t.number === data.taskNumber)?.id;
      values.push({
        label: uiText("reviewTaskNumber", { number: data.taskNumber }),
        onPress:
          taskId && props.onOpenTask
            ? () => props.onOpenTask?.(taskId)
            : undefined,
      });
    }
    if (typeof data.interactionId === "string") {
      const focus = `q:${data.interactionId}`;
      values.push({
        label: uiText("reviewInboxChip"),
        onPress: props.onPending ? () => props.onPending?.(focus) : undefined,
      });
    }
    return values;
  };

  return (
    <View
      testID={`next-captain-review-item-${props.item.id}`}
      style={{
        gap: space[8],
        paddingVertical: space[12],
        paddingHorizontal: space[12],
        borderTopWidth: props.first ? border.hair : 0,
        borderColor: nextElevation(c()).cardBorder,
      }}
    >
      <View style={{ ...row, justifyContent: "space-between", gap: space[8] }}>
        <View style={{ ...row, flex: 1, gap: space[8] }}>
          <View
            testID={`next-captain-review-dot-${tone()}`}
            style={{
              width: toneDotSize,
              height: toneDotSize,
              borderRadius: radius.pill,
              backgroundColor: c()[reviewToneColor(tone())],
              flexShrink: 0,
            }}
          />
          <NextText
            variant="caption"
            tracking="caps"
            weight={weight.strong}
            tone={ordinary() ? "muted" : "ink"}
            style={{ textTransform: "uppercase" }}
          >
            {uiText(meta().label)}
          </NextText>
        </View>
        <NextText variant="caption" tone="faint" mono>
          {props.item.kind}
        </NextText>
      </View>

      <NextText variant="body" tone={ordinary() ? "mutedInk" : "ink"}>
        {props.item.body}
      </NextText>

      <If when={contextChips().length > 0}>
        <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
          <Each of={contextChips()}>
            {(chip) => (
              <View
                role={chip().onPress ? "button" : undefined}
                accessibilityLabel={chip().onPress ? chip().label : undefined}
                onPress={chip().onPress}
                hoverStyle={
                  chip().onPress
                    ? { backgroundColor: nextElevation(c()).cardActive }
                    : undefined
                }
                focusVisibleStyle={chip().onPress ? focusRing(c()) : undefined}
                style={{
                  paddingVertical: space[2],
                  paddingHorizontal: space[8],
                  borderRadius: radius.sm,
                  ...nextElevation(c()).surfaceStyle,
                  cursor: chip().onPress ? "pointer" : undefined,
                }}
              >
                <NextText
                  variant="caption"
                  tone={chip().onPress ? "ink" : "muted"}
                  weight={chip().onPress ? weight.medium : weight.regular}
                >
                  {chip().label}
                </NextText>
              </View>
            )}
          </Each>
        </View>
      </If>

      <If when={props.item.detail}>
        <View style={{ alignItems: "flex-start", gap: space[4] }}>
          <View
            testID={`next-captain-review-detail-toggle-${props.item.id}`}
            role="button"
            accessibilityLabel={uiText("reviewRawDetails")}
            accessibilityState={{ expanded: expanded() }}
            onPress={() => expanded.set(!expanded())}
            hoverStyle={{ backgroundColor: nextElevation(c()).cardActive }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              gap: space[4],
              paddingVertical: space[2],
              paddingHorizontal: space[4],
              borderRadius: radius.sm,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name={expanded() ? "down" : "right"} sm tone="faint" />
            <NextText
              variant="caption"
              tracking="caps"
              tone="faint"
              style={{ textTransform: "uppercase" }}
            >
              {uiText("reviewRawDetails")}
            </NextText>
          </View>
          <If when={expanded()}>
            <View
              testID={`next-captain-review-detail-${props.item.id}`}
              style={{
                alignSelf: "stretch",
                padding: space[8],
                borderRadius: radius.md,
                ...nextElevation(c()).surfaceStyle,
              }}
            >
              <NextText variant="small" tone="muted" mono>
                {props.item.detail}
              </NextText>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

/**
 * Next UI Captain Review card: renders structured or legacy `<captain-review>` observations
 * with severity tone dots, localized kind labels, interactive task/inbox chips, and raw detail toggle.
 */
export function NextCaptainReview(props: {
  items: CaptainReviewItem[];
  time: string;
  action?: JSX.Element;
  onOpenTask?: (taskId: string) => void;
  onPending?: (focus?: string) => void;
}) {
  const c = colors();
  return (
    <TonalCard
      testID="next-captain-review"
      variant="elevated"
      style={{
        paddingVertical: 0,
        paddingHorizontal: 0,
        gap: 0,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          ...row,
          gap: space[8],
          paddingVertical: space[8],
          paddingHorizontal: space[12],
          backgroundColor: nextElevation(c()).surfaceStyle.backgroundColor,
        }}
      >
        <NextText
          variant="small"
          weight={weight.strong}
          style={{ flexShrink: 0 }}
        >
          {uiText("captainReviewTitle")}
        </NextText>
        <NextText
          variant="caption"
          tracking="caps"
          tone="faint"
          lines={1}
          style={{ flex: 1, textTransform: "uppercase" }}
        >
          {uiText("captainObservations", { count: props.items.length })}
        </NextText>
        <NextText
          variant="caption"
          tracking="caps"
          tone="faint"
          tabular
          style={{ textTransform: "uppercase" }}
        >
          {props.time}
        </NextText>
        {props.action}
      </View>
      <Each of={props.items} key={(item) => item.id}>
        {(item) => (
          <NextReviewObservation
            item={item()}
            first
            onOpenTask={props.onOpenTask}
            onPending={props.onPending}
          />
        )}
      </Each>
    </TonalCard>
  );
}
