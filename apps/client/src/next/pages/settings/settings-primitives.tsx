import type { InputStyle, JSX, ViewRef, ViewStyle } from "nsh";
import type { light, TextFace } from "../../../shared/theme";
import type { NextStatusBannerTone } from "../../ui";
import type { KubaiIconName } from "../../ui/kubai-icon";
import type { NextSelectOption } from "../../ui/select";
import {
  cleanup,
  context,
  createMotion,
  effect,
  reduceMotion,
  View,
} from "nsh";
import { createParts } from "nsh-ui-sdk";
import { switchControl } from "nsh-ui-sdk/primitives";
import { Input } from "nsh/base";
import { fromHeldKey } from "../../../shared/key-repeat";
import { switchTransition } from "../../../shared/motion";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  monoFontFamily,
  nextElevation,
  nextMonoFont,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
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
  NextStatusBanner,
  NextText,
} from "../../ui";

// design-value: 5px card top/bottom padding + 7px row padding = 12px outer card breathing room
const setCardPadY = 5;
// design-value: 7px top + 7px bottom per SetRow = 14px row-to-row proximity spacing without 1px dividers
const setRowPadY = 7;
/** The least room for a row's text beside its controls; with less, the controls go under it. */
const setTextMinWidth = 128;
// design-value: concept v73 .toggle is 34x20px pill with 16px knob
const toggleWidth = 34;
const toggleHeight = 20;
const toggleKnobSize = 16;
const toggleKnobOffsetOn = 16;
const toggleKnobOffsetOff = 2;
// design-value: concept v73 .form-input is 32px, .form-textarea minHeight is 76px
const formInputHeight = 32;
const formTextareaMinHeight = 76;
const pillPadX = 6;
const progressSweepWidth = 72;
const progressTrackTravel = 240;
const progressSweepDurationMs = 1400;

export interface SettingsHighlightController {
  highlightedRowId: () => string | undefined;
  registerRow: (rowId: string, ref: ViewRef | undefined) => void;
}

export const SettingsHighlightContext = context<
  SettingsHighlightController | undefined
>(undefined);

/**
 * Grouped settings section: quiet uppercase/medium header + tonal `surface` card.
 */
export function SetSection(props: {
  title: string;
  trailing?: JSX.Element;
  children?: JSX.Element;
  searchRowId?: string;
  testID?: string;
}) {
  const c = colors();
  const highlight = SettingsHighlightContext();
  const isHighlighted = () =>
    Boolean(
      props.searchRowId && highlight?.highlightedRowId() === props.searchRowId,
    );

  cleanup(() => {
    if (props.searchRowId) highlight?.registerRow(props.searchRowId, undefined);
  });

  return (
    <View
      testID={props.testID}
      ref={
        props.searchRowId
          ? (node) => highlight?.registerRow(props.searchRowId!, node)
          : undefined
      }
      style={{ gap: space[8], position: "relative" }}
    >
      <If
        when={
          isHighlighted() && props.searchRowId ? props.searchRowId : undefined
        }
      >
        {(rowId) => (
          <View
            testID={`next-settings-highlight-${rowId()}`}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              bottom: 0,
              width: space[2],
              backgroundColor: c().blue,
              zIndex: 1,
            }}
          />
        )}
      </If>
      <View
        style={{
          ...row,
          flexWrap: "wrap",
          justifyContent: "space-between",
          paddingHorizontal: space[2],
          gap: space[8],
        }}
      >
        <NextText
          variant="small"
          tone="mutedInk"
          weight={weight.strong}
          tabular
        >
          {props.title}
        </NextText>
        {props.trailing}
      </View>
      <View
        style={{
          ...nextElevation(c()).surfaceStyle,
          ...(isHighlighted() ? { backgroundColor: c().blueFill } : {}),
          borderRadius: radius.lg,
          paddingVertical: setCardPadY,
          overflow: "hidden",
        }}
      >
        {props.children}
      </View>
    </View>
  );
}

