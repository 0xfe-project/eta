import type { IconVariant } from "../../shared/appearance-types";
import type { light, NextIconHues } from "../../shared/theme";
import appWindowIcon from "kubai-icons/duotone/icons/app-window";
import archiveIcon from "kubai-icons/duotone/icons/archive";
import bellIcon from "kubai-icons/duotone/icons/bell";
import chartBarIcon from "kubai-icons/duotone/icons/chart-bar";
import circleArrowUpIcon from "kubai-icons/duotone/icons/circle-arrow-up";
import clockIcon from "kubai-icons/duotone/icons/clock";
import copyIcon from "kubai-icons/duotone/icons/copy";
import downloadIcon from "kubai-icons/duotone/icons/download";
import externalLinkIcon from "kubai-icons/duotone/icons/external-link";
import fileTextIcon from "kubai-icons/duotone/icons/file-text";
import filterIcon from "kubai-icons/duotone/icons/filter";
import folderIcon from "kubai-icons/duotone/icons/folder";
import folderPlusIcon from "kubai-icons/duotone/icons/folder-plus";
import gitBranchIcon from "kubai-icons/duotone/icons/git-branch";
import globeIcon from "kubai-icons/duotone/icons/globe";
import imageIcon from "kubai-icons/duotone/icons/image";
import infoIcon from "kubai-icons/duotone/icons/info";
import linkIcon from "kubai-icons/duotone/icons/link";
import listChecksIcon from "kubai-icons/duotone/icons/list-checks";
import lockIcon from "kubai-icons/duotone/icons/lock";
import messageCircleIcon from "kubai-icons/duotone/icons/message-circle";
import monitorIcon from "kubai-icons/duotone/icons/monitor";
import moreHorizontalIcon from "kubai-icons/duotone/icons/more-horizontal";
import panelRightIcon from "kubai-icons/duotone/icons/panel-right";
import pencilIcon from "kubai-icons/duotone/icons/pencil";
import playIcon from "kubai-icons/duotone/icons/play";
import printerIcon from "kubai-icons/duotone/icons/printer";
import puzzleIcon from "kubai-icons/duotone/icons/puzzle";
import rotateCwIcon from "kubai-icons/duotone/icons/rotate-cw";
import searchIcon from "kubai-icons/duotone/icons/search";
import sendIcon from "kubai-icons/duotone/icons/send";
import settingsIcon from "kubai-icons/duotone/icons/settings";
import shareIcon from "kubai-icons/duotone/icons/share";
import sidebarIcon from "kubai-icons/duotone/icons/sidebar";
import slidersIcon from "kubai-icons/duotone/icons/sliders";
import sparklesIcon from "kubai-icons/duotone/icons/sparkles";
import stopIcon from "kubai-icons/duotone/icons/stop";
import terminalIcon from "kubai-icons/duotone/icons/terminal";
import triangleAlertIcon from "kubai-icons/duotone/icons/triangle-alert";
import usersIcon from "kubai-icons/duotone/icons/users";
import workflowIcon from "kubai-icons/duotone/icons/workflow";
import zapIcon from "kubai-icons/duotone/icons/zap";
import zoomInIcon from "kubai-icons/duotone/icons/zoom-in";
import zoomOutIcon from "kubai-icons/duotone/icons/zoom-out";
import appWindowLineIcon from "kubai-icons/line/icons/app-window";
import archiveLineIcon from "kubai-icons/line/icons/archive";
import arrowDownLineIcon from "kubai-icons/line/icons/arrow-down";
import bellLineIcon from "kubai-icons/line/icons/bell";
import chartBarLineIcon from "kubai-icons/line/icons/chart-bar";
import checkIcon from "kubai-icons/line/icons/check";
import chevronDownIcon from "kubai-icons/line/icons/chevron-down";
import chevronLeftIcon from "kubai-icons/line/icons/chevron-left";
import chevronRightIcon from "kubai-icons/line/icons/chevron-right";
import circleArrowUpLineIcon from "kubai-icons/line/icons/circle-arrow-up";
import clockLineIcon from "kubai-icons/line/icons/clock";
import copyLineIcon from "kubai-icons/line/icons/copy";
import cornerDownLeftIcon from "kubai-icons/line/icons/corner-down-left";
import downloadLineIcon from "kubai-icons/line/icons/download";
import externalLinkLineIcon from "kubai-icons/line/icons/external-link";
import eyeIcon from "kubai-icons/line/icons/eye";
import eyeOffIcon from "kubai-icons/line/icons/eye-off";
import fileTextLineIcon from "kubai-icons/line/icons/file-text";
import filterLineIcon from "kubai-icons/line/icons/filter";
import folderLineIcon from "kubai-icons/line/icons/folder";
import folderPlusLineIcon from "kubai-icons/line/icons/folder-plus";
import gitBranchLineIcon from "kubai-icons/line/icons/git-branch";
import globeLineIcon from "kubai-icons/line/icons/globe";
import homeLineIcon from "kubai-icons/line/icons/home";
import imageLineIcon from "kubai-icons/line/icons/image";
import infoLineIcon from "kubai-icons/line/icons/info";
import linkLineIcon from "kubai-icons/line/icons/link";
import listChecksLineIcon from "kubai-icons/line/icons/list-checks";
import loaderCircleIcon from "kubai-icons/line/icons/loader-circle";
import lockLineIcon from "kubai-icons/line/icons/lock";
import messageCircleLineIcon from "kubai-icons/line/icons/message-circle";
import monitorLineIcon from "kubai-icons/line/icons/monitor";
import moreHorizontalLineIcon from "kubai-icons/line/icons/more-horizontal";
import panelRightLineIcon from "kubai-icons/line/icons/panel-right";
import paperclipIcon from "kubai-icons/line/icons/paperclip";
import pencilLineIcon from "kubai-icons/line/icons/pencil";
import playLineIcon from "kubai-icons/line/icons/play";
import plusIcon from "kubai-icons/line/icons/plus";
import printerLineIcon from "kubai-icons/line/icons/printer";
import puzzleLineIcon from "kubai-icons/line/icons/puzzle";
import rotateCwLineIcon from "kubai-icons/line/icons/rotate-cw";
import searchLineIcon from "kubai-icons/line/icons/search";
import sendLineIcon from "kubai-icons/line/icons/send";
import settingsLineIcon from "kubai-icons/line/icons/settings";
import shareLineIcon from "kubai-icons/line/icons/share";
import sidebarLineIcon from "kubai-icons/line/icons/sidebar";
import slidersLineIcon from "kubai-icons/line/icons/sliders";
import sparklesLineIcon from "kubai-icons/line/icons/sparkles";
import stopLineIcon from "kubai-icons/line/icons/stop";
import terminalLineIcon from "kubai-icons/line/icons/terminal";
import triangleAlertLineIcon from "kubai-icons/line/icons/triangle-alert";
import usersLineIcon from "kubai-icons/line/icons/users";
import workflowLineIcon from "kubai-icons/line/icons/workflow";
import xIcon from "kubai-icons/line/icons/x";
import zapLineIcon from "kubai-icons/line/icons/zap";
import zoomInLineIcon from "kubai-icons/line/icons/zoom-in";
import zoomOutLineIcon from "kubai-icons/line/icons/zoom-out";
import { lineIconMarkup } from "kubai-icons/runtime";
import { Image, reduceMotion, View } from "nsh";
import { iconVariantPreference } from "../../app/appearance-preferences";
import { mixHex } from "../../shared/palettes";
import { colors, nextElevation, nextIconHues } from "../../shared/theme";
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
  line?: {
    fx?: {
      t?: string;
      deg?: number;
    };
  };
}

