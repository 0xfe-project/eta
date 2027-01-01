import type { TaskDependencyView } from "@eta/client-contracts";
import type {
  TaskWhiteboardModel,
  WhiteboardGuardrailTone,
  WhiteboardStep,
  WhiteboardStepTone,
  WhiteboardSvgArrow,
  WhiteboardSvgBox,
  WhiteboardSvgText,
} from "../../../shared/task-whiteboard";
import { effect, Image, signal, View } from "nsh";
import { uiText } from "../../../i18n";
import {
  buildWhiteboardSvgUri,
  renderWhiteboardSceneSvgUri,
} from "../../../shared/task-whiteboard";
import {
  colors,
  fill,
  focusRing,
  nextElevation,
  nextIconHues,
  row,
} from "../../../shared/theme";
import { border, opacity, radius, space, weight } from "../../../shared/tokens";
import {
  KubaiIcon,
  NextFullscreenOverlay,
  NextText,
  TaskGlyph,
} from "../../ui";

// design-value: responsive threshold matching right-sidebar wide whiteboard mode
const wideThreshold = 480;
// design-value: whiteboard SVG canvas geometry in narrow, wide, and expanded modal modes
const narrowCanvasMinW = 244;
const narrowCanvasMaxW = 420;
const wideCanvasMinW = 440;
const modalCanvasWidth = 760;
const modalShellMaxWidth = 820;
// design-value: Apple Freeform micro-dot grid subtlety (0.16 opacity)
const whiteboardGridOpacity = 0.16;
const stepIndexBadgeSize = 20;
// design-value: 6px guardrail dot matches seg-control status dot
const guardrailDotSize = 6;
const captionBarWidth = border.thick;
// design-value: SVG text size matching typeScale caption (10px)
const svgCaptionSize = 10;
// design-value: SVG highlighter wash and wavy-line opacity tuned for light/dark contrast
const svgHighlighterDarkOpacity = 0.55;
const svgHighlighterLightOpacity = 0.95;
const svgDiamondDarkOpacity = 0.85;
const svgDiamondLightOpacity = 0.96;
const svgWavyOpacity = 0.55;

interface WhiteboardSvgPathSpec {
  d: string;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  opacity?: number;
  dashed?: boolean;
}

function truncateLabel(text: string, maxUnits: number): string {
  let units = 0;
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const w = code > 0x2e7f ? 1.8 : 1;
    if (units + w > maxUnits) {
      return `${out.trimEnd()}…`;
    }
    units += w;
    out += ch;
  }
  return out;
}

/** Wraps a label onto up to `maxLines` clean SVG lines to avoid abrupt mid-word ellipses. */
function wrapSvgLines(text: string, maxUnits: number, maxLines = 2): string[] {
  const clean = text.trim();
  if (!clean) return [];
  const lines: string[] = [];
  let remaining = clean;
  while (remaining.length > 0 && lines.length < maxLines) {
    if (lines.length === maxLines - 1) {
      lines.push(truncateLabel(remaining, maxUnits));
      break;
    }
    let units = 0;
    let cutIdx = 0;
    let lastSpace = -1;
    for (let i = 0; i < remaining.length; i++) {
      const ch = remaining[i]!;
      const code = ch.codePointAt(0) ?? 0;
      const w = code > 0x2e7f ? 1.8 : 1;
      if (ch === " ") lastSpace = i;
      if (units + w > maxUnits) {
        cutIdx = lastSpace > 2 ? lastSpace : i;
        break;
      }
      units += w;
      cutIdx = i + 1;
    }
    if (cutIdx >= remaining.length) {
      lines.push(remaining);
      break;
    }
    lines.push(remaining.slice(0, cutIdx).trimEnd());
    remaining = remaining.slice(cutIdx).trimStart();
  }
  return lines;
}

function fileBasename(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] || path;
}

function buildDiamondPath(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): string {
  return `M ${Math.round(cx)} ${Math.round(cy - ry)} L ${Math.round(cx + rx)} ${Math.round(cy)} L ${Math.round(cx)} ${Math.round(cy + ry)} L ${Math.round(cx - rx)} ${Math.round(cy)} Z`;
}

function buildHighlighterPath(
  x: number,
  y: number,
  w: number,
  h: number,
): string {
  const x0 = Math.round(x);
  const y0 = Math.round(y);
  const x1 = Math.round(x + w);
  const y1 = Math.round(y + h);
  return `M ${x0 + 2} ${y0} L ${x1 - 2} ${y0} Q ${x1} ${y0} ${x1} ${y0 + 2} L ${x1} ${y1 - 2} Q ${x1} ${y1} ${x1 - 2} ${y1} L ${x0 + 2} ${y1} Q ${x0} ${y1} ${x0} ${y1 - 2} L ${x0} ${y0 + 2} Q ${x0} ${y0} ${x0 + 2} ${y0} Z`;
}

function buildWavyLinePath(x1: number, x2: number, y: number): string {
  const seg = 14;
  const amp = 2.2;
  const pts: string[] = [`M ${Math.round(x1)} ${Math.round(y)}`];
  let cur = x1;
  let dir = -1;
  while (cur + seg <= x2) {
    const mid = cur + seg / 2;
    const next = cur + seg;
    pts.push(
      `Q ${Math.round(mid)} ${Math.round(y + dir * amp)} ${Math.round(next)} ${Math.round(y)}`,
    );
    cur = next;
    dir *= -1;
  }
  return pts.join(" ");
}

