import { signal, View, windowSize } from "nsh";
import { useText } from "../../i18n";
import { shouldShowMobilePhotoPicker } from "../../shared/mobile-photo-picker";
import { NEXT_PHONE_WIDTH } from "../../shared/next-responsive";
import { canHover } from "../../shared/pointer";
import { colors, focusRing, nextElevation, row } from "../../shared/theme";
import { control, opacity, radius, space, weight } from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { NextPopover } from "./popover";
import { NextText } from "./text";

const attachMenuMinWidth = 176;

/**
 * Single `+` attachment button for Next UI chat and task composers.
 * On desktop/web, pressing it opens the file picker directly.
 * On native mobile (iOS/iPadOS/Android), pressing it opens an anchored menu
 * with **Choose photos** and **Attach files** so the composer stays uncluttered.
 */
export function NextAttachTrigger(props: {
  testID: string;
  menuTestID: string;
  label: string;
  disabled?: boolean;
  hoverBg?: "selected" | "selectedSoft";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onPickFiles: () => void;
  onPickPhotos: () => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const text = useText();
  const localOpen = signal(false);
  const isOpen = () => (props.open !== undefined ? props.open : localOpen());
  const setOpen = (next: boolean) => {
    if (props.onOpenChange) props.onOpenChange(next);
    else localOpen.set(next);
  };
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const isDisabled = () => Boolean(props.disabled);
  const hoverFill = () =>
    props.hoverBg === "selectedSoft" ? c().selectedSoft : c().selected;

  const button = (onPress: () => void, expanded?: boolean) => (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{
        disabled: isDisabled(),
        ...(expanded !== undefined ? { expanded } : {}),
      }}
      onPress={() => {
        if (!isDisabled()) onPress();
      }}
      hitSlop={isPhone() ? (control.touch - control.lg) / 2 : undefined}
      hoverStyle={
        canHover && !isDisabled() ? { backgroundColor: hoverFill() } : undefined
      }
      activeStyle={
        isDisabled()
          ? undefined
          : { backgroundColor: hoverFill(), opacity: opacity.hover }
      }
      focusVisibleStyle={focusRing(c())}
      style={{
        width: isPhone() ? control.lg : control.sm,
        height: isPhone() ? control.lg : control.sm,
        borderRadius: radius.md,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        opacity: isDisabled() ? opacity.disabled : 1,
        cursor: isDisabled() ? "default" : "pointer",
      }}
    >
      <KubaiIcon name="plus" sm />
    </View>
  );

  const menuRow = (item: {
    testID: string;
    icon: "image" | "clip";
    label: string;
    onPress: () => void;
  }) => (
    <View
      testID={item.testID}
      role="menuitem"
      focusable
      accessibilityLabel={item.label}
      onPress={() => {
        setOpen(false);
        item.onPress();
      }}
      hoverStyle={canHover ? { backgroundColor: el().cardHover } : undefined}
      activeStyle={{ backgroundColor: el().cardHover, opacity: opacity.hover }}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        gap: space[8],
        minHeight: isPhone() ? control.touch : control.md,
        paddingHorizontal: space[12],
        borderRadius: radius.sm,
        cursor: "pointer",
      }}
    >
      <KubaiIcon name={item.icon} sm tone="mutedInk" />
      <NextText variant="small" weight={weight.medium} lines={1}>
        {item.label}
      </NextText>
    </View>
  );

  return (
    <If
      when={shouldShowMobilePhotoPicker()}
      else={button(() => props.onPickFiles())}
    >
      <NextPopover
        open={!isDisabled() && isOpen()}
        placement="top"
        align="start"
        onOpenChange={(next) => setOpen(next)}
        popupStyle={{
          padding: space[4],
          minWidth: attachMenuMinWidth,
        }}
        trigger={button(() => setOpen(!isOpen()), !isDisabled() && isOpen())}
      >
        <View
          testID={props.menuTestID}
          role="menu"
          accessibilityLabel={props.label}
          style={{ gap: space[2] }}
        >
          {menuRow({
            testID: `${props.menuTestID}-photos`,
            icon: "image",
            label: text("nextPickPhotos"),
            onPress: props.onPickPhotos,
          })}
          {menuRow({
            testID: `${props.menuTestID}-files`,
            icon: "clip",
            label: props.label,
            onPress: props.onPickFiles,
          })}
        </View>
      </NextPopover>
    </If>
  );
}