type SemanticHue =
  | { token: keyof typeof light }
  | { accent: keyof NextIconHues };

interface KubaiSpec {
  kind: "duo" | "line";
  data: KubaiIconData;
  lineData?: KubaiIconData;
  hue: SemanticHue;
}

const KUBAI_SPECS = {
  file: {
    kind: "duo",
    data: fileTextIcon as KubaiIconData,
    lineData: fileTextLineIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  sidebar: {
    kind: "duo",
    data: sidebarIcon as KubaiIconData,
    lineData: sidebarLineIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  chat: {
    kind: "duo",
    data: messageCircleIcon as KubaiIconData,
    lineData: messageCircleLineIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  tasks: {
    kind: "duo",
    data: listChecksIcon as KubaiIconData,
    lineData: listChecksLineIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  routines: {
    kind: "duo",
    data: clockIcon as KubaiIconData,
    lineData: clockLineIcon as KubaiIconData,
    hue: { accent: "violet" },
  },
  plugins: {
    kind: "duo",
    data: puzzleIcon as KubaiIconData,
    lineData: puzzleLineIcon as KubaiIconData,
    hue: { accent: "teal" },
  },
  plus: {
    kind: "line",
    data: plusIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  settings: {
    kind: "duo",
    data: settingsIcon as KubaiIconData,
    lineData: settingsLineIcon as KubaiIconData,
    hue: { accent: "slate" },
  },
  folder: {
    kind: "duo",
    data: folderIcon as KubaiIconData,
    lineData: folderLineIcon as KubaiIconData,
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
    lineData: appWindowLineIcon as KubaiIconData,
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
    lineData: usersLineIcon as KubaiIconData,
    hue: { accent: "indigo" },
  },
  bell: {
    kind: "duo",
    data: bellIcon as KubaiIconData,
    lineData: bellLineIcon as KubaiIconData,
    hue: { token: "warning" },
  },
  monitor: {
    kind: "duo",
    data: monitorIcon as KubaiIconData,
    lineData: monitorLineIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  panel: {
    kind: "duo",
    data: panelRightIcon as KubaiIconData,
    lineData: panelRightLineIcon as KubaiIconData,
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
    lineData: moreHorizontalLineIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  captain: {
    kind: "duo",
    data: zapIcon as KubaiIconData,
    lineData: zapLineIcon as KubaiIconData,
    hue: { token: "warning" },
  },
  search: {
    kind: "duo",
    data: searchIcon as KubaiIconData,
    lineData: searchLineIcon as KubaiIconData,
    hue: { token: "muted" },
  },
  check: {
    kind: "line",
    data: checkIcon as KubaiIconData,
    hue: { token: "green" },
  },
  send: {
    kind: "duo",
    data: sendIcon as KubaiIconData,
    lineData: sendLineIcon as KubaiIconData,
    hue: { token: "ink" },
  },
  stop: {
    kind: "duo",
    data: stopIcon as KubaiIconData,
    lineData: stopLineIcon as KubaiIconData,
    hue: { token: "red" },
  },
  play: {
    kind: "duo",
    data: playIcon as KubaiIconData,
    lineData: playLineIcon as KubaiIconData,
    hue: { token: "green" },
  },
  refresh: {
    kind: "duo",
    data: rotateCwIcon as KubaiIconData,
    lineData: rotateCwLineIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  loader: {
    kind: "line",
    data: loaderCircleIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  archive: {
    kind: "duo",
    data: archiveIcon as KubaiIconData,
    lineData: archiveLineIcon as KubaiIconData,
    hue: { accent: "slate" },
  },
  warning: {
    kind: "duo",
    data: triangleAlertIcon as KubaiIconData,
    lineData: triangleAlertLineIcon as KubaiIconData,
    hue: { token: "red" },
  },
  link: {
    kind: "duo",
    data: linkIcon as KubaiIconData,
    lineData: linkLineIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  terminal: {
    kind: "duo",
    data: terminalIcon as KubaiIconData,
    lineData: terminalLineIcon as KubaiIconData,
    hue: { accent: "darkSlate" },
  },
  pencil: {
    kind: "duo",
    data: pencilIcon as KubaiIconData,
    lineData: pencilLineIcon as KubaiIconData,
    hue: { accent: "slate" },
  },
  sliders: {
    kind: "duo",
    data: slidersIcon as KubaiIconData,
    lineData: slidersLineIcon as KubaiIconData,
    hue: { accent: "slate" },
  },
  funnel: {
    kind: "duo",
    data: filterIcon as KubaiIconData,
    lineData: filterLineIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  external: {
    kind: "duo",
    data: externalLinkIcon as KubaiIconData,
    lineData: externalLinkLineIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  usage: {
    kind: "duo",
    data: chartBarIcon as KubaiIconData,
    lineData: chartBarLineIcon as KubaiIconData,
    hue: { token: "green" },
  },
  download: {
    kind: "duo",
    data: downloadIcon as KubaiIconData,
    lineData: downloadLineIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  copy: {
    kind: "duo",
    data: copyIcon as KubaiIconData,
    lineData: copyLineIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  arrowCircleUp: {
    kind: "duo",
    data: circleArrowUpIcon as KubaiIconData,
    lineData: circleArrowUpLineIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  info: {
    kind: "duo",
    data: infoIcon as KubaiIconData,
    lineData: infoLineIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  image: {
    kind: "duo",
    data: imageIcon as KubaiIconData,
    lineData: imageLineIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  zoomIn: {
    kind: "duo",
    data: zoomInIcon as KubaiIconData,
    lineData: zoomInLineIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  zoomOut: {
    kind: "duo",
    data: zoomOutIcon as KubaiIconData,
    lineData: zoomOutLineIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  globe: {
    kind: "duo",
    data: globeIcon as KubaiIconData,
    lineData: globeLineIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  printer: {
    kind: "duo",
    data: printerIcon as KubaiIconData,
    lineData: printerLineIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  arrowDown: {
    kind: "line",
    data: arrowDownLineIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  folderPlus: {
    kind: "duo",
    data: folderPlusIcon as KubaiIconData,
    lineData: folderPlusLineIcon as KubaiIconData,
    hue: { token: "warning" },
  },
  gitBranch: {
    kind: "duo",
    data: gitBranchIcon as KubaiIconData,
    lineData: gitBranchLineIcon as KubaiIconData,
    hue: { token: "green" },
  },
  home: {
    kind: "line",
    data: homeLineIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  clock: {
    kind: "line",
    data: clockLineIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  eye: {
    kind: "line",
    data: eyeIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  eyeOff: {
    kind: "line",
    data: eyeOffIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  lock: {
    kind: "duo",
    data: lockIcon as KubaiIconData,
    lineData: lockLineIcon as KubaiIconData,
    hue: { token: "warning" },
  },
  workflow: {
    kind: "duo",
    data: workflowIcon as KubaiIconData,
    lineData: workflowLineIcon as KubaiIconData,
    hue: { token: "blue" },
  },
  share: {
    kind: "duo",
    data: shareIcon as KubaiIconData,
    lineData: shareLineIcon as KubaiIconData,
    hue: { token: "mutedInk" },
  },
  sparkles: {
    kind: "duo",
    data: sparklesIcon as KubaiIconData,
    lineData: sparklesLineIcon as KubaiIconData,
    hue: { accent: "violet" },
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

/** Convert a Kubai line `fx` specification into CSS keyframes injected when hovered in `mono` mode. */
function buildLineHoverCss(
  fx: { t?: string; deg?: number } | undefined,
  runId: number,
): string {
  const animName = `kb-line-${runId}`;
  if (fx?.t === "rotate") {
    const deg = fx.deg ?? 360;
    return `<style>@keyframes ${animName}{0%{transform:rotate(0deg)}100%{transform:rotate(${deg}deg)}}[data-l="all"]{transform-origin:12px 12px;animation:${animName} 460ms cubic-bezier(.22,1,.36,1) both}</style>`;
  }
  return `<style>@keyframes ${animName}{0%{transform:scale(1)}40%{transform:scale(1.1)}100%{transform:scale(1)}}[data-l="all"]{transform-origin:12px 12px;animation:${animName} 460ms cubic-bezier(.22,1,.36,1) both}</style>`;
}

function resolveNeutralInk(hue: SemanticHue, pal: typeof light): string {
  if (
    "token" in hue &&
    (hue.token === "ink" || hue.token === "mutedInk" || hue.token === "muted")
  ) {
    return pal[hue.token];
  }
  return pal.mutedInk;
}

export function resolveKubaiSvg(params: {
  name: KubaiIconName;
  size: number;
  pal: typeof light;
  variant: IconVariant;
  tone?: keyof typeof light;
  color?: string;
  hovered?: boolean;
  playSeq?: number;
}): { primary: string; secondary: string; svg: string; dataUri: string } {
  const spec = KUBAI_SPECS[params.name];
  const el = nextElevation(params.pal);
  const dark = el.isDark;
  const accents = nextIconHues(dark);
  const primary =
    params.color ??
    (params.tone
      ? params.pal[params.tone]
      : params.variant === "colorful"
        ? "token" in spec.hue
          ? params.pal[spec.hue.token]
          : accents[spec.hue.accent]
        : resolveNeutralInk(spec.hue, params.pal));
  // Match concept v73 --kd-b in light mode (36% over #ffffff); use lifted card base + 42% in dark mode for crisp legibility
  const secondary = mixHex(
    primary,
    dark ? el.card : "#ffffff",
    dark ? 0.42 : 0.36,
  );
  const useMonoLine = params.variant === "mono";
  const lineSpecData =
    spec.kind === "line" ? spec.data : (spec.lineData ?? spec.data);
  const vb = useMonoLine
    ? (lineSpecData.viewBox ?? "0 0 24 24")
    : (spec.data.viewBox ?? (spec.kind === "line" ? "0 0 24 24" : "0 0 16 16"));
  const rawBody = useMonoLine
    ? lineIconMarkup(lineSpecData as never, {
        strokeWidth: 1.75,
        variant: "outline",
      })
    : spec.kind === "line"
      ? lineIconMarkup(spec.data as never, {
          strokeWidth: 1.75,
          variant: "line-duo",
        })
      : (spec.data.markup ?? "");

  const maskPrefix = `kb-${params.name}`;
  const resolvedBody = useMonoLine
    ? rawBody.replaceAll("currentColor", primary)
    : rawBody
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
    params.hovered && !reduceMotion()
      ? useMonoLine
        ? buildLineHoverCss(lineSpecData.line?.fx, params.playSeq ?? 0)
        : buildMoveCss(spec.data.moves, params.playSeq ?? 0)
      : "";

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${params.size}" height="${params.size}" aria-hidden="true">${motionCss}${resolvedBody}</svg>`;
  return {
    primary,
    secondary,
    svg,
    dataUri: `data:image/svg+xml,${encodeURIComponent(svg)}`,
  };
}

/**
 * Kubai duotone & line icon primitive adapted cleanly to Native Shell (`nsh`):
 * - Uses bundled `kubai-icons` duotone + line definitions (no CDN dependency).
 * - Supports 3 icon variants (`colorful`, `duotone`, `mono`) via global preference or `variant` prop.
 * - Preserves explicit semantic/status `tone` overrides in all 3 variants.
 * - Auto-animates on hover (either self-hover or parent-driven `hovered` prop).
 */
export function KubaiIcon(props: {
  name: KubaiIconName;
  sm?: boolean;
  size?: number;
  tone?: keyof typeof light;
  color?: string;
  variant?: IconVariant;
  hovered?: boolean;
  rotateDeg?: number;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const c = colors();
  const px = () => props.size ?? (props.sm ? smallIconSize : icon.md);

  const src = () =>
    resolveKubaiSvg({
      name: props.name,
      size: px(),
      pal: c(),
      variant: props.variant ?? iconVariantPreference(),
      tone: props.tone,
      color: props.color,
      hovered: Boolean(props.hovered),
    }).dataUri;

  return (
    <View
      testID={props.testID}
      style={{
        width: px(),
        height: px(),
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        ...(props.rotateDeg !== undefined
          ? {
              transform: [{ rotate: `${props.rotateDeg}deg` }],
              ...(reduceMotion()
                ? {}
                : {
                    transitionProperty: "transform",
                    transitionDuration: 140,
                    transitionTimingFunction: "cubic-bezier(0.23, 1, 0.32, 1)",
                  }),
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