function isPureAcceptanceStep(step: WhiteboardStep): boolean {
  return (
    step.tone === "green" &&
    step.checks.length > 0 &&
    step.flowNodes.length === 0 &&
    /^(?:acceptance|verification|checklist|验收|检查清单)/i.test(
      step.title.trim(),
    )
  );
}

function primarySemanticSteps(model: TaskWhiteboardModel): WhiteboardStep[] {
  const nonAcceptance = model.steps.filter((s) => !isPureAcceptanceStep(s));
  return (nonAcceptance.length > 0 ? nonAcceptance : model.steps).slice(0, 3);
}

function stepPalette(
  tone: WhiteboardStepTone,
  c: ReturnType<ReturnType<typeof colors>>,
  el: ReturnType<typeof nextElevation>,
): { stroke: string; fill: string; ink: string } {
  const hues = nextIconHues(el.isDark);
  switch (tone) {
    case "green":
      return { stroke: c.green, fill: c.greenFill, ink: c.green };
    case "amber":
      return { stroke: c.warning, fill: c.warningFill, ink: c.warningInk };
    case "violet":
      return {
        stroke: hues.violet,
        fill: el.isDark ? el.cardHover : c.selectedSoft,
        ink: hues.violet,
      };
    case "blue":
    default:
      return { stroke: c.blue, fill: c.blueFill, ink: c.blue };
  }
}

function guardrailToneColor(
  tone: WhiteboardGuardrailTone,
  c: ReturnType<ReturnType<typeof colors>>,
): string {
  switch (tone) {
    case "ok":
      return c.green;
    case "no":
      return c.red;
    case "warn":
      return c.warning;
  }
}

/**
 * Zero-click Narrow Vertical Semantic Stack:
 * Shows all core changes stacked vertically with highlighter strips and zero
 * mid-word truncation, plus a bottom wavy-underlined guardrail strip.
 */
function buildNarrowSemanticSvg(params: {
  model: TaskWhiteboardModel;
  width: number;
  c: ReturnType<ReturnType<typeof colors>>;
  el: ReturnType<typeof nextElevation>;
  boardBg: string;
  gridColor: string;
}): { uri: string; width: number; height: number } {
  const { model, width, c, el, boardBg, gridColor } = params;
  const isDark = el.isDark;
  const boxes: WhiteboardSvgBox[] = [];
  const arrows: WhiteboardSvgArrow[] = [];
  const paths: WhiteboardSvgPathSpec[] = [];
  const texts: WhiteboardSvgText[] = [];

  const pad = 12;
  const topPad = 30;
  const innerW = width - pad * 2;
  const steps = primarySemanticSteps(model);
  const cardH = 62;
  const cardGap = space[12];
  const hasGuardrails = model.guardrails.length > 0;
  const totalChecks = model.steps.reduce((acc, s) => acc + s.checks.length, 0);
  const doneChecks = model.steps.reduce(
    (acc, s) => acc + s.checks.filter((ch) => ch.done).length,
    0,
  );
  const showFooter = hasGuardrails || totalChecks > 0;
  const footerH = showFooter ? 42 : 0;
  const footerGap = showFooter ? 12 : 0;

  let curY = topPad;
  const titleUnits = Math.max(14, Math.floor((innerW - 28) / 6.3));
  const subUnits = Math.max(16, Math.floor((innerW - 24) / 6));

  steps.forEach((step, idx) => {
    const palette = stepPalette(step.tone, c, el);
    const useAmberHl = idx === 0 && step.flowNodes.length >= 2;
    boxes.push({
      x: pad,
      y: curY,
      w: innerW,
      h: cardH,
      fill: useAmberHl ? c.warningFill : palette.fill,
      fillOpacity: isDark ? 0.78 : 0.92,
      stroke: useAmberHl ? c.warning : palette.stroke,
      strokeWidth: 1.6,
      seed: idx * 17 + 5,
    });

    // Highlighter wash behind the concise headline
    const hlW = Math.min(innerW - 24, Math.max(96, innerW * 0.74));
    paths.push({
      d: buildHighlighterPath(pad + 10, curY + 9, hlW, 16),
      fill: useAmberHl ? c.warningFill : c.blueFill,
      opacity: isDark ? svgHighlighterDarkOpacity : svgHighlighterLightOpacity,
    });

    const titleText = `${idx + 1}. ${step.title}`;
    const summaryLine =
      step.flowNodes.length >= 2
        ? step.flowNodes.slice(0, 3).join(" → ")
        : step.files.length > 0
          ? step.files.slice(0, 2).map(fileBasename).join(" · ")
          : step.caption
                .toLowerCase()
                .startsWith(step.title.toLowerCase().slice(0, 18))
            ? ""
            : step.caption;

    if (summaryLine) {
      texts.push({
        x: pad + 14,
        y: curY + 21,
        text: truncateLabel(titleText, titleUnits),
        fill: useAmberHl ? c.warningInk : palette.ink,
        fontSize: svgCaptionSize,
        fontWeight: weight.bold,
      });
      texts.push({
        x: pad + 14,
        y: curY + 44,
        text: truncateLabel(summaryLine, subUnits),
        fill: c.mutedInk,
        fontSize: svgCaptionSize,
        fontWeight: weight.medium,
      });
    } else {
      const wrapped = wrapSvgLines(titleText, titleUnits, 2);
      wrapped.forEach((line, lIdx) => {
        texts.push({
          x: pad + 14,
          y: curY + (wrapped.length === 1 ? 35 : 23 + lIdx * 18),
          text: line,
          fill: useAmberHl ? c.warningInk : palette.ink,
          fontSize: svgCaptionSize,
          fontWeight: weight.bold,
        });
      });
    }

    if (idx < steps.length - 1) {
      arrows.push({
        x1: Math.floor(width / 2),
        y1: curY + cardH + 1,
        x2: Math.floor(width / 2),
        y2: curY + cardH + cardGap - 2,
        stroke: c.muted,
        strokeWidth: 1.3,
        dashed: true,
        seed: idx * 23 + 11,
      });
    }

    curY += cardH + cardGap;
  });

  if (showFooter) {
    const fy = curY - cardGap + footerGap;
    if (hasGuardrails) {
      const hasHardNo = model.guardrails.some((g) => g.tone === "no");
      const stroke = hasHardNo ? c.red : c.warning;
      const fillBg = hasHardNo ? c.redFill : c.warningFill;
      boxes.push({
        x: pad,
        y: fy,
        w: innerW,
        h: footerH,
        fill: fillBg,
        fillOpacity: isDark ? 0.65 : 0.85,
        stroke,
        strokeWidth: 1.3,
        dashed: true,
        seed: 211,
      });
      const railSummary = model.guardrails
        .slice(0, 2)
        .map((g) => g.text)
        .join(" · ");
      texts.push({
        x: Math.floor(width / 2),
        y: fy + 19,
        text: truncateLabel(`⚠ ${railSummary}`, subUnits),
        fill: stroke,
        fontSize: svgCaptionSize,
        fontWeight: weight.bold,
        anchor: "middle",
      });
      paths.push({
        d: buildWavyLinePath(pad + 18, width - pad - 18, fy + 30),
        stroke,
        strokeWidth: 1.1,
        opacity: svgWavyOpacity,
      });
    } else {
      boxes.push({
        x: pad,
        y: fy,
        w: innerW,
        h: footerH,
        fill: c.greenFill,
        fillOpacity: isDark ? 0.82 : 0.92,
        stroke: c.green,
        strokeWidth: 1.6,
        seed: 223,
      });
      texts.push({
        x: Math.floor(width / 2),
        y: fy + 25,
        text: `✓ Verify & confirm (${doneChecks}/${totalChecks})`,
        fill: c.green,
        fontSize: svgCaptionSize,
        fontWeight: weight.bold,
        anchor: "middle",
      });
    }
    curY = fy + footerH + pad;
  } else {
    curY = curY - cardGap + pad;
  }

  return {
    uri: buildWhiteboardSvgUri({
      width,
      height: Math.max(120, curY),
      background: boardBg,
      grid: {
        color: gridColor,
        spacing: space[16],
        opacity: whiteboardGridOpacity,
      },
      boxes,
      arrows,
      paths,
      texts,
    }),
    width,
    height: Math.max(120, curY),
  };
}

