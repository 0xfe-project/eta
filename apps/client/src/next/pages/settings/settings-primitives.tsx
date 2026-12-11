import type { JSX, ViewStyle } from "nsh";
import type { KubaiIconName } from "../../ui/kubai-icon";
import { signal, View } from "nsh";
import { Input } from "nsh/base";
import {
  colors,
  focusRing,
  Fonts,
  monoFontFamily,
  nextElevation,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import {
  border,
  control,
  layer,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextText } from "../../ui";

// design-value: concept v73 .set-row min-height is 54px
const setRowMinHeight = 54;
// design-value: concept v73 .toggle is 34x20px pill with 16px knob
const toggleWidth = 34;
const toggleHeight = 20;
const toggleKnobSize = 16;
const toggleKnobOffsetOn = 16;
const toggleKnobOffsetOff = 2;
// design-value: concept v73 .form-input is 32px, .form-textarea minHeight is 76px
const formInputHeight = 32;
const formTextareaMinHeight = 76;
const selectMinWidth = 148;
const pillPadX = 6;

/**
 * Grouped settings section: quiet uppercase/medium header + tonal `surface` card.
 */
export function SetSection(props: {
  title: string;
  trailing?: JSX.Element;
  children?: JSX.Element;
  testID?: string;
}) {
  const c = colors();
  return (
    <View testID={props.testID} style={{ gap: space[8] }}>
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          paddingHorizontal: space[2],
          gap: space[8],
        }}
      >
        <NextText variant="small" tone="mutedInk" weight={weight.strong}>
          {props.title}
        </NextText>
        {props.trailing}
      </View>
      <View
        style={{
          ...nextElevation(c()).surfaceStyle,
          borderRadius: radius.lg,
          overflow: "hidden",
        }}
      >
        {props.children}
      </View>
    </View>
  );
}

/**
 * Single row inside a `SetSection` card with hairline divider above when `divider` is true.
 */
export function SetRow(props: {
  title?: string;
  titleBadge?: JSX.Element;
  description?: string;
  descriptionMono?: boolean;
  leading?: JSX.Element;
  trailing?: JSX.Element;
  children?: JSX.Element;
  divider?: boolean;
  onPress?: () => void;
  testID?: string;
  style?: ViewStyle;
}) {
  const c = colors();
  return (
    <View
      testID={props.testID}
      role={props.onPress ? "button" : undefined}
      onPress={props.onPress}
      hoverStyle={props.onPress ? { backgroundColor: c().selected } : undefined}
      focusVisibleStyle={props.onPress ? focusRing(c()) : undefined}
      style={{
        ...row,
        justifyContent: "space-between",
        gap: space[16],
        paddingHorizontal: space[16],
        paddingVertical: space[12],
        minHeight: setRowMinHeight,
        borderTopWidth: props.divider ? border.hair : 0,
        borderColor: c().border,
        cursor: props.onPress ? "pointer" : undefined,
        ...props.style,
      }}
    >
      <If when={props.leading}>{props.leading}</If>
      <If
        when={props.children}
        else={
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
              <If when={props.title}>
                {(title) => (
                  <NextText variant="body" weight={weight.medium} lines={1}>
                    {title()}
                  </NextText>
                )}
              </If>
              {props.titleBadge}
            </View>
            <If when={props.description}>
              {(desc) => (
                <NextText
                  variant="small"
                  tone="muted"
                  mono={props.descriptionMono}
                  lines={2}
                >
                  {desc()}
                </NextText>
              )}
            </If>
          </View>
        }
      >
        {props.children}
      </If>
      <If when={props.trailing}>
        <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
          {props.trailing}
        </View>
      </If>
    </View>
  );
}

/**
 * Intro strip above a CRUD list: muted description on the left, primary `+ Add` button on the right.
 */
export function SetSectionIntro(props: {
  description: string;
  action?: JSX.Element;
}) {
  return (
    <View
      style={{
        ...row,
        justifyContent: "space-between",
        gap: space[16],
      }}
    >
      <NextText variant="small" tone="muted" style={{ flex: 1, minWidth: 0 }}>
        {props.description}
      </NextText>
      <If when={props.action}>
        <View style={{ flexShrink: 0 }}>{props.action}</View>
      </If>
    </View>
  );
}

