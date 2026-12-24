import type { ViewStyle } from "nsh";
import type { TextVariant } from "../components/theme";
import { pickerTarget } from "../components/element-picker";
import { canHover } from "../components/menu";
import { colors, focusRing, row } from "../components/theme";
import { border, opacity, space, weight } from "../components/tokens";
import { choiceKey } from "../shared/choice-key";
import { createTabSelection, TabParts } from "../shared/tab-selection";
import { ChromeText, Label } from "./text";

interface TabOption<T extends string = string> {
  value: T;
  label: string;
  count?: number;
  disabled?: boolean;
}

/**
 * Underline or vertical sidebar tablist backed by `nsh-ui-sdk/primitives` (`tabs`) (single tab-stop,
 * Arrow/Home/End keyboard navigation, focus-visible ring, `role="tablist"` + `role="tab"`).
 */
export function Tabs<T extends string>(props: {
  options: readonly TabOption<T>[];
  value: T;
  variant?: "underline" | "sidebar";
  /** Tabs stretched across the bar (phone underline layout): equal widths, or with `"byLabel"`
   * each as wide as its label plus an equal share of what is left, for labels of very different
   * lengths. */
  stretch?: boolean | "byLabel";
  labelVariant?: TextVariant;
  boldActive?: boolean;
  style?: ViewStyle;
  onChange: (value: T) => void;
}) {
  const c = colors();
  const sidebar = () => props.variant === "sidebar";
  const picker = pickerTarget("Tabs", "apps/client/src/ui/tabs.tsx", {
    touch: false,
  });
  const selection = createTabSelection<T>({
    value: () => props.value,
    options: () => props.options,
    onChange: (value) => props.onChange(value),
  });
  return (
    <TabParts.Root
      {...picker}
      role="tablist"
      value={selection.value()}
      orientation={sidebar() ? "vertical" : "horizontal"}
      onValueChange={selection.onValueChange}
      style={
        sidebar()
          ? {
              flexDirection: "column",
              padding: space[8],
              gap: space[2],
              flexShrink: 0,
              borderRightWidth: 1,
              borderColor: c().border,
              ...props.style,
            }
          : {
              ...row,
              alignItems: "stretch",
              height: space[40],
              flexShrink: 0,
              gap: props.stretch ? 0 : space[20],
              paddingHorizontal: props.stretch ? 0 : space[16],
              borderBottomWidth: 1,
              borderColor: c().border,
              ...props.style,
            }
      }
    >
      <ChromeText>
        <Each of={props.options} key={(option) => option.value}>
          {(option, index) => {
            const active = () => props.value === option().value;
            return (
              <TabParts.Tab
                testID=""
                value={choiceKey(option().value)}
                order={index()}
                label={option().label}
                disabled={selection.isDisabled(option())}
                focusable={selection.isTabStop(option().value)}
                onPress={() => props.onChange(option().value)}
                hoverStyle={
                  canHover && sidebar() && !option().disabled
                    ? { backgroundColor: c().selected }
                    : undefined
                }
                activeStyle={
                  option().disabled ? undefined : { opacity: opacity.hover }
                }
                focusVisibleStyle={focusRing(c(), "inset")}
                style={
                  sidebar()
                    ? {
                        ...row,
                        height: space[32],
                        paddingHorizontal: space[12],
                        backgroundColor: active() ? c().selected : c().canvas,
                        cursor: option().disabled ? "default" : "pointer",
                      }
                    : {
                        ...row,
                        gap: space[4],
                        minWidth: 0,
                        ...(props.stretch === "byLabel"
                          ? { flexGrow: 1, justifyContent: "center" }
                          : props.stretch
                            ? { flex: 1, justifyContent: "center" }
                            : {}),
                        borderBottomWidth: border.thick,
                        borderColor: active() ? c().ink : "transparent",
                        cursor: option().disabled ? "default" : "pointer",
                      }
                }
              >
                <Label
                  variant={
                    props.labelVariant ?? (props.stretch ? "small" : undefined)
                  }
                  weight={weight.regular}
                  tone={
                    active()
                      ? "ink"
                      : sidebar() || props.stretch
                        ? "mutedInk"
                        : "muted"
                  }
                  lines={1}
                  style={{ flexShrink: 1, minWidth: 0 }}
                >
                  {option().label}
                </Label>
                <If when={option().count !== undefined}>
                  <Label variant="small" tone="muted" style={{ flexShrink: 0 }}>
                    {option().count}
                  </Label>
                </If>
              </TabParts.Tab>
            );
          }}
        </Each>
      </ChromeText>
    </TabParts.Root>
  );
}

/** One bordered group of choices, backed by `nsh-ui-sdk/primitives` (`tabs`): Board / List / Plan, Overview / Plan. */
export function Segmented<T extends string>(props: {
  options: readonly { value: T; label: string; disabled?: boolean }[];
  value: T;
  height?: number;
  /** The labels' role; `small` by default. */
  labelVariant?: TextVariant;
  /** Draw the chosen label semibold. */
  boldActive?: boolean;
  paddingHorizontal?: number;
  bordered?: boolean;
  /** A lighter chosen state: the selected fill instead of the solid button colour. */
  subtle?: boolean;
  /** The darker outline the tablet header draws. */
  strong?: boolean;
  onChange: (value: T) => void;
}) {
  const c = colors();
  const selection = createTabSelection<T>({
    value: () => props.value,
    options: () => props.options,
    onChange: (value) => props.onChange(value),
  });
  return (
    <TabParts.Root
      role="tablist"
      value={selection.value()}
      onValueChange={selection.onValueChange}
      style={{
        ...row,
        alignItems: "stretch",
        height: props.height ?? space[24],
        borderWidth: props.bordered === false ? 0 : 1,
        borderColor: props.strong ? c().strong : c().border,
        backgroundColor: props.bordered === false ? undefined : c().canvas,
        flexShrink: 0,
      }}
    >
      <ChromeText>
        <Each of={props.options} key={(option) => option.value}>
          {(option, index) => {
            const active = () => props.value === option().value;
            return (
              <TabParts.Tab
                testID=""
                value={choiceKey(option().value)}
                order={index()}
                label={option().label}
                disabled={selection.isDisabled(option())}
                focusable={selection.isTabStop(option().value)}
                onPress={() => props.onChange(option().value)}
                hoverStyle={
                  !canHover || active() || option().disabled
                    ? undefined
                    : { backgroundColor: c().selected }
                }
                activeStyle={
                  option().disabled ? undefined : { opacity: opacity.hover }
                }
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  paddingHorizontal: props.paddingHorizontal ?? space[8],
                  backgroundColor: active()
                    ? props.subtle
                      ? c().canvas
                      : c().button
                    : undefined,
                  cursor: option().disabled ? "default" : "pointer",
                }}
              >
                <Label
                  variant={props.labelVariant ?? "small"}
                  weight={weight.regular}
                  tone={
                    active() ? (props.subtle ? "ink" : "buttonInk") : "muted"
                  }
                >
                  {option().label}
                </Label>
              </TabParts.Tab>
            );
          }}
        </Each>
      </ChromeText>
    </TabParts.Root>
  );
}