/**
 * Single row inside a `SetSection` card using proximity spacing (`2px` label-to-description,
 * `14px` row-to-row) instead of intra-group horizontal dividers.
 * `divider` is kept for API compatibility with existing callers.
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
  accessibilityLabel?: string;
  accessibilityState?: { expanded?: boolean; disabled?: boolean };
  searchRowId?: string;
  testID?: string;
  style?: ViewStyle;
}) {
  const c = colors();
  const highlight = SettingsHighlightContext();
  const isHighlighted = () =>
    Boolean(
      props.searchRowId && highlight?.highlightedRowId() === props.searchRowId,
    );

  cleanup(() => {
    if (props.searchRowId) highlight?.registerRow(props.searchRowId, undefined);
  });

  return (
    <View
      testID={props.testID}
      ref={
        props.searchRowId
          ? (node) => highlight?.registerRow(props.searchRowId!, node)
          : undefined
      }
      role={props.onPress ? "button" : undefined}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={props.accessibilityState}
      activeStyle={
        props.onPress && !props.accessibilityState?.disabled
          ? { opacity: opacity.hover }
          : undefined
      }
      onPress={props.onPress}
      hoverStyle={props.onPress ? { backgroundColor: c().selected } : undefined}
      focusVisibleStyle={props.onPress ? focusRing(c()) : undefined}
      style={{
        ...row,
        flexWrap: "wrap",
        alignContent: "center",
        justifyContent: "space-between",
        gap: space[16],
        paddingHorizontal: space[16],
        paddingVertical: setRowPadY,
        position: "relative",
        ...(isHighlighted() ? { backgroundColor: c().blueFill } : {}),
        cursor: props.onPress ? "pointer" : undefined,
        ...props.style,
      }}
    >
      <If
        when={
          isHighlighted() && props.searchRowId ? props.searchRowId : undefined
        }
      >
        {(rowId) => (
          <View
            testID={`next-settings-highlight-${rowId()}`}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              bottom: 0,
              width: space[2],
              backgroundColor: c().blue,
            }}
          />
        )}
      </If>
      <If when={props.leading}>{props.leading}</If>
      <If
        when={props.children}
        else={
          <View
            style={{
              flexGrow: 1,
              flexShrink: 1,
              flexBasis: setTextMinWidth,
              minWidth: 0,
              gap: space[2],
            }}
          >
            <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
              <If when={props.title}>
                {(title) => (
                  <NextText
                    variant="body"
                    weight={weight.medium}
                    lines={2}
                    style={{
                      flexShrink: 1,
                      minWidth: 0,
                      paddingRight: props.titleBadge ? space[4] : 0,
                    }}
                  >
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
  title?: string;
  description: string;
  action?: JSX.Element;
  searchRowId?: string;
}) {
  const c = colors();
  const highlight = SettingsHighlightContext();
  const isHighlighted = () =>
    Boolean(
      props.searchRowId && highlight?.highlightedRowId() === props.searchRowId,
    );

  cleanup(() => {
    if (props.searchRowId) highlight?.registerRow(props.searchRowId, undefined);
  });

  return (
    <View
      ref={
        props.searchRowId
          ? (node) => highlight?.registerRow(props.searchRowId!, node)
          : undefined
      }
      style={{
        ...row,
        flexWrap: "wrap",
        justifyContent: "space-between",
        gap: space[16],
        position: "relative",
        borderRadius: radius.md,
        ...(isHighlighted()
          ? {
              backgroundColor: c().blueFill,
              paddingHorizontal: space[8],
              paddingVertical: space[4],
            }
          : {}),
      }}
    >
      <If
        when={
          isHighlighted() && props.searchRowId ? props.searchRowId : undefined
        }
      >
        {(rowId) => (
          <View
            testID={`next-settings-highlight-${rowId()}`}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              bottom: 0,
              width: space[2],
              backgroundColor: c().blue,
            }}
          />
        )}
      </If>
      <View
        style={{
          flexGrow: 1,
          flexShrink: 1,
          flexBasis: setTextMinWidth,
          minWidth: 0,
          gap: space[4],
        }}
      >
        <If when={props.title}>
          {(title) => (
            <NextText variant="title" weight={weight.strong} tracking="tight">
              {title()}
            </NextText>
          )}
        </If>
        <NextText variant="small" tone="muted">
          {props.description}
        </NextText>
      </View>
      <If when={props.action}>
        <View style={{ flexShrink: 0 }}>{props.action}</View>
      </If>
    </View>
  );
}

const SwitchParts = createParts(switchControl);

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
    <SwitchParts.Root
      testID={props.testID}
      accessibilityLabel={props.label}
      checked={props.checked}
      disabled={props.disabled}
      onCheckedChange={(next, details) => {
        if (!fromHeldKey(details)) props.onChange(next);
      }}
      activeStyle={props.disabled ? undefined : { opacity: opacity.hover }}
      focusVisibleStyle={focusRing(c())}
      style={{
        width: toggleWidth,
        height: toggleHeight,
        borderRadius: radius.pill,
        backgroundColor: props.checked ? c().button : c().border,
        ...switchTransition("background-color"),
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
          ...switchTransition("transform"),
        }}
      />
    </SwitchParts.Root>
  );
}

/**
 * Status pill badge matching v73 `.pill` (`blue` | `green` | `warning` | `red` | `muted`).
 */