/**
 * Pill toggle switch matching concept v73 `.toggle`.
 */
export function SetToggle(props: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  testID?: string;
}) {
  const c = colors();
  return (
    <View
      testID={props.testID}
      role="switch"
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.checked, disabled: props.disabled }}
      onPress={() => {
        if (!props.disabled) props.onChange(!props.checked);
      }}
      focusVisibleStyle={focusRing(c())}
      style={{
        width: toggleWidth,
        height: toggleHeight,
        borderRadius: radius.pill,
        backgroundColor: props.checked ? c().button : c().border,
        justifyContent: "center",
        paddingHorizontal: space[2],
        opacity: props.disabled ? opacity.disabled : 1,
        cursor: props.disabled ? "default" : "pointer",
        flexShrink: 0,
      }}
    >
      <View
        style={{
          width: toggleKnobSize,
          height: toggleKnobSize,
          borderRadius: radius.pill,
          backgroundColor: props.checked ? c().buttonInk : c().canvas,
          transform: [
            {
              translateX: props.checked
                ? toggleKnobOffsetOn - toggleKnobOffsetOff
                : 0,
            },
          ],
        }}
      />
    </View>
  );
}

/**
 * Status pill badge matching v73 `.pill` (`green` | `warning` | `red` | `muted`).
 */
export function SetPill(props: {
  label: string;
  tone?: "green" | "warning" | "red" | "muted";
  mono?: boolean;
}) {
  const c = colors();
  const tone = () => props.tone ?? "muted";
  const bg = () => {
    switch (tone()) {
      case "green":
        return c().greenFill;
      case "warning":
        return c().warningFill;
      case "red":
        return c().redFill;
      default:
        return c().selected;
    }
  };
  const fg = () => {
    switch (tone()) {
      case "green":
        return "green" as const;
      case "warning":
        return "warning" as const;
      case "red":
        return "red" as const;
      default:
        return "mutedInk" as const;
    }
  };
  return (
    <View
      style={{
        paddingVertical: space[2],
        paddingHorizontal: pillPadX,
        borderRadius: radius.sm,
        backgroundColor: bg(),
        flexShrink: 0,
      }}
    >
      <NextText
        variant="caption"
        tone={fg()}
        mono={props.mono}
        weight={weight.medium}
      >
        {props.label}
      </NextText>
    </View>
  );
}

/**
 * Swiss tonal button: `primary` | `secondary` | `danger` | `quiet`.
 */
export function SetButton(props: {
  label: string;
  tone?: "primary" | "secondary" | "danger" | "quiet";
  icon?: KubaiIconName;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
  style?: ViewStyle;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const tone = () => props.tone ?? "secondary";
  const bg = () => {
    switch (tone()) {
      case "primary":
        return c().button;
      case "danger":
        return c().redFill;
      case "quiet":
        return "transparent";
      default:
        return el().card;
    }
  };
  const textTone = () => {
    switch (tone()) {
      case "primary":
        return "buttonInk" as const;
      case "danger":
        return "red" as const;
      case "quiet":
        return "mutedInk" as const;
      default:
        return "ink" as const;
    }
  };
  const boxShadow = () => {
    if (tone() === "primary") return [...el().shadow.primary];
    if (tone() === "secondary") return [...el().shadow.btn];
    return undefined;
  };

  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      onPress={() => {
        if (!props.disabled) props.onPress();
      }}
      hoverStyle={
        props.disabled
          ? undefined
          : {
              backgroundColor:
                tone() === "primary"
                  ? c().button
                  : tone() === "danger"
                    ? c().redFill
                    : el().cardHover,
              opacity: tone() === "primary" ? opacity.hover : 1,
            }
      }
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        gap: space[4],
        height: control.md,
        paddingHorizontal: space[12],
        borderRadius: radius.md,
        backgroundColor: bg(),
        ...(tone() === "secondary" && el().isDark
          ? { borderWidth: border.hair, borderColor: el().cardBorder }
          : {}),
        boxShadow: boxShadow(),
        opacity: props.disabled ? opacity.disabled : 1,
        cursor: props.disabled ? "default" : "pointer",
        flexShrink: 0,
        ...props.style,
      }}
    >
      <If when={props.icon}>{(name) => <KubaiIcon name={name()} sm />}</If>
      <NextText
        variant="small"
        tone={textTone()}
        weight={tone() === "primary" ? weight.strong : weight.medium}
        lines={1}
      >
        {props.label}
      </NextText>
    </View>
  );
}

