import type { JSX, TextStyle } from "nsh";
import type { light, TextVariant } from "../../shared/theme";
import { Text } from "nsh";
import {
  colors,
  fontFamily,
  Fonts,
  nextMonoFont,
  nextSansFont,
  textFaces,
} from "../../shared/theme";
import { tracking, weight } from "../../shared/tokens";

/** Gentle Colorful strong/bold weight cap for body, labels, and inline emphasis. */
export const NEXT_STRONG_WEIGHT = 550;
/** Gentle Colorful title/heading weight cap (no harsh 700 bold jumps). */
export const NEXT_TITLE_WEIGHT = weight.strong;

const TITLE_VARIANTS = new Set<TextVariant>(["subtitle", "title", "display"]);
// design-value: Colorful large headings (>= 18px) default to tight (-0.02em) tracking
const largeTitleMinSize = 18;

/**
 * Caps Next UI (Colorful) font weights so regular/medium stay intact (`400`/`500`),
 * body/small/caption emphasis tops out at `550`, and titles/headings (`subtitle`,
 * `title`, `display`) top out at `600`.
 */
function nextFontWeight(
  requested: number | undefined,
  variant: TextVariant = "small",
): number {
  const base = requested ?? weight.regular;
  const cap = TITLE_VARIANTS.has(variant)
    ? NEXT_TITLE_WEIGHT
    : NEXT_STRONG_WEIGHT;
  return Math.min(base, cap);
}

export function NextText(props: {
  testID?: string;
  children?: JSX.Element | string | number;
  variant?: TextVariant;
  tone?: keyof typeof light;
  weight?: number;
  mono?: boolean;
  tabular?: boolean;
  tracking?: keyof typeof tracking;
  lines?: number;
  style?: TextStyle;
}) {
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();
  const variant = () => props.variant ?? "small";
  const face = () => type(variant());
  const resolvedSize = () =>
    typeof props.style?.fontSize === "number"
      ? props.style.fontSize
      : face().size;
  const resolvedTracking = () =>
    props.tracking ??
    (resolvedSize() >= largeTitleMinSize ? "tight" : undefined);
  const resolvedTabular = () => props.tabular ?? Boolean(props.mono);
  const family = () =>
    props.mono
      ? fontFamily(fonts().mono, nextMonoFont)
      : fontFamily(fonts().interface, nextSansFont);
  const resolvedWeight = () =>
    nextFontWeight(
      typeof props.style?.fontWeight === "number"
        ? props.style.fontWeight
        : props.weight,
      variant(),
    );
  return (
    <Text
      testID={props.testID}
      style={{
        fontFamily: family(),
        fontSize: face().size,
        lineHeight: face().line,
        color: c()[props.tone ?? "ink"],
        numberOfLines: props.lines,
        ...(resolvedTabular() ? { fontVariant: ["tabular-nums"] } : {}),
        ...(resolvedTracking() && props.style?.letterSpacing === undefined
          ? { letterSpacing: tracking[resolvedTracking()!] * resolvedSize() }
          : {}),
        ...props.style,
        fontWeight: resolvedWeight(),
      }}
    >
      {props.children}
    </Text>
  );
}