export function SetPill(props: {
  label: string;
  tone?: "blue" | "green" | "warning" | "red" | "muted";
  mono?: boolean;
  tabular?: boolean;
  busy?: boolean;
  testID?: string;
}) {
  const c = colors();
  const tone = () => props.tone ?? "muted";
  const bg = () => {
    switch (tone()) {
      case "blue":
        return c().blueFill;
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
      case "blue":
        return "blue" as const;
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
      testID={props.testID}
      style={{
        ...row,
        gap: space[4],
        paddingVertical: space[2],
        paddingHorizontal: pillPadX,
        borderRadius: radius.sm,
        backgroundColor: bg(),
        flexShrink: 0,
      }}
    >
      <If when={props.busy}>
        <NextSpinner size={icon.sm} tone={fg()} />
      </If>
      <NextText
        variant="caption"
        tone={fg()}
        mono={props.mono}
        tabular={props.tabular ?? true}
        weight={weight.medium}
      >
        {props.label}
      </NextText>
    </View>
  );
}

/**
 * Swiss tonal button: `primary` | `secondary` | `danger` | `quiet`. `size="sm"` is the compact
 * `control.sm` one a `SetFormField` header holds without growing.
 */
export function SetButton(props: {
  label: string;
  accessibilityLabel?: string;
  tone?: "primary" | "secondary" | "danger" | "quiet";
  size?: "md" | "sm";
  icon?: KubaiIconName;
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void;
  testID?: string;
  style?: ViewStyle;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const tone = () => props.tone ?? "secondary";
  const inactive = () => Boolean(props.disabled || props.busy);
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
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{
        disabled: inactive(),
        ...(props.busy ? { busy: true } : {}),
      }}
      activeStyle={
        inactive()
          ? undefined
          : { opacity: tone() === "primary" ? opacity.muted : opacity.hover }
      }
      onPress={() => {
        if (!inactive()) props.onPress();
      }}
      hoverStyle={
        inactive()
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
        height: props.size === "sm" ? control.sm : control.md,
        paddingHorizontal: props.size === "sm" ? space[8] : space[12],
        borderRadius: radius.md,
        backgroundColor: bg(),
        ...(tone() === "secondary" && el().isDark
          ? { borderWidth: border.hair, borderColor: el().cardBorder }
          : {}),
        boxShadow: boxShadow(),
        opacity: props.disabled && !props.busy ? opacity.disabled : 1,
        cursor: inactive() ? "default" : "pointer",
        flexShrink: 0,
        ...props.style,
      }}
    >
      <If when={props.icon !== undefined}>
        <If
          when={props.busy}
          else={
            <KubaiIcon
              name={props.icon!}
              sm
              tone={
                tone() === "primary"
                  ? "buttonInk"
                  : tone() === "danger"
                    ? "red"
                    : undefined
              }
            />
          }
        >
          <NextSpinner
            size={icon.sm}
            tone={textTone()}
            testID={props.testID ? `${props.testID}-spinner` : undefined}
          />
        </If>
      </If>
      <NextText
        variant="small"
        tone={textTone()}
        weight={tone() === "primary" ? weight.strong : weight.medium}
        lines={1}
        style={
          props.busy && props.icon === undefined ? { opacity: 0 } : undefined
        }
      >
        {props.label}
      </NextText>
      <If when={props.busy && props.icon === undefined}>
        <View
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <NextSpinner
            size={icon.sm}
            tone={textTone()}
            testID={props.testID ? `${props.testID}-spinner` : undefined}
          />
        </View>
      </If>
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
      activeStyle={props.disabled ? undefined : { opacity: opacity.hover }}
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
 * Pure style builder for `SetInput`, keeping text, placeholder, and caret colors reactive.
 */
export function setInputStyle(options: {
  c: typeof light;
  face: TextFace;
  font?: string;
  invalid?: boolean;
  multiline?: boolean;
  style?: InputStyle;
}): InputStyle {
  return {
    ...textStyle(options.face),
    ...(options.font ? { fontFamily: options.font } : {}),
    color: options.c.ink,
    placeholderColor: options.c.faint,
    caretColor: options.c.ink,
    backgroundColor: nextElevation(options.c).isDark
      ? nextElevation(options.c).input
      : options.c.canvas,
    borderWidth: border.hair,
    borderColor: options.invalid ? options.c.red : options.c.border,
    borderRadius: radius.md,
    paddingHorizontal: space[12],
    ...(options.multiline
      ? {
          minHeight: formTextareaMinHeight,
          paddingVertical: space[8],
        }
      : {
          height: formInputHeight,
        }),
    ...options.style,
  };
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
  /** For the one field a press just opened: what is typed next goes into it. */
  autoFocus?: boolean;
  testID?: string;
  style?: InputStyle;
}) {
  const c = colors();
  const type = textFaces();
  const fonts = Fonts();
  const font = () =>
    props.mono
      ? monoFontFamily(fonts(), nextMonoFont)
      : fontFamily(fonts().interface, nextSansFont);

  return (
    <Input
      testID={props.testID}
      accessibilityLabel={props.label}
      value={props.value}
      placeholder={props.placeholder}
      masked={props.masked}
      multiline={props.multiline}
      readonly={props.readonly}
      autoFocus={props.autoFocus}
      submitBehavior={
        props.multiline ? "newline" : props.onSubmit ? "submit" : undefined
      }
      onChange={({ value }) => props.onChange(value)}
      onSubmit={props.onSubmit}
      onBlur={props.onBlur}
      focusStyle={{ borderColor: props.invalid ? c().red : c().strong }}
      style={setInputStyle({
        c: c(),
        face: type("small"),
        font: font(),
        invalid: props.invalid,
        multiline: props.multiline,
        style: props.style,
      })}
    />
  );
}

