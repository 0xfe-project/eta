import type { light } from "../../shared/theme";
import appWindowIcon from "kubai-icons/duotone/icons/app-window";
import archiveIcon from "kubai-icons/duotone/icons/archive";
import bellIcon from "kubai-icons/duotone/icons/bell";
import chartBarIcon from "kubai-icons/duotone/icons/chart-bar";
import clockIcon from "kubai-icons/duotone/icons/clock";
import externalLinkIcon from "kubai-icons/duotone/icons/external-link";
import fileTextIcon from "kubai-icons/duotone/icons/file-text";
import filterIcon from "kubai-icons/duotone/icons/filter";
import folderIcon from "kubai-icons/duotone/icons/folder";
import linkIcon from "kubai-icons/duotone/icons/link";
import listChecksIcon from "kubai-icons/duotone/icons/list-checks";
import messageCircleIcon from "kubai-icons/duotone/icons/message-circle";
import monitorIcon from "kubai-icons/duotone/icons/monitor";
import moreHorizontalIcon from "kubai-icons/duotone/icons/more-horizontal";
import panelRightIcon from "kubai-icons/duotone/icons/panel-right";
import pencilIcon from "kubai-icons/duotone/icons/pencil";
import playIcon from "kubai-icons/duotone/icons/play";
import puzzleIcon from "kubai-icons/duotone/icons/puzzle";
import rotateCwIcon from "kubai-icons/duotone/icons/rotate-cw";
import searchIcon from "kubai-icons/duotone/icons/search";
import sendIcon from "kubai-icons/duotone/icons/send";
import settingsIcon from "kubai-icons/duotone/icons/settings";
import sidebarIcon from "kubai-icons/duotone/icons/sidebar";
import slidersIcon from "kubai-icons/duotone/icons/sliders";
import stopIcon from "kubai-icons/duotone/icons/stop";
import terminalIcon from "kubai-icons/duotone/icons/terminal";
import triangleAlertIcon from "kubai-icons/duotone/icons/triangle-alert";
import usersIcon from "kubai-icons/duotone/icons/users";
import zapIcon from "kubai-icons/duotone/icons/zap";
import checkIcon from "kubai-icons/line/icons/check";
import chevronDownIcon from "kubai-icons/line/icons/chevron-down";
import chevronLeftIcon from "kubai-icons/line/icons/chevron-left";
import chevronRightIcon from "kubai-icons/line/icons/chevron-right";
import cornerDownLeftIcon from "kubai-icons/line/icons/corner-down-left";
import paperclipIcon from "kubai-icons/line/icons/paperclip";
import plusIcon from "kubai-icons/line/icons/plus";
import xIcon from "kubai-icons/line/icons/x";
import { lineIconMarkup } from "kubai-icons/runtime";
import { Image, reduceMotion, signal, View } from "nsh";
import { mixHex } from "../../shared/palettes";
import { colors, isDarkCanvas } from "../../shared/theme";
import { icon } from "../../shared/tokens";

interface KubaiMove {
  r?: number | number[];
  x?: number | number[];
  y?: number | number[];
  s?: number | number[];
  sx?: number | number[];
  sy?: number | number[];
  a?: number | number[];
  w?: number | number[];
  o?: [number, number];
}

interface KubaiIconData {
  name: string;
  viewBox?: string;
  markup?: string;
  moves?: Record<string, KubaiMove>;
}

type SemanticHue = { token: keyof typeof light } | { hex: string };

interface KubaiSpec {
  kind: "duo" | "line";
  data: KubaiIconData;
  hue: SemanticHue;
}

// Semantic accent hues from concept v73 KUBAI_SPEC
// design-value: Kubai semantic icon hues from concept v73
const violetHue = "#7c3aed";
// design-value: Kubai semantic icon hues from concept v73
const tealHue = "#0d9488";
// design-value: Kubai semantic icon hues from concept v73
const indigoHue = "#6366f1";
// design-value: Kubai semantic icon hues from concept v73
const slateHue = "#64748b";
// design-value: Kubai semantic icon hues from concept v73
const darkSlateHue = "#475569";

