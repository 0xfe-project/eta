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
  row,
  textFaces,
} from "../../shared/theme";
import {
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
  | "search";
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
export const panelWidth = 520;
export const panelHeight = 488;
export const sheetFraction = 0.78;
export const inset = (phone: boolean) => (phone ? space[16] : space[24]);
export const rounding = (ui: GroupUI) =>
  ui.style === "next" ? radius.lg : radius.none;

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
      hoverStyle={props.disabled ? undefined : { opacity: opacity.hover }}
      style={{
        ...row,
        gap: space[4],
        minHeight: props.phone
          ? control.touch
          : props.primary
            ? control.lg + space[4]
            : control.md,
        paddingHorizontal: props.primary ? space[12] : space[2],
        flexShrink: 0,
        borderRadius: rounding(props.ui),
        backgroundColor: props.primary
          ? c().button
          : props.selected
            ? c().selected
            : undefined,
        opacity: props.disabled ? opacity.disabled : 1,
        cursor: props.disabled ? "default" : "pointer",
      }}
    >
      <If when={props.leading}>
        {(glyph) => (
          <Icon name={glyph()} size={icon.md} inverted={props.primary} />
        )}
      </If>
      <Label
        variant="small"
        weight={props.primary ? weight.strong : weight.medium}
        tone={props.primary ? "buttonInk" : "muted"}
      >
        {props.label}
      </Label>
      <If when={props.next}>
        <Icon name="right" size={icon.md} inverted={props.primary} />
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
        height: props.phone ? control.touch : space[40],
        paddingHorizontal: space[12],
        gap: space[8],
        borderRadius: rounding(props.ui),
        borderWidth: 1,
        borderColor: focus() ? c().ink : c().border,
        ...props.style,
      }}
    >
      <If when={props.search}>
        <Icon name="search" size={icon.md} />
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
          fontSize: type("body").size,
          color: c().ink,
          placeholderColor: c().faint,
          caretColor: c().ink,
        }}
      />
    </View>
  );
}