/**
 * Inline dropdown selector matching `.set-select`: opens a clean popover list of options.
 */
export function SetSelect<T extends string>(props: {
  label: string;
  value: T;
  options: readonly NextSelectOption<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  disabled?: boolean;
  busy?: boolean;
  fullWidth?: boolean;
  wrapOptions?: boolean;
  freezeOrderWhileOpen?: boolean;
  testID?: string;
}) {
  return <NextSelect {...props} />;
}

/**
 * Form field wrapper for CRUD modals: label + control + optional hint/error.
 *
 * The header (label + `trailing`) is at least `control.sm` tall, so fields side by side keep their
 * controls on one line whether or not one has a compact (`size="sm"`) trailing button, and that
 * button coming or going moves nothing.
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
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          minHeight: control.sm,
        }}
      >
        <NextText
          variant="small"
          tone="mutedInk"
          weight={weight.strong}
          style={{ flexShrink: 1, minWidth: 0 }}
        >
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
 * A caption line under a row of form fields that keeps its height whether it shows a hint, an
 * error or nothing: one caption line, the text cut to it. A message appearing or going away never
 * moves the fields around it, and fields side by side keep one control line.
 */
export function SetFormMessage(props: {
  text?: string;
  tone?: "muted" | "red";
  testID?: string;
}) {
  const type = textFaces();
  return (
    <View
      testID={props.testID}
      style={{ height: type("caption").line, justifyContent: "center" }}
    >
      <If when={props.text}>
        {(text) => (
          <NextText variant="caption" tone={props.tone ?? "muted"} lines={1}>
            {text()}
          </NextText>
        )}
      </If>
    </View>
  );
}