const KUBAI_SPECS = {
  file: {
    kind: "duo",
    data: fileTextIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  sidebar: {
    kind: "duo",
    data: sidebarIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  chat: {
    kind: "duo",
    data: messageCircleIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  tasks: {
    kind: "duo",
    data: listChecksIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  routines: {
    kind: "duo",
    data: clockIcon as KubaiIconData,
    hue: { hex: violetHue },
  },
  plugins: {
    kind: "duo",
    data: puzzleIcon as KubaiIconData,
    hue: { hex: tealHue },
  },
  plus: {
    kind: "line",
    data: plusIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  settings: {
    kind: "duo",
    data: settingsIcon as KubaiIconData,
    hue: { hex: slateHue },
  },
  folder: {
    kind: "duo",
    data: folderIcon as KubaiIconData,
    hue: { token: "warning" },
  },
  down: {
    kind: "line",
    data: chevronDownIcon as KubaiIconData,
    hue: { token: "muted" },
  },
  right: {
    kind: "line",
    data: chevronRightIcon as KubaiIconData,
    hue: { token: "muted" },
  },
  artifact: {
    kind: "duo",
    data: appWindowIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  clip: {
    kind: "line",
    data: paperclipIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  return: {
    kind: "line",
    data: cornerDownLeftIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  context: {
    kind: "duo",
    data: usersIcon as KubaiIconData,
    hue: { hex: indigoHue },
  },
  bell: {
    kind: "duo",
    data: bellIcon as KubaiIconData,
    hue: { token: "warning" },
  },
  monitor: {
    kind: "duo",
    data: monitorIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  panel: {
    kind: "duo",
    data: panelRightIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  back: {
    kind: "line",
    data: chevronLeftIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  close: {
    kind: "line",
    data: xIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  more: {
    kind: "duo",
    data: moreHorizontalIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  captain: {
    kind: "duo",
    data: zapIcon as KubaiIconData,
    hue: { token: "warning" },
  },
  search: {
    kind: "duo",
    data: searchIcon as KubaiIconData,
    hue: { token: "muted" },
  },
  check: {
    kind: "line",
    data: checkIcon as KubaiIconData,
    hue: { token: "green" },
  },
  send: { kind: "duo", data: sendIcon as KubaiIconData, hue: { token: "ink" } },
  stop: { kind: "duo", data: stopIcon as KubaiIconData, hue: { token: "red" } },
  play: {
    kind: "duo",
    data: playIcon as KubaiIconData,
    hue: { token: "green" },
  },
  refresh: {
    kind: "duo",
    data: rotateCwIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  archive: {
    kind: "duo",
    data: archiveIcon as KubaiIconData,
    hue: { hex: slateHue },
  },
  warning: {
    kind: "duo",
    data: triangleAlertIcon as KubaiIconData,
    hue: { token: "red" },
  },
  link: {
    kind: "duo",
    data: linkIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  terminal: {
    kind: "duo",
    data: terminalIcon as KubaiIconData,
    hue: { hex: darkSlateHue },
  },
  pencil: {
    kind: "duo",
    data: pencilIcon as KubaiIconData,
    hue: { hex: slateHue },
  },
  sliders: {
    kind: "duo",
    data: slidersIcon as KubaiIconData,
    hue: { hex: slateHue },
  },
  funnel: {
    kind: "duo",
    data: filterIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  external: {
    kind: "duo",
    data: externalLinkIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  usage: {
    kind: "duo",
    data: chartBarIcon as KubaiIconData,
    hue: { token: "green" },
  },
} satisfies Record<string, KubaiSpec>;

export type KubaiIconName = keyof typeof KUBAI_SPECS;

// design-value: concept v73 .kb-ico.kb-sm is 14px, regular .kb-ico is 16px
const smallIconSize = 14;

/** Convert a Kubai `moves` specification into CSS keyframes injected when hovered. */
function buildMoveCss(
  moves: Record<string, KubaiMove> | undefined,
  runId: number,
): string {
  if (!moves) return "";
  const rules: string[] = [];
  for (const [layerKey, move] of Object.entries(moves)) {
    const ox = move.o?.[0] ?? 8;
    const oy = move.o?.[1] ?? 8;
    const animName = `kb-${layerKey}-${runId}`;

    // Determine step count across all animated channels
    const arrays = [
      move.r,
      move.x,
      move.y,
      move.s,
      move.sx,
      move.sy,
      move.a,
      move.w,
    ]
      .filter((v): v is number[] => Array.isArray(v))
      .map((v) => v.length);
    const steps = arrays.length ? Math.max(...arrays) : 2;
    const sample = (
      val: number | number[] | undefined,
      idx: number,
      def: number,
    ) => {
      if (val === undefined) return def;
      if (Array.isArray(val)) {
        const clamped = Math.min(idx, val.length - 1);
        return val[clamped] ?? def;
      }
      return idx === 0 ? def : val;
    };

    const frames: string[] = [];
    for (let i = 0; i < steps; i++) {
      const pct = steps === 1 ? 100 : Math.round((i / (steps - 1)) * 100);
      const tx = sample(move.x, i, 0);
      const ty = sample(move.y, i, 0);
      const rot = sample(move.r, i, 0);
      const sc = sample(move.s, i, 1);
      const sx = sample(move.sx, i, sc);
      const sy = sample(move.sy, i, sc);
      const parts: string[] = [];
      if (tx !== 0 || ty !== 0) parts.push(`translate(${tx}px, ${ty}px)`);
      if (rot !== 0) parts.push(`rotate(${rot}deg)`);
      if (sx !== 1 || sy !== 1) parts.push(`scale(${sx}, ${sy})`);
      const props: string[] = [];
      if (
        parts.length ||
        move.x !== undefined ||
        move.y !== undefined ||
        move.r !== undefined ||
        move.s !== undefined ||
        move.sx !== undefined ||
        move.sy !== undefined
      ) {
        props.push(`transform:${parts.length ? parts.join(" ") : "none"}`);
      }
      if (move.a !== undefined) {
        props.push(`opacity:${sample(move.a, i, 1)}`);
      }
      if (move.w !== undefined) {
        const w = sample(move.w, i, 1);
        props.push(`stroke-dasharray:${w} 2`);
      }
      frames.push(`${pct}%{${props.join(";")}}`);
    }

    rules.push(
      `@keyframes ${animName}{${frames.join("")}}`,
      `[data-l="${layerKey}"]{transform-origin:${ox}px ${oy}px;animation:${animName} 460ms cubic-bezier(.22,1,.36,1) both}`,
    );
  }
  return rules.length ? `<style>${rules.join("")}</style>` : "";
}

/**
 * Kubai duotone & line icon primitive adapted cleanly to Native Shell (`nsh`):
 * - Uses bundled `kubai-icons` duotone + line definitions (no CDN dependency).
 * - Resolves semantic theme colors + light/dark `--kd-b` duotone mix into exact hex.
 * - Auto-animates on hover (either self-hover or parent-driven `hovered` prop).
 */
export function KubaiIcon(props: {
  name: KubaiIconName;
  sm?: boolean;
  size?: number;
  tone?: keyof typeof light;
  color?: string;
  hovered?: boolean;
  rotateDeg?: number;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const c = colors();
  const selfHover = signal(false);
  const playSeq = signal(0);

  const isHovered = () => Boolean(props.hovered || selfHover());
  const px = () => props.size ?? (props.sm ? smallIconSize : icon.md);

  const src = () => {
    const spec = KUBAI_SPECS[props.name];
    const pal = c();
    const dark = isDarkCanvas(pal.canvas);
    const primary =
      props.color ??
      (props.tone
        ? pal[props.tone]
        : "token" in spec.hue
          ? pal[spec.hue.token]
          : spec.hue.hex);
    // Match concept v73 --kd-b: 36% mix over #ffffff in light, 34% mix over #141414 in dark
    const secondary = mixHex(
      primary,
      dark ? "#141414" : "#ffffff",
      dark ? 0.34 : 0.36,
    );
    const vb =
      spec.data.viewBox ?? (spec.kind === "line" ? "0 0 24 24" : "0 0 16 16");
    const rawBody =
      spec.kind === "line"
        ? lineIconMarkup(spec.data as never, {
            strokeWidth: 1.75,
            variant: "line-duo",
          })
        : (spec.data.markup ?? "");

    const maskPrefix = `kb-${props.name}`;
    const resolvedBody = rawBody
      .replaceAll("__K__", maskPrefix)
      .replaceAll(
        'style="fill:var(--kd-b,color-mix(in srgb,currentColor 40%,#fff))"',
        "",
      )
      .replaceAll(
        'style="stroke:var(--kd-b,color-mix(in srgb,currentColor 40%,#fff))"',
        "",
      )
      .replaceAll(
        "var(--kl-light, color-mix(in srgb, currentColor 42%, var(--kl-bg, #FFFFFF)))",
        secondary,
      )
      .replaceAll(
        "var(--kl-fill, color-mix(in srgb, currentColor 20%, var(--kl-bg, #FFFFFF)))",
        secondary,
      )
      .replaceAll('fill="#000"', `fill="${secondary}"`)
      .replaceAll('stroke="#000"', `stroke="${secondary}"`)
      .replaceAll("currentColor", primary);

    const motionCss =
      isHovered() && !reduceMotion()
        ? buildMoveCss(spec.data.moves, playSeq())
        : "";

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${px()}" height="${px()}" aria-hidden="true">${motionCss}${resolvedBody}</svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
  };

  return (
    <View
      testID={props.testID}
      onMouseEnter={() => {
        selfHover.set(true);
        playSeq.update((n) => n + 1);
      }}
      onMouseLeave={() => selfHover.set(false)}
      style={{
        width: px(),
        height: px(),
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        ...(props.rotateDeg !== undefined
          ? {
              transform: [{ rotate: `${props.rotateDeg}deg` }],
              transitionProperty: "transform",
              transitionDuration: 100,
            }
          : {}),
      }}
    >
      <Image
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
    </View>
  );
}
