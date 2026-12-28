import type { JSX, ViewRef } from "nsh";
import { effect, signal, untracked, View, windowSize } from "nsh";
import { createParts } from "nsh-ui-sdk";
import { createLayerStack } from "nsh-ui-sdk/behaviors";
import { select } from "nsh-ui-sdk/primitives";
import { choiceKey } from "../../shared/choice-key";
import { fromHeldKey, isActivation } from "../../shared/key-repeat";
import { NEXT_PHONE_WIDTH } from "../../shared/next-responsive";
import { canHover } from "../../shared/pointer";
import { colors, focusRing, nextElevation, row } from "../../shared/theme";
import {
  border,
  control,
  icon,
  opacity,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { NextPopover } from "./popover";
import { NextScroll } from "./scroll";
import { NextSpinner } from "./spinner";
import { NextText } from "./text";

const defaultSelectMinWidth = 148;
const defaultSelectMaxHeight = 260;
const selectPopupMaxWidth = 360;

function Passthrough(props: { children?: JSX.Element }) {
  return <>{props.children}</>;
}

const SelectParts = createParts(select, { root: Passthrough });

export interface NextSelectOption<T extends string = string> {
  value: T;
  label: string;
  badge?: string;
  fontFamily?: string;
  disabled?: boolean;
}

/**
 * Floating select control: `NextPopover` draws the list, the SDK `select` primitive holds the
 * value, the keyboard and focus.
 * Renders its option list in a portaled, scrollable popup so opening it never
 * shifts surrounding layout or gets clipped by parent scroll/overflow containers.
 * `busy` is its loading state: disabled, with a spinner before the label, in the same box.
 */
export function NextSelect<T extends string>(props: {
  label: string;
  value: T;
  options: readonly NextSelectOption<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  disabled?: boolean;
  busy?: boolean;
  fullWidth?: boolean;
  /** Compact toolbar pill metrics without forcing a wide minimum trigger width. */
  compact?: boolean;
  /** Highlight the closed trigger as an active filter pill. */
  active?: boolean;
  /** Override the closed trigger label without altering popup option labels. */
  triggerLabel?: string;
  /** Give long option labels a wider, wrapping popup without changing the trigger. */
  wrapOptions?: boolean;
  minWidth?: number;
  maxWidth?: number;
  popupMinWidth?: number;
  maxHeight?: number;
  align?: "start" | "center" | "end";
  placement?: "top" | "bottom" | "left" | "right";
  freezeOrderWhileOpen?: boolean;
  testID?: string;
  popupTestID?: string;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const open = signal(false);
  const frozenOrder = signal<readonly T[] | undefined>(undefined);
  const triggerWidth = signal<number | undefined>(undefined);
  const availableHeight = signal<number | undefined>(undefined);
  const listLayer = createLayerStack();
  const optionRefs = new Map<T, ViewRef>();

  function setOpen(next: boolean) {
    if (next) {
      if (props.freezeOrderWhileOpen) {
        frozenOrder.set(props.options.map((opt) => opt.value));
      }
    } else {
      frozenOrder.set(undefined);
    }
    open.set(next);
  }

  const displayedOptions = () => {
    const order = frozenOrder();
    if (!order || !open()) return [...props.options];
    const rank = new Map<T, number>();
    order.forEach((value, idx) => rank.set(value, idx));
    return [...props.options].sort((a, b) => {
      const ra = rank.get(a.value) ?? Number.MAX_SAFE_INTEGER;
      const rb = rank.get(b.value) ?? Number.MAX_SAFE_INTEGER;
      return ra - rb;
    });
  };

  const selectedOption = () =>
    props.options.find((opt) => opt.value === props.value);
  const currentLabel = () =>
    props.triggerLabel ??
    selectedOption()?.label ??
    (props.value || props.placeholder || "");
  const isPlaceholder = () => !selectedOption() && !props.value;

  const listMaxHeight = () => {
    const cap = props.maxHeight ?? defaultSelectMaxHeight;
    const avail = availableHeight();
    if (!avail || avail <= 0) return cap;
    return Math.min(cap, Math.max(control.touch, avail - space[8]));
  };

  const focusChosenOption = () => {
    const enabled = displayedOptions().filter((opt) => !opt.disabled);
    const start =
      enabled.find((opt) => opt.value === props.value) ?? enabled[0];
    if (start) optionRefs.get(start.value)?.focus();
  };

  const choose = (value: T) => {
    setOpen(false);
    props.onChange(value);
  };

  const change = (next: string | null) => {
    const option = props.options.find((opt) => choiceKey(opt.value) === next);
    if (option) choose(option.value);
  };

  const inactive = () => Boolean(props.disabled || props.busy);
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const popupMaxWidth = () =>
    Math.min(selectPopupMaxWidth, windowSize().width - space[16]);

  effect(() => {
    if (inactive() && untracked(open)) setOpen(false);
  });

  const trigger = () => (
    <SelectParts.Trigger
      testID={props.testID}
      disabled={false}
      focusable
      accessibilityState={{
        expanded: !inactive() && open(),
        disabled: inactive(),
        ...(props.busy ? { busy: true } : {}),
      }}
      onLayout={({ bounds }) => {
        if (bounds.size.width > 0) triggerWidth.set(bounds.size.width);
      }}
      hitSlop={isPhone() ? (control.touch - control.lg) / 2 : undefined}
      hoverStyle={
        !canHover || inactive()
          ? undefined
          : props.active
            ? { opacity: opacity.hover }
            : { backgroundColor: el().cardHover }
      }
      activeStyle={
        inactive()
          ? undefined
          : props.active
            ? { opacity: opacity.muted }
            : { backgroundColor: el().cardHover, opacity: opacity.hover }
      }
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        justifyContent: "space-between",
        gap: props.compact ? space[4] : space[8],
        height: isPhone() ? control.lg : control.md,
        paddingHorizontal: props.compact ? space[8] : space[12],
        borderRadius: radius.md,
        ...(props.fullWidth
          ? { width: "100%" }
          : {
              minWidth:
                props.minWidth ?? (props.compact ? 0 : defaultSelectMinWidth),
            }),
        ...(props.maxWidth !== undefined ? { maxWidth: props.maxWidth } : {}),
        ...(props.active
          ? {
              backgroundColor: c().button,
              boxShadow: [...el().shadow.primary],
              ...(el().isDark
                ? { borderWidth: border.hair, borderColor: c().button }
                : {}),
            }
          : el().cardStyle),
        opacity: inactive() ? opacity.disabled : 1,
        cursor: inactive() ? "default" : "pointer",
      }}
    >
      <If when={props.busy}>
        <NextSpinner
          size={icon.sm}
          testID={props.testID ? `${props.testID}-spinner` : undefined}
        />
      </If>
      <NextText
        variant="small"
        tone={
          props.active
            ? "buttonInk"
            : props.compact
              ? "mutedInk"
              : isPlaceholder()
                ? "muted"
                : undefined
        }
        weight={props.active || props.compact ? weight.medium : undefined}
        lines={1}
        style={{
          ...(props.compact && !props.fullWidth
            ? { flexShrink: 1 }
            : { flex: 1 }),
          minWidth: 0,
          ...(selectedOption()?.fontFamily
            ? { fontFamily: selectedOption()!.fontFamily }
            : {}),
        }}
      >
        {currentLabel()}
      </NextText>
      <KubaiIcon
        name="down"
        sm
        tone={props.active ? "buttonInk" : undefined}
        rotateDeg={!inactive() && open() ? 180 : 0}
      />
    </SelectParts.Trigger>
  );

  return (
    <SelectParts.Root
      value={choiceKey(props.value)}
      open={!inactive() && open()}
      disabled={inactive()}
      accessibilityLabel={props.label}
      stack={listLayer}
      closeOnSelect={false}
      onOpenChange={(next, details) => {
        if (!fromHeldKey(details)) setOpen(next);
      }}
      onValueChange={(next, details) => {
        if (details.reason === "imperative") change(next);
      }}
    >
      <NextPopover
        open={!inactive() && open()}
        placement={props.placement ?? "bottom"}
        align={props.align ?? "start"}
        onOpenChange={(next, reason) => {
          if (reason !== "trigger-press") setOpen(next);
        }}
        onOpen={focusChosenOption}
        onPosition={(event) => {
          availableHeight.set(event.available.height);
        }}
        popupStyle={{
          padding: space[4],
          ...(props.wrapOptions
            ? { width: popupMaxWidth() }
            : props.fullWidth && triggerWidth()
              ? { width: triggerWidth() }
              : {
                  minWidth: Math.max(
                    triggerWidth() ?? 0,
                    props.popupMinWidth ??
                      props.minWidth ??
                      defaultSelectMinWidth,
                  ),
                  maxWidth: popupMaxWidth(),
                }),
        }}
        trigger={trigger()}
      >
        <NextScroll
          testID={props.popupTestID}
          role="listbox"
          accessibilityLabel={props.label}
          style={{ maxHeight: listMaxHeight() }}
          contentStyle={{ gap: space[2] }}
        >
          <Each of={displayedOptions()} key={(item) => item.value}>
            {(opt, index) => {
              const selected = () => opt().value === props.value;
              return (
                <SelectParts.Option
                  value={choiceKey(opt().value)}
                  label={opt().label}
                  order={index()}
                  disabled={opt().disabled}
                  focusable={!opt().disabled}
                  ref={(node) => optionRefs.set(opt().value, node)}
                  onFocus={() =>
                    optionRefs
                      .get(opt().value)
                      ?.reveal({ vertical: "nearest", horizontal: "nearest" })
                  }
                  captureKeys={["enter", "space"]}
                  onKeyDown={(event) => {
                    if (isActivation(event)) choose(opt().value);
                  }}
                  onPress={() => choose(opt().value)}
                  hoverStyle={
                    !canHover || opt().disabled
                      ? undefined
                      : { backgroundColor: el().cardHover }
                  }
                  activeStyle={
                    opt().disabled
                      ? undefined
                      : {
                          backgroundColor: el().cardHover,
                          opacity: opacity.hover,
                        }
                  }
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    gap: space[8],
                    minHeight: isPhone() ? control.touch : undefined,
                    paddingVertical: isPhone() ? space[8] : space[4],
                    paddingHorizontal: space[8],
                    borderRadius: radius.sm,
                    backgroundColor: selected()
                      ? el().cardActive
                      : "transparent",
                    opacity: opt().disabled ? opacity.disabled : 1,
                    cursor: opt().disabled ? "default" : "pointer",
                  }}
                >
                  <View style={{ ...row, gap: space[4], flex: 1, minWidth: 0 }}>
                    <NextText
                      variant="small"
                      weight={weight.medium}
                      lines={props.wrapOptions ? 0 : 1}
                      style={{
                        flexShrink: 1,
                        minWidth: 0,
                        ...(opt().fontFamily
                          ? { fontFamily: opt().fontFamily }
                          : {}),
                      }}
                    >
                      {opt().label}
                    </NextText>
                    <If when={opt().badge}>
                      {(badge) => (
                        <NextText
                          variant="small"
                          tone="muted"
                          tabular
                          lines={1}
                        >
                          {badge()}
                        </NextText>
                      )}
                    </If>
                  </View>
                  <View style={{ opacity: selected() ? 1 : 0, flexShrink: 0 }}>
                    <KubaiIcon name="check" sm />
                  </View>
                </SelectParts.Option>
              );
            }}
          </Each>
        </NextScroll>
      </NextPopover>
    </SelectParts.Root>
  );
}
