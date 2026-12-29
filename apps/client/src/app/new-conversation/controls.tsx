import type { InputRef, JSX, ScrollProps, TextStyle, ViewStyle } from "nsh";
import type { GroupCreation } from "../../shared/new-conversation/group-creation";
import type { light, TextVariant } from "../../shared/theme";
import { signal, View } from "nsh";
import { Input } from "nsh/base";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  grow,
  nextElevation,
  row,
  textFaces,
} from "../../shared/theme";
import {
  border,
  control,
  icon,
  opacity,
  radius,
  space,
  weight,
} from "../../shared/tokens";

export type Glyph =
  | "folder"
  | "new"
  | "clone"
  | "monitor"
  | "right"
  | "back"
  | "check"
  | "close"
  | "pencil"
  | "search"
  | "clock"
  | "home"
  | "eye"
  | "eyeOff";
interface ChoiceProps {
  label: string;
  value: string;
  options: { value: string; label: string; disabled?: boolean }[];
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
}
export interface GroupUI {
  style: "next" | "legacy";
  Label: (props: {
    children?: JSX.Element | string | number;
    variant?: TextVariant;
    weight?: number;
    mono?: boolean;
    lines?: number;
    tone?: keyof typeof light;
    style?: TextStyle;
  }) => JSX.Element;
  Icon: (props: {
    name: Glyph;
    size: number;
    inverted?: boolean;
    accent?: boolean;
  }) => JSX.Element;
  Select: (props: ChoiceProps) => JSX.Element;
  StepScroll: (props: ScrollProps) => JSX.Element;
  Face: (props: { id: string; size: number }) => JSX.Element;
  Filters: (props: {
    filters: GroupCreation["filters"];
    phone: boolean;
  }) => JSX.Element;
}
export interface StepProps {
  group: GroupCreation;
  ui: GroupUI;
  phone: boolean;
}

export const menuMaxWidth = 200;
export const panelWidth = 560;
export const panelHeight = 560;
// design-value: phone sheet fraction aligned with desktop modal breathing room
export const sheetFraction = 0.84;
export const inset = (phone: boolean) => (phone ? space[16] : space[20]);
export const rounding = (ui: GroupUI) =>
  ui.style === "next" ? radius.lg : radius.none;
export const controlRounding = (ui: GroupUI) =>
  ui.style === "next" ? radius.md : radius.none;

/** Skin-faithful input container surface (Next uses cardStyle + focusRing; Legacy uses 1px hairline). */
export function fieldSurface(
  ui: GroupUI,
  c: typeof light,
  focused: boolean,
): ViewStyle {
  if (ui.style === "next") {
    return {
      borderRadius: radius.md,
      ...nextElevation(c).cardStyle,
      ...(focused ? focusRing(c) : {}),
    };
  }
  return {
    borderRadius: radius.none,
    backgroundColor: c.canvas,
    borderWidth: border.hair,
    borderColor: focused ? c.ink : c.border,
  };
}

/** Skin-faithful resting/active tile surface for the 3-way folder source selector. */
export function tileSurface(
  ui: GroupUI,
  c: typeof light,
  active: boolean,
): ViewStyle {
  if (active) {
    return {
      borderRadius: rounding(ui),
      backgroundColor: c.button,
      borderWidth: border.hair,
      borderColor: c.button,
      ...(ui.style === "next"
        ? { boxShadow: [...nextElevation(c).shadow.primary] }
        : {}),
    };
  }
  if (ui.style === "next") {
    return {
      borderRadius: radius.lg,
      ...nextElevation(c).cardStyle,
    };
  }
  return {
    borderRadius: radius.none,
    backgroundColor: c.surface,
    borderWidth: border.hair,
    borderColor: c.border,
  };
}

/** Skin-faithful recessed box for read-only previews (e.g. managed folder path). */
export function recessedSurface(ui: GroupUI, c: typeof light): ViewStyle {
  if (ui.style === "next") {
    return {
      borderRadius: radius.lg,
      ...nextElevation(c).surfaceStyle,
    };
  }
  return {
    borderRadius: radius.none,
    backgroundColor: c.surface,
    borderWidth: border.hair,
    borderColor: c.border,
  };
}