/**
 * Zero-click Wide Semantic One-Shot Whiteboard (Option 1):
 * Renders all core mechanisms at once — flow tracks with a highlighted diamond
 * decision/lock node, semantic action rows with highlighter strips, and a
 * red wavy-underlined guardrail strip at the bottom. Zero clicks required.
 */
function buildWideSemanticSvg(params: {
  model: TaskWhiteboardModel;
  width: number;
  reserveTopRight?: boolean;
  c: ReturnType<ReturnType<typeof colors>>;
  el: ReturnType<typeof nextElevation>;
  boardBg: string;
  gridColor: string;
}): { uri: string; width: number; height: number } {
  const { model, width, reserveTopRight, c, el, boardBg, gridColor } = params;
  const isDark = el.isDark;
  const boxes: WhiteboardSvgBox[] = [];
  const arrows: WhiteboardSvgArrow[] = [];
  const paths: WhiteboardSvgPathSpec[] = [];
  const texts: WhiteboardSvgText[] = [];

  const pad = 16;
  const innerW = width - pad * 2;
  const steps = primarySemanticSteps(model);
  const totalChecks = model.steps.reduce((acc, s) => acc + s.checks.length, 0);
  const doneChecks = model.steps.reduce(
    (acc, s) => acc + s.checks.filter((ch) => ch.done).length,
    0,
  );
  const hasGuardrails = model.guardrails.length > 0;

  let curY = reserveTopRight ? 32 : pad;
  const rowGap = space[12];

  steps.forEach((step, idx) => {
    const palette = stepPalette(step.tone, c, el);
    const nodes = step.flowNodes.slice(0, 3);

    if (nodes.length >= 3) {
      // 3-node semantic track: [Trigger/Problem] -> ◇ Core Mechanism (highlighted) -> [✓ Outcome]
      const rowH = 68;
      const arrowGap = 24;
      const sideW = Math.floor((innerW - arrowGap * 2) * 0.3);
      const midW = innerW - sideW * 2 - arrowGap * 2;
      const leftX = pad;
      const midCx = pad + sideW + arrowGap + midW / 2;
      const midCy = curY + rowH / 2;
      const rightX = pad + sideW + arrowGap + midW + arrowGap;

      // Left node: dashed trigger/problem box
      boxes.push({
        x: leftX,
        y: curY + 8,
        w: sideW,
        h: rowH - 16,
        fill: c.redFill,
        fillOpacity: isDark ? 0.55 : 0.78,
        stroke: c.red,
        strokeWidth: 1.3,
        dashed: true,
        seed: idx * 31 + 3,
      });
      const leftLines = wrapSvgLines(
        nodes[0]!,
        Math.max(10, Math.floor((sideW - 18) / 6.3)),
        2,
      );
      const leftStartY = leftLines.length === 1 ? midCy + 4 : midCy - 2;
      leftLines.forEach((line, lIdx) => {
        texts.push({
          x: leftX + sideW / 2,
          y: leftStartY + lIdx * 13,
          text: line,
          fill: c.ink,
          fontSize: svgCaptionSize,
          fontWeight: weight.strong,
          anchor: "middle",
        });
      });

      // Arrow 1 -> Diamond
      arrows.push({
        x1: leftX + sideW + 2,
        y1: midCy,
        x2: pad + sideW + arrowGap - 2,
        y2: midCy,
        stroke: c.blue,
        strokeWidth: 1.6,
        dashed: true,
        seed: idx * 37 + 5,
      });

      // Middle node: semantic diamond + yellow highlighter wash
      const rx = Math.max(44, midW / 2);
      const ry = rowH / 2;
      paths.push({
        d: buildDiamondPath(midCx, midCy, rx, ry),
        fill: c.warningFill,
        stroke: c.warning,
        strokeWidth: 1.7,
        opacity: isDark ? svgDiamondDarkOpacity : svgDiamondLightOpacity,
      });
      const hlW = Math.min(midW * 0.72, 112);
      paths.push({
        d: buildHighlighterPath(midCx - hlW / 2, midCy - 10, hlW, 16),
        fill: c.warningFill,
        opacity: isDark
          ? svgHighlighterDarkOpacity
          : svgHighlighterLightOpacity,
      });
      const midLines = wrapSvgLines(
        nodes[1]!,
        Math.max(10, Math.floor((midW * 0.68) / 6.3)),
        2,
      );
      const midStartY = midLines.length === 1 ? midCy + 3 : midCy - 3;
      midLines.forEach((line, lIdx) => {
        texts.push({
          x: midCx,
          y: midStartY + lIdx * 13,
          text: line,
          fill: c.warningInk,
          fontSize: svgCaptionSize,
          fontWeight: weight.bold,
          anchor: "middle",
        });
      });

      // Arrow 2 -> Green Outcome
      arrows.push({
        x1: pad + sideW + arrowGap + midW + 2,
        y1: midCy,
        x2: rightX - 2,
        y2: midCy,
        stroke: c.green,
        strokeWidth: 1.6,
        dashed: true,
        seed: idx * 41 + 7,
      });

      // Right node: green verified outcome
      boxes.push({
        x: rightX,
        y: curY + 8,
        w: sideW,
        h: rowH - 16,
        fill: c.greenFill,
        fillOpacity: isDark ? 0.82 : 0.94,
        stroke: c.green,
        strokeWidth: 1.7,
        seed: idx * 43 + 11,
      });
      const rightLines = wrapSvgLines(
        `✓ ${nodes[2]!}`,
        Math.max(10, Math.floor((sideW - 18) / 6.3)),
        2,
      );
      const rightStartY = rightLines.length === 1 ? midCy + 4 : midCy - 2;
      rightLines.forEach((line, lIdx) => {
        texts.push({
          x: rightX + sideW / 2,
          y: rightStartY + lIdx * 13,
          text: line,
          fill: c.green,
          fontSize: svgCaptionSize,
          fontWeight: weight.bold,
          anchor: "middle",
        });
      });

      curY += rowH + rowGap;
    } else if (nodes.length === 2) {
      // 2-node Before -> After track
      const rowH = 56;
      const arrowGap = 32;
      const boxW = Math.floor((innerW - arrowGap) / 2);
      const midY = curY + rowH / 2;

      boxes.push({
        x: pad,
        y: curY,
        w: boxW,
        h: rowH,
        fill: c.redFill,
        fillOpacity: isDark ? 0.55 : 0.78,
        stroke: c.red,
        strokeWidth: 1.3,
        dashed: true,
        seed: idx * 29 + 3,
      });
      texts.push({
        x: pad + boxW / 2,
        y: midY + 4,
        text: truncateLabel(
          nodes[0]!,
          Math.max(12, Math.floor((boxW - 22) / 6.3)),
        ),
        fill: c.ink,
        fontSize: svgCaptionSize,
        fontWeight: weight.strong,
        anchor: "middle",
      });

      arrows.push({
        x1: pad + boxW + 3,
        y1: midY,
        x2: pad + boxW + arrowGap - 3,
        y2: midY,
        stroke: palette.stroke,
        strokeWidth: 1.6,
        dashed: true,
        seed: idx * 31 + 9,
      });

      const rightX = pad + boxW + arrowGap;
      boxes.push({
        x: rightX,
        y: curY,
        w: boxW,
        h: rowH,
        fill: c.greenFill,
        fillOpacity: isDark ? 0.82 : 0.94,
        stroke: c.green,
        strokeWidth: 1.7,
        seed: idx * 37 + 13,
      });
      texts.push({
        x: rightX + boxW / 2,
        y: midY + 4,
        text: truncateLabel(
          `✓ ${nodes[1]!}`,
          Math.max(12, Math.floor((boxW - 22) / 6.3)),
        ),
        fill: c.green,
        fontSize: svgCaptionSize,
        fontWeight: weight.bold,
        anchor: "middle",
      });

      curY += rowH + rowGap;
    } else {
      // Semantic action row: [Highlighted Goal + File/Meta] -> [✓ Status / Verify]
      const rowH = 58;
      const arrowGap = 24;
      const rightW = Math.min(136, Math.max(96, Math.floor(innerW * 0.25)));
      const leftW = innerW - rightW - arrowGap;
      const midY = curY + rowH / 2;

      boxes.push({
        x: pad,
        y: curY,
        w: leftW,
        h: rowH,
        fill: palette.fill,
        fillOpacity: isDark ? 0.78 : 0.92,
        stroke: palette.stroke,
        strokeWidth: 1.6,
        seed: idx * 19 + 7,
      });

      // Highlighter bar behind step headline
      const hlW = Math.min(leftW - 24, Math.max(110, leftW * 0.65));
      paths.push({
        d: buildHighlighterPath(pad + 10, curY + 9, hlW, 16),
        fill: idx === 0 ? c.warningFill : c.blueFill,
        opacity: isDark
          ? svgHighlighterDarkOpacity
          : svgHighlighterLightOpacity,
      });

      const titleText = `${idx + 1}. ${step.title}`;
      const subLine =
        step.files.length > 0
          ? step.files.slice(0, 2).map(fileBasename).join(" · ")
          : step.caption
                .toLowerCase()
                .startsWith(step.title.toLowerCase().slice(0, 18))
            ? ""
            : step.caption;

      if (subLine) {
        texts.push({
          x: pad + 14,
          y: curY + 21,
          text: truncateLabel(
            titleText,
            Math.max(16, Math.floor((leftW - 28) / 6.3)),
          ),
          fill: palette.ink,
          fontSize: svgCaptionSize,
          fontWeight: weight.bold,
        });
        texts.push({
          x: pad + 14,
          y: curY + 43,
          text: truncateLabel(
            subLine,
            Math.max(18, Math.floor((leftW - 28) / 6)),
          ),
          fill: c.mutedInk,
          fontSize: svgCaptionSize,
          fontWeight: weight.medium,
        });
      } else {
        const wrapped = wrapSvgLines(
          titleText,
          Math.max(18, Math.floor((leftW - 28) / 6.3)),
          2,
        );
        wrapped.forEach((line, lIdx) => {
          texts.push({
            x: pad + 14,
            y: curY + (wrapped.length === 1 ? 33 : 22 + lIdx * 17),
            text: line,
            fill: palette.ink,
            fontSize: svgCaptionSize,
            fontWeight: weight.bold,
          });
        });
      }

      arrows.push({
        x1: pad + leftW + 2,
        y1: midY,
        x2: pad + leftW + arrowGap - 2,
        y2: midY,
        stroke: c.green,
        strokeWidth: 1.5,
        dashed: true,
        seed: idx * 23 + 17,
      });

      const rightX = pad + leftW + arrowGap;
      boxes.push({
        x: rightX,
        y: curY + 6,
        w: rightW,
        h: rowH - 12,
        fill: c.greenFill,
        fillOpacity: isDark ? 0.8 : 0.92,
        stroke: c.green,
        strokeWidth: 1.5,
        seed: idx * 29 + 19,
      });
      const badgeLabel =
        step.checks.length > 0
          ? `✓ ${step.checks.filter((ch) => ch.done).length}/${step.checks.length}`
          : idx === steps.length - 1 && totalChecks > 0
            ? `✓ ${doneChecks}/${totalChecks} Checks`
            : "✓ Verify";
      texts.push({
        x: rightX + rightW / 2,
        y: midY + 4,
        text: badgeLabel,
        fill: c.green,
        fontSize: svgCaptionSize,
        fontWeight: weight.bold,
        anchor: "middle",
      });

      curY += rowH + rowGap;
    }
  });

  // Bottom red wavy-underlined guardrail strip (or green verify gate if no guardrails)
  if (hasGuardrails) {
    const stripH = 40;
    const hasHardNo = model.guardrails.some((g) => g.tone === "no");
    const stroke = hasHardNo ? c.red : c.warning;
    const fillBg = hasHardNo ? c.redFill : c.warningFill;
    boxes.push({
      x: pad,
      y: curY,
      w: innerW,
      h: stripH,
      fill: fillBg,
      fillOpacity: isDark ? 0.62 : 0.82,
      stroke,
      strokeWidth: 1.3,
      dashed: true,
      seed: 211,
    });
    const railText = model.guardrails
      .slice(0, 3)
      .map((g) => g.text)
      .join(" · ");
    texts.push({
      x: Math.floor(width / 2),
      y: curY + 18,
      text: truncateLabel(
        `⚠ ${railText}`,
        Math.max(24, Math.floor((innerW - 28) / 6.1)),
      ),
      fill: stroke,
      fontSize: svgCaptionSize,
      fontWeight: weight.bold,
      anchor: "middle",
    });
    paths.push({
      d: buildWavyLinePath(pad + 28, width - pad - 28, curY + 29),
      stroke,
      strokeWidth: 1.15,
      opacity: svgWavyOpacity,
    });
    curY += stripH + pad;
  } else if (totalChecks > 0) {
    const gateH = 34;
    const gateW = Math.min(innerW, 280);
    const gateX = Math.floor((width - gateW) / 2);
    boxes.push({
      x: gateX,
      y: curY,
      w: gateW,
      h: gateH,
      fill: c.greenFill,
      fillOpacity: isDark ? 0.84 : 0.94,
      stroke: c.green,
      strokeWidth: 1.7,
      seed: 223,
    });
    texts.push({
      x: gateX + gateW / 2,
      y: curY + gateH / 2 + 4,
      text: `✓ Verify & confirm (${doneChecks}/${totalChecks})`,
      fill: c.green,
      fontSize: svgCaptionSize,
      fontWeight: weight.bold,
      anchor: "middle",
    });
    curY += gateH + pad;
  } else {
    curY = curY - rowGap + pad;
  }

  return {
    uri: buildWhiteboardSvgUri({
      width,
      height: Math.max(150, curY),
      background: boardBg,
      grid: {
        color: gridColor,
        spacing: space[16],
        opacity: whiteboardGridOpacity,
      },
      boxes,
      arrows,
      paths,
      texts,
    }),
    width,
    height: Math.max(150, curY),
  };
}