/**
 * Icon-only square action button (e.g. edit pencil, delete close).
 */
export function SetIconButton(props: {
  icon: KubaiIconName;
  label: string;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const c = colors();
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      onPress={() => {
        if (!props.disabled) props.onPress();
      }}
      hoverStyle={
        props.disabled ? undefined : { backgroundColor: c().selected }
      }
      focusVisibleStyle={focusRing(c())}
      style={{
        width: control.md,
        height: control.md,
        borderRadius: radius.md,
        alignItems: "center",
        justifyContent: "center",
        opacity: props.disabled ? opacity.disabled : 1,
        cursor: props.disabled ? "default" : "pointer",
        flexShrink: 0,
      }}
    >
      <KubaiIcon name={props.icon} sm />
    </View>
  );
}

/**
 * Single-line or multi-line input styled for Settings forms and modals.
 */
export function SetInput(props: {
  value: string;
  placeholder?: string;
  label: string;
  mono?: boolean;
  masked?: boolean;
  multiline?: boolean;
  readonly?: boolean;
  invalid?: boolean;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  onBlur?: () => void;
  testID?: string;
  style?: ViewStyle;
}) {
  const c = colors();
  const type = textFaces();
  const fonts = Fonts();
  const font = () => (props.mono ? monoFontFamily(fonts()) : undefined);

  return (
    <Input
      testID={props.testID}
      accessibilityLabel={props.label}
      value={props.value}
      placeholder={props.placeholder}
      masked={props.masked}
      multiline={props.multiline}
      readonly={props.readonly}
      submitBehavior={props.multiline ? "newline" : undefined}
      onChange={({ value }) => props.onChange(value)}
      onSubmit={props.onSubmit}
      onBlur={props.onBlur}
      focusStyle={{ borderColor: props.invalid ? c().red : c().strong }}
      style={{
        ...textStyle(type("small")),
        ...(font() ? { fontFamily: font() } : {}),
        color: c().ink,
        backgroundColor: nextElevation(c()).isDark
          ? nextElevation(c()).input
          : c().canvas,
        borderWidth: border.hair,
        borderColor: props.invalid ? c().red : c().border,
        borderRadius: radius.md,
        paddingHorizontal: space[12],
        ...(props.multiline
          ? {
              minHeight: formTextareaMinHeight,
              paddingVertical: space[8],
            }
          : {
              height: formInputHeight,
            }),
        ...props.style,
      }}
    />
  );
}

/**
 * Inline dropdown selector matching `.set-select`: opens a clean popover list of options.
 */
