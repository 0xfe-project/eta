import type { CaptainReviewItem } from "../../shared/captain-review";
import { signal, View } from "nsh";
import {
  ChromeText,
  colors,
  Fonts,
  Icon,
  Label,
  monoFontFamily,
  row,
} from "../../components";
import { StatusDot } from "../../components/status-dot";
import { icon, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { reviewKindMeta, reviewToneColor } from "../../shared/captain-review";
import { pendingKey } from "./pending-row";

export function CaptainReview(props: {
  items: CaptainReviewItem[];
  time: string;
  /** Opens Pending, at the item `focus` names (`pendingKey`) when given. */
  onPending?: (focus?: string) => void;
}) {
  const c = colors();
  return (
    <View style={{ borderWidth: 1, borderColor: c().border }}>
      <View
        style={{
          ...row,
          gap: space[8],
          paddingVertical: space[4],
          paddingHorizontal: space[12],
        }}
      >
        <Label
          variant="small"
          weight={weight.regular}
          style={{ flexShrink: 0 }}
        >
          {uiText("captainReviewTitle")}
        </Label>
        <Label
          tracking="caps"
          variant="caption"
          tone="faint"
          lines={1}
          style={{ flex: 1, textTransform: "uppercase" }}
        >
          {uiText("captainObservations", { count: props.items.length })}
        </Label>
        <Label
          tracking="caps"
          variant="caption"
          tone="faint"
          style={{ textTransform: "uppercase" }}
        >
          {props.time}
        </Label>
      </View>
      <Each of={props.items} key={(item) => item.id}>
        {(item) => <Observation item={item()} onPending={props.onPending} />}
      </Each>
    </View>
  );
}

function Observation(props: {
  item: CaptainReviewItem;
  /** Opens Pending, at the item `focus` names (`pendingKey`) when given. */
  onPending?: (focus?: string) => void;
}) {
  const c = colors();
  const fonts = Fonts();
  const host = useHost();
  const raw = signal(false);
  const kind = () => reviewKindMeta(props.item.kind);
  const tone = () => kind().tone;
  const ordinary = () => tone() === "neutral";
  const context = () => {
    const data = props.item.data;
    const values: { label: string; open?: () => void }[] = [];
    if (typeof data.agentId === "string") {
      const name = host.agent(data.agentId)?.name;
      if (name) values.push({ label: name });
    }
    if (typeof data.taskNumber === "number")
      values.push({
        label: uiText("reviewTaskNumber", { number: data.taskNumber }),
      });
    if (typeof data.interactionId === "string") {
      const focus = pendingKey("question", data.interactionId);
      values.push({
        label: uiText("reviewInboxChip"),
        open: props.onPending ? () => props.onPending?.(focus) : undefined,
      });
    }
    return values;
  };
  return (
    <View
      style={{
        gap: space[4],
        paddingVertical: space[8],
        paddingHorizontal: space[12],
        borderTopWidth: 1,
        borderColor: c().border,
      }}
    >
      <View style={{ ...row, gap: space[8] }}>
        <View style={{ ...row, flex: 1, gap: space[4] }}>
          <StatusDot color={c()[reviewToneColor(tone())]} />
          <Label
            tracking="caps"
            variant="caption"
            tone={ordinary() ? "muted" : "ink"}
            style={{ textTransform: "uppercase" }}
          >
            {uiText(kind().label)}
          </Label>
        </View>
      </View>
      <Label tone={ordinary() ? "muted" : "ink"}>{props.item.body}</Label>
      <If when={context().length}>
        <View style={{ ...row, gap: space[4], paddingTop: space[2] }}>
          <Each of={context()}>
            {(value) => (
              <View
                role={value().open ? "button" : undefined}
                accessibilityLabel={value().open ? value().label : undefined}
                onPress={value().open}
                style={{
                  cursor: value().open ? "pointer" : undefined,
                  paddingHorizontal: space[4],
                  borderWidth: 1,
                  borderColor: c().border,
                }}
              >
                <Label variant="caption" tone="muted">
                  {value().label}
                </Label>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={props.item.detail}>
        <View style={{ paddingTop: space[2], alignItems: "flex-start" }}>
          <View
            role="button"
            accessibilityLabel={uiText("reviewRawDetails")}
            accessibilityState={{ expanded: raw() }}
            onPress={() => raw.set(!raw())}
            style={{ ...row, gap: space[4], cursor: "pointer" }}
          >
            <ChromeText>
              <Icon
                name={raw() ? "down" : "right"}
                size={icon.sm}
                tone="faint"
              />
              <Label
                tracking="caps"
                variant="caption"
                tone="faint"
                style={{ textTransform: "uppercase" }}
              >
                {uiText("reviewRawDetails")}
              </Label>
            </ChromeText>
          </View>
        </View>
        <If when={raw()}>
          <Label
            variant="small"
            tone="muted"
            style={{
              padding: space[8],
              backgroundColor: c().surface,
              fontFamily: monoFontFamily(fonts()),
            }}
          >
            {props.item.detail}
          </Label>
        </If>
      </If>
    </View>
  );
}
