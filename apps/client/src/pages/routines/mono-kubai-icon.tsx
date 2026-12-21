import type { light } from "../../components/theme";
import type { RunDotTone } from "../../shared/routines/spine";
import chevronDownIcon from "kubai-icons/line/icons/chevron-down";
import chevronLeftIcon from "kubai-icons/line/icons/chevron-left";
import chevronRightIcon from "kubai-icons/line/icons/chevron-right";
import clockIcon from "kubai-icons/line/icons/clock";
import externalLinkIcon from "kubai-icons/line/icons/external-link";
import globeIcon from "kubai-icons/line/icons/globe";
import playIcon from "kubai-icons/line/icons/play";
import plusIcon from "kubai-icons/line/icons/plus";
import stopIcon from "kubai-icons/line/icons/stop";
import terminalIcon from "kubai-icons/line/icons/terminal";
import workflowIcon from "kubai-icons/line/icons/workflow";
import zapIcon from "kubai-icons/line/icons/zap";
import { lineIconMarkup } from "kubai-icons/runtime";
import { Image, View } from "nsh";
import { colors } from "../../components";
import { icon, radius, space } from "../../components/tokens";

interface KubaiLineData {
  name: string;
  viewBox?: string;
}

const MONO_KUBAI_SPECS = {
  workflow: workflowIcon as KubaiLineData,
  captain: zapIcon as KubaiLineData,
  terminal: terminalIcon as KubaiLineData,
  play: playIcon as KubaiLineData,
  stop: stopIcon as KubaiLineData,
  plus: plusIcon as KubaiLineData,
  down: chevronDownIcon as KubaiLineData,
  right: chevronRightIcon as KubaiLineData,
  back: chevronLeftIcon as KubaiLineData,
  external: externalLinkIcon as KubaiLineData,
  routines: clockIcon as KubaiLineData,
  globe: globeIcon as KubaiLineData,
} satisfies Record<string, KubaiLineData>;

export type MonoKubaiIconName = keyof typeof MONO_KUBAI_SPECS;

/**
 * Monochrome Kubai line icon for Minimalist Legacy UI (`pages/routines/*`).
 * Keeps Legacy strictly decoupled from `src/next/` while matching Prototype v5 `[data-ui="minimalist"]` glyphs.
 */
export function MonoKubaiIcon(props: {
  name: MonoKubaiIconName;
  size?: number;
  tone?: keyof typeof light;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const c = colors();
  const px = () => props.size ?? icon.md;
  const src = () => {
    const spec = MONO_KUBAI_SPECS[props.name];
    const vb = spec.viewBox ?? "0 0 24 24";
    const stroke = c()[props.tone ?? "ink"];
    const body = lineIconMarkup(spec as never, {
      strokeWidth: 1.75,
      variant: "outline",
    }).replaceAll("currentColor", stroke);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${px()}" height="${px()}" aria-hidden="true">${body}</svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
  };
  return (
    <Image
      testID={props.testID}
      src={src()}
      fadeDuration={0}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityElementsHidden={!props.accessibilityLabel}
      style={{
        width: px(),
        height: px(),
        flexShrink: 0,
      }}
    />
  );
}

/** Semantic 8px circular status dot matching Prototype v5 Minimalist rules. */
export function RoutineStatusDot(props: { tone: RunDotTone; testID?: string }) {
  const c = colors();
  const fill = () => {
    switch (props.tone) {
      case "green":
        return c().green;
      case "blue":
        return c().blue;
      case "red":
        return c().red;
      case "strong":
        return c().faint;
    }
  };
  return (
    <View
      testID={props.testID}
      accessibilityElementsHidden
      style={{
        width: space[8],
        height: space[8],
        borderRadius: radius.pill,
        backgroundColor: fill(),
        flexShrink: 0,
      }}
    />
  );
}
