import type { ViewStyle } from "nsh";
import { View } from "nsh";
import { canHover } from "../components/menu";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  row,
  textFaces,
} from "../components/theme";
import { control, icon, space } from "../components/tokens";
import { uiText } from "../i18n";
import {
  parseTimeOfDay,
  TIME_HOUR_OPTIONS,
  TIME_MINUTE_OPTIONS,
} from "../shared/routines/schedule";
import { LayoutSelect, selectTriggerStyles } from "./select";
import { Icon, Label } from "./text";

const hourItems = TIME_HOUR_OPTIONS.map((opt) => ({
  value: opt.value,
  title: opt.label,
}));

const minuteItems = TIME_MINUTE_OPTIONS.map((opt) => ({
  value: opt.value,
  title: opt.label,
}));

const popupMaxHeight = 240;
const segmentMenuWidth = 76;
const defaultMinWidth = 148;

export function TimeField(props: {
  label: string;
  value: string;
  hourCycle?: "h12" | "h23";
  height?: number;
  iconSize?: number;
  paddingHorizontal?: number;
  style?: ViewStyle;
  onChange: (value: string) => void;
}) {
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();
  const parts = () => parseTimeOfDay(props.value);
  const height = () => props.height ?? control.lg;
  const inset = () => props.paddingHorizontal ?? space[8];
  const chevronSize = () => props.iconSize ?? icon.sm;

  const renderSelect = (segment: {
    testID: string;
    label: string;
    value: string;
    items: readonly { value: string; title: string }[];
    onSelect: (value: string) => void;
  }) => (
    <View style={{ flex: 1, minWidth: 0 }}>
      <LayoutSelect
        accessibilityLabel={segment.label}
        items={segment.items}
        value={segment.value}
        menuWidth={segmentMenuWidth}
        cover={false}
        offset={space[2]}
        popupStyle={{
          borderWidth: 1,
          borderColor: c().strong,
          backgroundColor: c().canvas,
        }}
        listStyle={{ maxHeight: popupMaxHeight }}
        itemStyle={{
          fontFamily: fontFamily(fonts().interface),
          minHeight: control.md,
          paddingHorizontal: space[8],
          color: c().ink,
          fontSize: type("small").size,
        }}
        trigger={
          <View
            testID={segment.testID}
            hoverStyle={
              canHover ? selectTriggerStyles(c()).hoverStyle : undefined
            }
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              justifyContent: "space-between",
              gap: space[4],
              height: height(),
              paddingHorizontal: inset(),
              borderWidth: 1,
              ...selectTriggerStyles(c()).style,
              cursor: "pointer",
            }}
          >
            <Label variant="small" lines={1}>
              {segment.value}
            </Label>
            <Icon name="down" size={chevronSize()} tone="muted" />
          </View>
        }
        onChange={({ value }) => {
          if (value) segment.onSelect(value);
        }}
      />
    </View>
  );

  return (
    <View
      testID="legacy-time-field"
      style={{
        ...row,
        alignItems: "center",
        gap: space[4],
        minWidth: defaultMinWidth,
        ...props.style,
      }}
    >
      {renderSelect({
        testID: "time-field-hour",
        label: `${props.label} (${uiText("autoTimeHour")})`,
        value: parts().hour,
        items: hourItems,
        onSelect: (hour) => props.onChange(`${hour}:${parts().minute}`),
      })}
      <Label variant="small" tone="muted">
        :
      </Label>
      {renderSelect({
        testID: "time-field-minute",
        label: `${props.label} (${uiText("autoTimeMinute")})`,
        value: parts().minute,
        items: minuteItems,
        onSelect: (minute) => props.onChange(`${parts().hour}:${minute}`),
      })}
    </View>
  );
}
