import type { JSX, TextStyle } from "nsh";
import type { IconName } from "../components/icons";
import type { light, TextVariant } from "../components/theme";
import { cleanup, computed, effect, Image, Text, View } from "nsh";
import { iconPaths } from "../components/icons";
import {
  colors,
  densityDefaults,
  fontFamily,
  Fonts,
  monoFontFamily,
  textFaces,
} from "../components/theme";
import { icon, opacity, space, tracking, weight } from "../components/tokens";
import {
  resolveTextUserSelect,
  TextSelectable,
  TextSelectableProbe,
} from "../shared/text-selectable";

/** Marks descendant `Label` / `Caption` text as interactive chrome (`selectable={false}`). */
export function ChromeText(props: { children?: JSX.Element }) {
  return (
    <TextSelectable.Provider value={false}>
      {props.children}
    </TextSelectable.Provider>
  );
}

export function Label(props: {
  children?: JSX.Element | string | number;
  /** The text's role in the type scale; the density's (`body` in regular) by default. */
  variant?: TextVariant;
  tone?: keyof typeof light;
  weight?: number;
  /** Use the client's monospace font stack (codes, shortcuts, paths). */
  mono?: boolean;
  /** Align digits to fixed tabular width so live counters/timers never jitter. */
  tabular?: boolean;
  /** Letter spacing, in em of the role's size: `caps` with uppercase, `tight` for display text. */
  tracking?: keyof typeof tracking;
  lines?: number;
  selectable?: boolean;
  testID?: string;
  style?: TextStyle;
}) {
  const color = colors();
  const fonts = Fonts();
  const type = textFaces();
  const density = densityDefaults();
  const inherited = TextSelectable();
  const probe = TextSelectableProbe();
  const face = () => type(props.variant ?? density().text);
  const userSelect = () =>
    resolveTextUserSelect(props.selectable, inherited, props.style?.userSelect);
  const probeChildren = probe ? computed(() => props.children) : undefined;
  if (probe && probeChildren) {
    const key = Symbol("label-probe");
    effect(() => {
      const value = userSelect();
      const raw = probeChildren();
      probe.upsert({
        key,
        testID: props.testID,
        text:
          typeof raw === "string" || typeof raw === "number" ? String(raw) : "",
        selectable: value === "text",
        userSelect: value,
      });
    });
    cleanup(() => probe.remove(key));
  }
  return (
    <Text
      testID={props.testID}
      style={{
        fontFamily: props.mono
          ? monoFontFamily(fonts())
          : fontFamily(fonts().interface),
        fontSize: face().size,
        lineHeight: face().line,
        fontWeight: props.weight ?? weight.regular,
        color: color()[props.tone ?? "ink"],
        numberOfLines: props.lines,
        ...(props.tabular ? { fontVariant: ["tabular-nums"] } : {}),
        ...(props.tracking
          ? { letterSpacing: tracking[props.tracking] * face().size }
          : {}),
        ...props.style,
        userSelect: userSelect(),
      }}
    >
      {probeChildren ? probeChildren() : props.children}
    </Text>
  );
}

export function Icon(props: {
  name: IconName;
  size?: number;
  tone?: keyof typeof light;
  /** When omitted, the icon is decorative and hidden from assistive technologies. */
  accessibilityLabel?: string;
  testID?: string;
}) {
  const color = colors();
  const density = densityDefaults();
  const size = () => props.size ?? density().icon;
  const src = () =>
    `data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><path fill="${
        color()[props.tone ?? "ink"]
      }" d="${iconPaths[props.name]}"/></svg>`,
    )}`;
  return (
    <Image
      testID={props.testID}
      src={src()}
      fadeDuration={0}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityElementsHidden={!props.accessibilityLabel}
      style={{
        width: size(),
        height: size(),
        flexShrink: 0,
      }}
    />
  );
}

export function Caption(props: {
  text: string;
  tone?: keyof typeof light;
  mono?: boolean;
  selectable?: boolean;
  testID?: string;
  style?: TextStyle;
}) {
  return (
    <Label
      variant="caption"
      tone={props.tone ?? "muted"}
      mono={props.mono}
      selectable={props.selectable}
      testID={props.testID}
      tracking="caps"
      style={{ textTransform: "uppercase", ...props.style }}
    >
      {props.text}
    </Label>
  );
}

/** The 14px foreground caret at 45% in a 16px slot that ends phone list rows. */
export function RowChevron() {
  return (
    <View
      accessibilityElementsHidden
      style={{ width: space[16], alignItems: "center", flexShrink: 0 }}
    >
      <View style={{ opacity: opacity.disabled }}>
        <Icon name="right" size={icon.md} />
      </View>
    </View>
  );
}
