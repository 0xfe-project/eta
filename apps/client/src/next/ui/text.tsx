import type { JSX, TextStyle } from "nsh";
import type { light, TextVariant } from "../../shared/theme";
import { cleanup, computed, effect, Text } from "nsh";
import {
  resolveTextUserSelect,
  TextSelectable,
  TextSelectableProbe,
} from "../../shared/text-selectable";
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

/** Marks descendant `NextText` as interactive chrome (`selectable={false}`). */
export function NextChromeText(props: { children?: JSX.Element }) {
  return (
    <TextSelectable.Provider value={false}>
      {props.children}
    </TextSelectable.Provider>
  );
}

export function NextText(props: {
  children?: JSX.Element | string | number;
  variant?: TextVariant;
  tone?: keyof typeof light;
  weight?: number;
  mono?: boolean;
  tabular?: boolean;
  tracking?: keyof typeof tracking;
  lines?: number;
  selectable?: boolean;
  testID?: string;
  style?: TextStyle;
}) {
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();
  const inherited = TextSelectable();
  const probe = TextSelectableProbe();
  const variant = () => props.variant ?? "small";
  const face = () => type(variant());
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
  const userSelect = () =>
    resolveTextUserSelect(props.selectable, inherited, props.style?.userSelect);
  const probeChildren = probe ? computed(() => props.children) : undefined;
  if (probe && probeChildren) {
    const key = Symbol("next-text-probe");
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
        fontFamily: family(),
        fontSize: face().size,
        lineHeight: face().line,
        color: c()[props.tone ?? "ink"],
        numberOfLines: props.lines,
        ...(props.tabular ? { fontVariant: ["tabular-nums"] } : {}),
        ...(props.tracking
          ? { letterSpacing: tracking[props.tracking] * face().size }
          : {}),
        ...props.style,
        fontWeight: resolvedWeight(),
        userSelect: userSelect(),
      }}
    >
      {probeChildren ? probeChildren() : props.children}
    </Text>
  );
}