export function Action(props: {
  ui: GroupUI;
  phone: boolean;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  selected?: boolean;
  leading?: Glyph;
  next?: boolean;
  testID?: string;
  hint?: string;
}) {
  const { Label, Icon } = props.ui;
  const c = colors();
  const el = () => nextElevation(c());
  const iconOnly = () => !props.label;
  return (
    <View
      role="button"
      focusable={!props.disabled}
      testID={props.testID}
      accessibilityLabel={props.hint ?? props.label}
      accessibilityState={{
        disabled: !!props.disabled,
        selected: props.selected,
      }}
      onPress={() => {
        if (!props.disabled) props.onPress();
      }}
      focusVisibleStyle={focusRing(c())}
      hoverStyle={
        props.disabled
          ? undefined
          : props.primary
            ? { opacity: opacity.hover }
            : { backgroundColor: c().selectedSoft }
      }
      style={{
        ...row,
        justifyContent: "center",
        gap: iconOnly() ? 0 : space[4],
        width: iconOnly()
          ? props.phone
            ? control.touch
            : control.md
          : undefined,
        height: props.phone
          ? control.touch
          : props.primary
            ? control.lg
            : control.md,
        paddingHorizontal: iconOnly()
          ? 0
          : props.primary
            ? space[12]
            : space[8],
        flexShrink: 0,
        borderRadius: controlRounding(props.ui),
        backgroundColor: props.primary
          ? c().button
          : props.selected
            ? c().selected
            : undefined,
        ...(props.primary && props.ui.style === "next"
          ? { boxShadow: [...el().shadow.primary] }
          : {}),
        opacity: props.disabled ? opacity.disabled : 1,
        cursor: props.disabled ? "default" : "pointer",
      }}
    >
      <If when={props.leading}>
        {(glyph) => (
          <Icon name={glyph()} size={icon.sm} inverted={props.primary} />
        )}
      </If>
      <If when={!iconOnly()}>
        <Label
          variant="small"
          weight={props.primary ? weight.strong : weight.medium}
          tone={props.primary ? "buttonInk" : props.selected ? "ink" : "muted"}
        >
          {props.label}
        </Label>
      </If>
      <If when={props.next}>
        <Icon name="right" size={icon.sm} inverted={props.primary} />
      </If>
    </View>
  );
}

export function Entry(props: {
  ui: GroupUI;
  phone: boolean;
  label: string;
  value: string;
  change: (value: string) => void;
  inputRef?: (input: InputRef) => void;
  testID?: string;
  focus?: boolean;
  search?: boolean;
  placeholder?: string;
  onSubmit?: () => void;
  onBlur?: () => void;
  style?: ViewStyle;
}) {
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();
  const focus = signal(false);
  const { Icon } = props.ui;
  return (
    <View
      style={{
        ...row,
        flexShrink: 0,
        height: props.phone ? control.touch : control.lg,
        paddingHorizontal: space[8],
        gap: space[8],
        // Keep the card shadow's hairline inside scrolling containers.
        margin: props.ui.style === "next" ? space[1] : 0,
        ...fieldSurface(props.ui, c(), focus()),
        ...props.style,
      }}
    >
      <If when={props.search}>
        <Icon name="search" size={icon.sm} />
      </If>
      <Input
        ref={props.inputRef}
        accessibilityLabel={props.label}
        testID={props.testID}
        autoFocus={props.focus}
        autoCapitalize="none"
        autoCorrect={false}
        submitBehavior="submit"
        onFocus={() => focus.set(true)}
        onBlur={() => {
          focus.set(false);
          props.onBlur?.();
        }}
        value={props.value}
        onChange={({ value }) => props.change(value)}
        onSubmit={() => props.onSubmit?.()}
        placeholder={props.placeholder ?? props.label}
        style={{
          ...grow,
          height: "100%",
          fontFamily: fontFamily(fonts().interface),
          fontSize: type(props.phone ? "body" : "small").size,
          color: c().ink,
          placeholderColor: c().faint,
          caretColor: c().ink,
        }}
      />
    </View>
  );
}
