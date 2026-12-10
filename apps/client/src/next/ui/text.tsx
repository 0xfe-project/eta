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

export function NextText(props: {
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
  const face = () => type(props.variant ?? "small");
  const family = () =>
    props.mono
      ? fontFamily(fonts().mono, nextMonoFont)
      : fontFamily(fonts().interface, nextSansFont);
  return (
    <Text
      style={{
        fontFamily: family(),
        fontSize: face().size,
        lineHeight: face().line,
        fontWeight: props.weight ?? weight.regular,
        color: c()[props.tone ?? "ink"],
        numberOfLines: props.lines,
        ...(props.tabular ? { fontVariant: ["tabular-nums"] } : {}),
        ...(props.tracking
          ? { letterSpacing: tracking[props.tracking] * face().size }
          : {}),
        ...props.style,
      }}
    >
      {props.children}
    </Text>
  );
}
