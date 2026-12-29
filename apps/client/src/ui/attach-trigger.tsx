import { View } from "nsh";
import {
  canHover,
  inSheet,
  MenuFrame,
  MenuRow,
  touchRow,
  touchScreen,
} from "../components/menu";
import { colors, focusRing, row } from "../components/theme";
import { control, icon, opacity, space } from "../components/tokens";
import { uiText } from "../i18n";
import { shouldShowMobilePhotoPicker } from "../shared/mobile-photo-picker";
import { Icon, Label } from "./text";

const attachMenuWidth = 188;
const sheetRowHeight = 52;

/**
 * Single `+` attachment trigger for Minimalist chat and task composers.
 * On desktop/web, pressing it opens the file picker directly.
 * On native mobile (iOS/iPadOS/Android), pressing it opens a `MenuFrame`
 * (bottom sheet on phone, anchored popup on tablet) with **Choose photos**
 * and **Attach files**.
 */
export function AttachTrigger(props: {
  phone: boolean;
  disabled?: boolean;
  onPickFiles: () => void;
  onPickPhotos: () => void;
}) {
  const c = colors();
  const isDisabled = () => Boolean(props.disabled);

  const plusButton = (onPress?: () => void) => (
    <View
      role="button"
      accessibilityLabel={uiText("attachFiles")}
      accessibilityState={{ disabled: isDisabled() }}
      onPress={onPress}
      hitSlop={props.phone ? (control.touch - control.lg) / 2 : undefined}
      hoverStyle={
        canHover && !isDisabled() ? { opacity: opacity.muted } : undefined
      }
      activeStyle={isDisabled() ? undefined : { opacity: opacity.muted }}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        justifyContent: "center",
        width: props.phone ? control.lg : icon.md,
        height: props.phone ? control.lg : icon.md,
        flexShrink: 0,
        opacity: isDisabled() ? opacity.disabled : 1,
        cursor: isDisabled() ? "default" : "pointer",
      }}
    >
      <Icon name="plus" size={icon.md} tone="muted" />
    </View>
  );

  const rowStyle = () => ({
    ...row,
    gap: inSheet() ? space[12] : space[8],
    minHeight: inSheet() ? sheetRowHeight : touchScreen ? touchRow : control.md,
    paddingHorizontal: inSheet() ? space[16] : space[8],
    ...(inSheet() ? { borderTopWidth: 1, borderColor: c().border } : {}),
  });

  return (
    <If
      when={shouldShowMobilePhotoPicker()}
      else={plusButton(() => {
        if (!isDisabled()) props.onPickFiles();
      })}
    >
      <MenuFrame
        align="start"
        disabled={isDisabled()}
        popupStyle={{
          width: attachMenuWidth,
          borderWidth: 1,
          borderColor: c().strong,
          backgroundColor: c().canvas,
        }}
        trigger={plusButton()}
      >
        <MenuRow
          label={uiText("pickPhotos")}
          style={rowStyle()}
          onSelect={props.onPickPhotos}
        >
          <Icon name="image" size={icon.sm} tone="muted" />
          <Label variant="small" style={{ flex: 1 }}>
            {uiText("pickPhotos")}
          </Label>
        </MenuRow>
        <MenuRow
          label={uiText("attachFiles")}
          style={rowStyle()}
          onSelect={props.onPickFiles}
        >
          <Icon name="plus" size={icon.sm} tone="muted" />
          <Label variant="small" style={{ flex: 1 }}>
            {uiText("attachFiles")}
          </Label>
        </MenuRow>
      </MenuFrame>
    </If>
  );
}