function mapSetBannerTone(
  tone: "green" | "warning" | "red" | "muted",
): NextStatusBannerTone {
  switch (tone) {
    case "green":
      return "success";
    case "warning":
      return "warning";
    case "red":
      return "danger";
    default:
      return "neutral";
  }
}

/**
 * Status banner inside modals and sections.
 */
export function SetStatusBanner(props: {
  tone: "green" | "warning" | "red" | "muted";
  text: string;
  detail?: string;
  testID?: string;
}) {
  const neutralLead = props.tone === "green" || props.tone === "muted";
  return (
    <NextStatusBanner
      testID={props.testID}
      tone={mapSetBannerTone(props.tone)}
      indicator={neutralLead ? "dot" : "icon"}
      leadNeutral={neutralLead}
      title={props.detail ? props.text : undefined}
      message={props.detail ? undefined : props.text}
      detail={props.detail}
    />
  );
}

/**
 * Tonal linear progress bar supporting determinate (0–100%) and indeterminate states.
 */
export function SetProgressBar(props: {
  percent?: number;
  label: string;
  tone?: "blue" | "green" | "warning" | "red";
  testID?: string;
}) {
  const c = colors();
  const sweep = createMotion();
  const clamped = () =>
    props.percent === undefined
      ? undefined
      : Math.max(0, Math.min(100, Math.round(props.percent)));
  const fillColor = () => {
    switch (props.tone) {
      case "green":
        return c().green;
      case "warning":
        return c().warning;
      case "red":
        return c().red;
      default:
        return c().blue;
    }
  };

  effect(() => {
    if (clamped() !== undefined || reduceMotion()) {
      sweep.stop();
      sweep.reset();
      return;
    }
    void sweep.play({
      keyframes: {
        translateX: [-progressSweepWidth, progressTrackTravel],
      },
      duration: progressSweepDurationMs,
      easing: "easeInOut",
      iterations: "infinite",
    });
  });
  cleanup(() => sweep.stop());

  return (
    <View
      testID={props.testID}
      role="progressbar"
      accessibilityLabel={props.label}
      accessibilityValue={
        clamped() === undefined
          ? undefined
          : { min: 0, max: 100, now: clamped()! }
      }
      style={{
        width: "100%",
        height: space[4],
        borderRadius: radius.pill,
        backgroundColor: c().border,
        overflow: "hidden",
      }}
    >
      <If
        when={clamped() !== undefined}
        else={
          <View
            style={{
              height: space[4],
              width: reduceMotion() ? "100%" : progressSweepWidth,
              borderRadius: radius.pill,
              backgroundColor: fillColor(),
              opacity: reduceMotion() ? opacity.muted : 1,
              ...(reduceMotion() ? {} : sweep.style),
            }}
          />
        }
      >
        <View
          style={{
            height: space[4],
            width: `${clamped() ?? 0}%`,
            borderRadius: radius.pill,
            backgroundColor: fillColor(),
          }}
        />
      </If>
    </View>
  );
}