export function SetSelect<T extends string>(props: {
  label: string;
  value: T;
  options: readonly {
    value: T;
    label: string;
    badge?: string;
    disabled?: boolean;
  }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  fullWidth?: boolean;
  testID?: string;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const open = signal(false);
  const currentLabel = () =>
    props.options.find((opt) => opt.value === props.value)?.label ??
    props.value;

  return (
    <View
      style={{
        position: "relative",
        ...(props.fullWidth ? { width: "100%" } : { minWidth: selectMinWidth }),
      }}
    >
      <View
        testID={props.testID}
        role="button"
        accessibilityLabel={props.label}
        accessibilityState={{ expanded: open(), disabled: props.disabled }}
        onPress={() => {
          if (!props.disabled) open.set(!open());
        }}
        hoverStyle={
          props.disabled ? undefined : { backgroundColor: el().cardHover }
        }
        focusVisibleStyle={focusRing(c())}
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          height: control.md,
          paddingHorizontal: space[12],
          borderRadius: radius.md,
          ...el().cardStyle,
          opacity: props.disabled ? opacity.disabled : 1,
          cursor: props.disabled ? "default" : "pointer",
        }}
      >
        <NextText variant="small" lines={1} style={{ flex: 1, minWidth: 0 }}>
          {currentLabel()}
        </NextText>
        <KubaiIcon name="down" sm />
      </View>

      <If when={open()}>
        <View
          style={{
            marginTop: space[4],
            ...el().popoverStyle,
            borderRadius: radius.md,
            borderWidth: border.hair,
            borderColor: el().isDark ? el().popoverBorder : c().border,
            padding: space[4],
            gap: space[2],
            zIndex: layer.sticky,
          }}
        >
          <Each of={[...props.options]} key={(item) => item.value}>
            {(opt) => (
              <View
                role="button"
                accessibilityLabel={opt().label}
                accessibilityState={{
                  selected: opt().value === props.value,
                  disabled: opt().disabled,
                }}
                onPress={() => {
                  if (opt().disabled) return;
                  props.onChange(opt().value);
                  open.set(false);
                }}
                hoverStyle={
                  opt().disabled
                    ? undefined
                    : { backgroundColor: el().cardHover }
                }
                style={{
                  ...row,
                  justifyContent: "space-between",
                  gap: space[8],
                  paddingVertical: space[4],
                  paddingHorizontal: space[8],
                  borderRadius: radius.sm,
                  backgroundColor:
                    opt().value === props.value
                      ? el().cardActive
                      : "transparent",
                  opacity: opt().disabled ? opacity.disabled : 1,
                  cursor: opt().disabled ? "default" : "pointer",
                }}
              >
                <View style={{ ...row, gap: space[4], flex: 1, minWidth: 0 }}>
                  <NextText
                    variant="small"
                    weight={
                      opt().value === props.value
                        ? weight.strong
                        : weight.regular
                    }
                    lines={1}
                    style={{ flexShrink: 1, minWidth: 0 }}
                  >
                    {opt().label}
                  </NextText>
                  <If when={opt().badge}>
                    {(badge) => (
                      <NextText variant="small" tone="muted" lines={1}>
                        {badge()}
                      </NextText>
                    )}
                  </If>
                </View>
                <If when={opt().value === props.value}>
                  <KubaiIcon name="check" sm />
                </If>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

/**
 * Form field wrapper for CRUD modals: label + control + optional hint/error.
 */
export function SetFormField(props: {
  label: string;
  trailing?: JSX.Element;
  hint?: string;
  error?: string;
  children?: JSX.Element;
  style?: ViewStyle;
}) {
  return (
    <View style={{ gap: space[4], ...props.style }}>
      <View style={{ ...row, justifyContent: "space-between", gap: space[8] }}>
        <NextText variant="small" tone="mutedInk" weight={weight.strong}>
          {props.label}
        </NextText>
        {props.trailing}
      </View>
      {props.children}
      <If when={props.error}>
        {(err) => (
          <NextText variant="caption" tone="red">
            {err()}
          </NextText>
        )}
      </If>
      <If when={!props.error && props.hint}>
        {(hint) => (
          <NextText variant="caption" tone="muted">
            {hint()}
          </NextText>
        )}
      </If>
    </View>
  );
}

/**
 * Status banner inside modals (test connection result / save error).
 */
export function SetStatusBanner(props: {
  tone: "green" | "warning" | "red" | "muted";
  text: string;
  detail?: string;
}) {
  const c = colors();
  const bg = () => {
    switch (props.tone) {
      case "green":
        return c().greenFill;
      case "warning":
        return c().warningFill;
      case "red":
        return c().redFill;
      default:
        return nextElevation(c()).recessed;
    }
  };
  const fg = () => {
    switch (props.tone) {
      case "green":
        return "green" as const;
      case "warning":
        return "warning" as const;
      case "red":
        return "red" as const;
      default:
        return "mutedInk" as const;
    }
  };
  return (
    <View
      style={{
        backgroundColor: bg(),
        borderRadius: radius.md,
        paddingVertical: space[8],
        paddingHorizontal: space[12],
        gap: space[2],
      }}
    >
      <NextText variant="small" tone={fg()} weight={weight.medium}>
        {props.text}
      </NextText>
      <If when={props.detail}>
        {(detail) => (
          <NextText variant="caption" tone="muted">
            {detail()}
          </NextText>
        )}
      </If>
    </View>
  );
}