/** Host surface where the whiteboard is mounted (keeps chat-inline pluggable later). */
type WhiteboardSurface = "task-panel" | "chat-inline" | "detail-pane";

export interface TaskWhiteboardViewProps {
  model: TaskWhiteboardModel;
  panelWidth: number;
  surface?: WhiteboardSurface;
  initialStepIndex?: number;
  onStepChange?: (index: number, step: WhiteboardStep) => void;
  dependsOn?: readonly TaskDependencyView[];
  dependents?: readonly TaskDependencyView[];
  onSelectTask?: (taskId: string) => void;
}

export function TaskWhiteboardView(props: TaskWhiteboardViewProps) {
  const c = colors();
  const el = () => nextElevation(c());
  const selectedIndex = signal(props.initialStepIndex ?? 0);
  const detailsOpen = signal(false);
  const expanded = signal(false);

  effect(() => {
    const count = props.model.steps.length;
    if (selectedIndex() >= count) {
      selectedIndex.set(0);
    }
  });

  const selectStep = (idx: number) => {
    selectedIndex.set(idx);
    const step = props.model.steps[idx];
    if (step) props.onStepChange?.(idx, step);
  };

  const isWide = () => props.panelWidth >= wideThreshold;
  const steps = () => props.model.steps;
  const hasSceneScript = () => Boolean(props.model.sceneScript);
  const activeStep = (): WhiteboardStep | undefined =>
    steps()[selectedIndex()] ?? steps()[0];

  const boardBg = () => (el().isDark ? el().popover : el().recessed);
  const gridColor = () => c().muted;

  const buildDiagramForWidth = (
    targetWidth: number,
    forceWide: boolean,
    reserveTopRight: boolean,
  ) => {
    const step = activeStep();
    if (!step) return null;
    if (props.model.sceneScript) {
      const h = Math.round((targetWidth * 9) / 16);
      const hues = nextIconHues(el().isDark);
      return {
        uri: renderWhiteboardSceneSvgUri(
          props.model.sceneScript,
          selectedIndex(),
          {
            background: boardBg(),
            gridColor: gridColor(),
            ink: c().ink,
            muted: c().muted,
            cardBg: el().card,
            blue: c().blue,
            green: c().green,
            amber: c().warning,
            red: c().red,
            violet: hues.violet,
            isDark: el().isDark,
          },
        ),
        width: targetWidth,
        height: h,
      };
    }
    if (forceWide) {
      return buildWideSemanticSvg({
        model: props.model,
        width: targetWidth,
        reserveTopRight,
        c: c(),
        el: el(),
        boardBg: boardBg(),
        gridColor: gridColor(),
      });
    }
    return buildNarrowSemanticSvg({
      model: props.model,
      width: targetWidth,
      c: c(),
      el: el(),
      boardBg: boardBg(),
      gridColor: gridColor(),
    });
  };

  const svgDiagram = () => {
    const w = isWide()
      ? Math.max(wideCanvasMinW, Math.round(props.panelWidth - 48))
      : Math.max(
          narrowCanvasMinW,
          Math.min(narrowCanvasMaxW, Math.round(props.panelWidth - 48)),
        );
    return buildDiagramForWidth(w, isWide(), true);
  };

  const modalDiagram = () =>
    buildDiagramForWidth(modalCanvasWidth, true, false);

  const summaryHeadline = () => {
    if (hasSceneScript()) {
      return activeStep()?.title ?? props.model.title;
    }
    const core = primarySemanticSteps(props.model);
    if (core.length <= 1) return core[0]?.title ?? props.model.title;
    return core.map((s) => s.title).join(" · ");
  };

  const summaryBody = () => {
    if (hasSceneScript()) {
      return activeStep()?.caption ?? "";
    }
    const first = primarySemanticSteps(props.model)[0];
    return first?.caption ?? "";
  };

  const activePalette = () => {
    const step = activeStep();
    return stepPalette(step?.tone ?? "blue", c(), el());
  };

  const allChecks = () => steps().flatMap((s) => s.checks);

  const allFiles = () => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const s of steps()) {
      for (const f of s.files) {
        if (!seen.has(f)) {
          seen.add(f);
          out.push(f);
        }
      }
    }
    return out;
  };

  const hasDetails = () =>
    props.model.guardrails.length > 0 ||
    allChecks().length > 0 ||
    allFiles().length > 0 ||
    (props.dependents?.length ?? 0) > 0;

  const detailsSummary = () => {
    const parts: string[] = [];
    if (props.model.guardrails.length > 0) {
      parts.push(
        `${props.model.guardrails.length} ${uiText("taskWhiteboardGuardrails")}`,
      );
    }
    const checks = allChecks();
    if (checks.length > 0) {
      const done = checks.filter((ch) => ch.done).length;
      parts.push(
        `${done}/${checks.length} ${uiText("taskWhiteboardChecklist")}`,
      );
    }
    if (allFiles().length > 0) {
      parts.push(`${allFiles().length} ${uiText("taskWhiteboardFiles")}`);
    }
    if ((props.dependents?.length ?? 0) > 0) {
      parts.push(
        uiText("tasksAfter", { count: props.dependents?.length ?? 0 }),
      );
    }
    return parts.join(" · ");
  };

  return (
    <View testID="next-task-whiteboard" style={{ gap: space[8], minWidth: 0 }}>
      {/* Layer 1: Zero-click semantic whiteboard canvas + optional expand button */}
      <If when={svgDiagram()}>
        {(diagram) => (
          <View
            testID="next-task-whiteboard-canvas"
            style={{
              position: "relative",
              borderRadius: radius.lg,
              backgroundColor: boardBg(),
              overflow: "hidden",
              alignItems: "center",
            }}
          >
            <Image
              src={diagram().uri}
              fadeDuration={0}
              style={{
                width: diagram().width,
                height: diagram().height,
                maxWidth: "100%",
              }}
            />
            <View
              testID="next-task-whiteboard-expand"
              role="button"
              accessibilityLabel={uiText("taskWhiteboardExpand")}
              onPress={() => expanded.set(true)}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                position: "absolute",
                top: space[8],
                right: space[8],
                paddingVertical: space[2],
                paddingHorizontal: space[8],
                borderRadius: radius.sm,
                backgroundColor: el().card,
                opacity: opacity.hover,
                cursor: "pointer",
                ...el().cardStyle,
              }}
            >
              <NextText
                variant="caption"
                tone="mutedInk"
                weight={weight.medium}
              >
                {`⤢ ${uiText("taskWhiteboardExpand")}`}
              </NextText>
            </View>
          </View>
        )}
      </If>

      {/* Layer 2: Single-sentence summary caption (stepper only for declarative scene scripts) */}
      <If when={activeStep()}>
        <View
          testID="next-task-whiteboard-caption"
          style={{
            ...row,
            alignItems: "stretch",
            gap: space[12],
            paddingVertical: space[8],
            paddingHorizontal: space[12],
            borderRadius: radius.md,
            backgroundColor: el().isDark ? el().recessed : c().selectedSoft,
          }}
        >
          <View
            style={{
              width: captionBarWidth,
              borderRadius: radius.pill,
              backgroundColor: hasSceneScript()
                ? activePalette().stroke
                : c().green,
              flexShrink: 0,
            }}
          />
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
              }}
            >
              <NextText
                variant="caption"
                tone="ink"
                weight={weight.strong}
                lines={1}
                style={{ flex: 1, minWidth: 0 }}
              >
                {summaryHeadline()}
              </NextText>
              <If when={hasSceneScript() && steps().length > 1}>
                <View
                  testID="next-task-whiteboard-stepper"
                  style={{ ...row, gap: space[4], flexShrink: 0 }}
                >
                  <View
                    testID="next-whiteboard-prev"
                    role="button"
                    accessibilityLabel="Previous step"
                    onPress={() =>
                      selectStep(
                        (selectedIndex() - 1 + steps().length) % steps().length,
                      )
                    }
                    hoverStyle={{ backgroundColor: c().selected }}
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      width: stepIndexBadgeSize,
                      height: stepIndexBadgeSize,
                      borderRadius: radius.sm,
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      ‹
                    </NextText>
                  </View>
                  <NextText variant="caption" tone="muted" mono tabular>
                    {`${selectedIndex() + 1}/${steps().length}`}
                  </NextText>
                  <View
                    testID="next-whiteboard-next"
                    role="button"
                    accessibilityLabel="Next step"
                    onPress={() =>
                      selectStep((selectedIndex() + 1) % steps().length)
                    }
                    hoverStyle={{ backgroundColor: c().selected }}
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      width: stepIndexBadgeSize,
                      height: stepIndexBadgeSize,
                      borderRadius: radius.sm,
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      ›
                    </NextText>
                  </View>
                </View>
              </If>
            </View>
            <If when={summaryBody()}>
              {(body) => (
                <NextText variant="small" tone="mutedInk" lines={2}>
                  {body()}
                </NextText>
              )}
            </If>
          </View>
        </View>
      </If>

      {/* Quiet 1-line progressive disclosure bar (collapsed by default) */}
      <If when={hasDetails()}>
        <View style={{ gap: space[8] }}>
          <View
            testID="next-task-whiteboard-details-toggle"
            role="button"
            accessibilityState={{ expanded: detailsOpen() }}
            onPress={() => detailsOpen.set(!detailsOpen())}
            hoverStyle={{ backgroundColor: c().selectedSoft }}
            focusVisibleStyle={focusRing(c(), "inset")}
            style={{
              ...row,
              justifyContent: "space-between",
              gap: space[8],
              paddingVertical: space[4],
              paddingHorizontal: space[8],
              borderRadius: radius.md,
              cursor: "pointer",
            }}
          >
            <NextText
              variant="caption"
              tone="muted"
              lines={1}
              style={{ flex: 1, minWidth: 0 }}
            >
              {detailsSummary()}
            </NextText>
            <KubaiIcon
              name={detailsOpen() ? "down" : "right"}
              sm
              tone="faint"
            />
          </View>

          <If when={detailsOpen()}>
            <View
              testID="next-task-whiteboard-details-body"
              style={{ gap: space[12], paddingHorizontal: space[8] }}
            >
              <If when={props.model.guardrails.length > 0}>
                <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
                  <Each
                    of={props.model.guardrails}
                    key={(g, i) => `${i}:${g.text}`}
                  >
                    {(rail) => (
                      <View
                        style={{
                          ...row,
                          gap: space[4],
                          paddingVertical: space[2],
                          paddingHorizontal: space[8],
                          borderRadius: radius.sm,
                          backgroundColor: el().isDark
                            ? el().recessed
                            : c().selectedSoft,
                        }}
                      >
                        <View
                          style={{
                            width: guardrailDotSize,
                            height: guardrailDotSize,
                            borderRadius: radius.pill,
                            backgroundColor: guardrailToneColor(
                              rail().tone,
                              c(),
                            ),
                          }}
                        />
                        <NextText variant="caption" tone="mutedInk">
                          {rail().text}
                        </NextText>
                      </View>
                    )}
                  </Each>
                </View>
              </If>

              <If when={allChecks().length > 0}>
                <View style={{ gap: space[4] }}>
                  <Each
                    of={allChecks().slice(0, 6)}
                    key={(ch, i) => `${i}:${ch.text}`}
                  >
                    {(ch) => (
                      <View
                        style={{
                          ...row,
                          alignItems: "flex-start",
                          gap: space[8],
                          minWidth: 0,
                        }}
                      >
                        <NextText
                          variant="caption"
                          tone={ch().done ? "green" : "faint"}
                          mono
                        >
                          {ch().done ? "✓" : "○"}
                        </NextText>
                        <NextText
                          variant="caption"
                          tone={ch().done ? "muted" : "ink"}
                          lines={2}
                          style={{ flex: 1, minWidth: 0 }}
                        >
                          {ch().text}
                        </NextText>
                      </View>
                    )}
                  </Each>
                </View>
              </If>

              <If when={allFiles().length > 0}>
                <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
                  <Each of={allFiles().slice(0, 6)} key={(f) => f}>
                    {(file) => (
                      <View
                        style={{
                          paddingVertical: space[2],
                          paddingHorizontal: space[4],
                          borderRadius: radius.sm,
                          backgroundColor: c().selectedSoft,
                        }}
                      >
                        <NextText variant="caption" tone="mutedInk" mono>
                          {fileBasename(file())}
                        </NextText>
                      </View>
                    )}
                  </Each>
                </View>
              </If>

              <If when={(props.dependents?.length ?? 0) > 0}>
                <View style={{ gap: space[2] }}>
                  <Each
                    of={(props.dependents ?? []).slice(0, 4)}
                    key={(d) => d.taskId}
                  >
                    {(dep) => (
                      <View
                        role="button"
                        onPress={() => props.onSelectTask?.(dep().taskId)}
                        hoverStyle={{ backgroundColor: c().selectedSoft }}
                        focusVisibleStyle={focusRing(c(), "inset")}
                        style={{
                          ...row,
                          gap: space[4],
                          paddingVertical: space[2],
                          paddingHorizontal: space[4],
                          borderRadius: radius.sm,
                          cursor: "pointer",
                        }}
                      >
                        <TaskGlyph status={dep().status} />
                        <NextText variant="caption" tone="faint" mono>
                          {`#${dep().number}`}
                        </NextText>
                        <NextText
                          variant="caption"
                          lines={1}
                          style={{ flex: 1, minWidth: 0 }}
                        >
                          {dep().title}
                        </NextText>
                        <KubaiIcon name="right" sm tone="faint" />
                      </View>
                    )}
                  </Each>
                </View>
              </If>
            </View>
          </If>
        </View>
      </If>

      {/* Optional expanded fullscreen whiteboard modal (reusable by chat-inline later) */}
      <If when={expanded()}>
        <NextFullscreenOverlay
          dismissible
          overFocused
          onDismiss={() => expanded.set(false)}
        >
          <View
            testID="next-task-whiteboard-modal"
            role="dialog"
            accessibilityLabel={props.model.title}
            onPress={() => expanded.set(false)}
            style={{
              ...fill,
              alignItems: "center",
              justifyContent: "center",
              padding: space[24],
              // design-value: subtle dimmed modal backdrop matching Next UI overlays
              backgroundColor: "rgba(10, 10, 12, 0.56)",
            }}
          >
            <View
              onPress={() => {}}
              style={{
                width: "100%",
                maxWidth: modalShellMaxWidth,
                borderRadius: radius.lg,
                overflow: "hidden",
                ...el().popoverStyle,
              }}
            >
              <View
                style={{
                  ...row,
                  justifyContent: "space-between",
                  gap: space[12],
                  paddingVertical: space[12],
                  paddingHorizontal: space[16],
                  backgroundColor: el().recessed,
                }}
              >
                <NextText
                  variant="small"
                  tone="ink"
                  weight={weight.strong}
                  lines={1}
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {props.model.title}
                </NextText>
                <View
                  testID="next-task-whiteboard-modal-close"
                  role="button"
                  accessibilityLabel={uiText("taskWhiteboardClose")}
                  onPress={() => expanded.set(false)}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    paddingVertical: space[4],
                    paddingHorizontal: space[8],
                    borderRadius: radius.sm,
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="caption"
                    tone="mutedInk"
                    weight={weight.medium}
                  >
                    {uiText("taskWhiteboardClose")}
                  </NextText>
                </View>
              </View>
              <If when={modalDiagram()}>
                {(diagram) => (
                  <View
                    style={{
                      padding: space[16],
                      backgroundColor: boardBg(),
                      alignItems: "center",
                    }}
                  >
                    <Image
                      src={diagram().uri}
                      fadeDuration={0}
                      style={{
                        width: diagram().width,
                        height: diagram().height,
                        maxWidth: "100%",
                      }}
                    />
                  </View>
                )}
              </If>
            </View>
          </View>
        </NextFullscreenOverlay>
      </If>
    </View>
  );
}
