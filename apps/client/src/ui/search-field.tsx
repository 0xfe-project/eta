import type { JSX, PressEvent, TextStyle, ViewRef, ViewStyle } from "nsh";
import { View } from "nsh";
import { createParts } from "nsh-ui-sdk";
import { searchField } from "nsh-ui-sdk/primitives";
import { control, icon, space } from "../components/tokens";
import { uiText } from "../i18n";
import { Button } from "./button";
import { Field } from "./input";
import { Icon } from "./text";

function Passthrough(props: { children?: JSX.Element }) {
  return <>{props.children}</>;
}

function FieldSlot(props: {
  ref?: (ref: ViewRef) => void;
  accessibilityLabel?: string;
  value?: string;
  placeholder?: string;
  compact?: boolean;
  style?: TextStyle;
  submits?: boolean;
  onChange?: (event: { value: string }) => void;
  onSubmit?: (event: { text: string }) => void;
}) {
  return (
    <Field
      inputRef={props.ref}
      label={props.accessibilityLabel!}
      value={props.value!}
      placeholder={props.placeholder}
      compact={props.compact}
      style={props.style}
      onChange={(value) => props.onChange?.({ value })}
      onSubmit={
        props.submits
          ? () => props.onSubmit?.({ text: props.value! })
          : undefined
      }
    />
  );
}

function ClearSlot(props: {
  ref?: (ref: ViewRef) => void;
  accessibilityLabel?: string;
  onPress?: (event: PressEvent) => void;
}) {
  return (
    <Button
      controlRef={props.ref}
      label={props.accessibilityLabel!}
      icon="close"
      iconOnly
      tone="ghost"
      size={control.sm}
      iconSize={icon.sm}
      onPress={(event) => props.onPress?.(event)}
    />
  );
}

const SearchParts = createParts(searchField, {
  root: Passthrough,
  input: FieldSlot,
  clear: ClearSlot,
});

/**
 * Search input with a trailing search glyph that switches to a clear button while non-empty.
 */
export function SearchField(props: {
  label: string;
  placeholder?: string;
  value: string;
  compact?: boolean;
  clearable?: boolean;
  style?: ViewStyle;
  inputStyle?: TextStyle;
  onChange: (value: string) => void;
  onSubmit?: () => void;
}) {
  const showClear = () => props.clearable !== false && props.value.length > 0;
  return (
    <SearchParts.Root
      value={props.value}
      placeholder={props.placeholder ?? props.label}
      onValueChange={(next) => {
        if (next !== props.value) props.onChange(next);
      }}
      onSubmit={() => props.onSubmit?.()}
    >
      <View style={{ position: "relative", minWidth: 0, ...props.style }}>
        <SearchParts.Input
          accessibilityLabel={props.label}
          compact={props.compact}
          submits={props.onSubmit !== undefined}
          style={{
            width: "100%",
            paddingRight: space[24],
            ...props.inputStyle,
          }}
        />
        <View
          style={{
            position: "absolute",
            right: showClear() ? space[2] : space[8],
            top: 0,
            bottom: 0,
            justifyContent: "center",
            pointerEvents: showClear() ? "auto" : "none",
          }}
        >
          <If
            when={showClear()}
            else={<Icon name="search" size={icon.sm} tone="muted" />}
          >
            <SearchParts.Clear accessibilityLabel={uiText("close")} />
          </If>
        </View>
      </View>
    </SearchParts.Root>
  );
}
