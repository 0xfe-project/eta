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
  focusRing,
  nextElevation,
  nextIconHues,
  row,
} from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextText, TaskGlyph } from "../../ui";

// design-value: responsive threshold matching right-sidebar wide whiteboard mode
const wideThreshold = 480;
// design-value: whiteboard SVG canvas geometry in narrow and wide modes
const narrowCanvasMinW = 240;
const narrowCanvasMaxW = 420;
const narrowCanvasHeight = 176;
const wideCanvasMinW = 440;
const wideCanvasHeight = 232;
// design-value: Apple Freeform micro-dot grid subtlety (0.16 opacity)
const whiteboardGridOpacity = 0.16;
const stepIndexBadgeSize = 20;
// design-value: 6px guardrail dot matches seg-control status dot
const guardrailDotSize = 6;
const captionBarWidth = border.thick;
// design-value: SVG text sizes matching typeScale caption (10px) and small (12px)
const svgCaptionSize = 10;
const svgSmallSize = 12;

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

function buildNarrowStepSvg(params: {
  model: TaskWhiteboardModel;
  step: WhiteboardStep;
  stepIndex: number;
  width: number;
  c: ReturnType<ReturnType<typeof colors>>;
  el: ReturnType<typeof nextElevation>;
  boardBg: string;
  gridColor: string;
}): { uri: string; width: number; height: number } {
  const { model, step, stepIndex, width, c, el, boardBg, gridColor } = params;
  const isDark = el.isDark;
  const height = narrowCanvasHeight;
  const boxes: WhiteboardSvgBox[] = [];
  const arrows: WhiteboardSvgArrow[] = [];
  const texts: WhiteboardSvgText[] = [];
  const palette = stepPalette(step.tone, c, el);
  const pad = 16;
  const contentTop = 14;

  const availH = height - contentTop - pad;
  const flowNodes = step.flowNodes.slice(0, 3);

  if (flowNodes.length >= 2) {
    const count = flowNodes.length;
    texts.push({
      x: pad,
      y: contentTop + 10,
      text: `Step ${stepIndex + 1}/${model.steps.length} · ${truncateLabel(step.title, Math.floor((width - 88) / 6.5))}`,
      fill: palette.ink,
      fontSize: svgCaptionSize,
      fontWeight: weight.bold,
    });

    if (count === 3) {
      const gap = space[24];
      const topBoxW = Math.max(92, Math.floor((width - pad * 2 - gap) / 2));
      const topBoxH = 48;
      const topY = contentTop + 22;
      const topUnits = Math.max(8, Math.floor((topBoxW - 14) / 6.4));

      for (let idx = 0; idx < 2; idx++) {
        const bx = pad + idx * (topBoxW + gap);
        boxes.push({
          x: bx,
          y: topY,
          w: topBoxW,
          h: topBoxH,
          fill: idx === 1 ? c.warningFill : palette.fill,
          fillOpacity: isDark ? 0.85 : 0.94,
          stroke: idx === 1 ? c.warning : palette.stroke,
          strokeWidth: 1.6,
          dashed: idx === 1,
          seed: stepIndex * 19 + idx + 3,
        });
        const lines = wrapSvgLines(flowNodes[idx]!, topUnits, 2);
        const startY =
          lines.length === 1 ? topY + topBoxH / 2 + 4 : topY + topBoxH / 2 - 2;
        lines.forEach((line, lIdx) => {
          texts.push({
            x: bx + topBoxW / 2,
            y: startY + lIdx * 13,
            text: line,
            fill: c.ink,
            fontSize: svgCaptionSize,
            fontWeight: weight.strong,
            anchor: "middle",
          });
        });
      }

      arrows.push({
        x1: pad + topBoxW + 2,
        y1: topY + topBoxH / 2,
        x2: pad + topBoxW + gap - 3,
        y2: topY + topBoxH / 2,
        stroke: c.warning,
        strokeWidth: 1.6,
        seed: stepIndex * 23 + 7,
      });

      const botW = Math.min(width - pad * 2, Math.floor(width * 0.72));
      const botH = 44;
      const botX = Math.floor((width - botW) / 2);
      const botY = topY + topBoxH + 24;

      arrows.push({
        x1: pad + topBoxW + gap + Math.floor(topBoxW / 2),
        y1: topY + topBoxH + 2,
        x2: botX + botW - 18,
        y2: botY - 3,
        stroke: c.green,
        strokeWidth: 1.6,
        seed: stepIndex * 29 + 11,
      });

      boxes.push({
        x: botX,
        y: botY,
        w: botW,
        h: botH,
        fill: c.greenFill,
        fillOpacity: isDark ? 0.85 : 0.94,
        stroke: c.green,
        strokeWidth: 1.6,
        seed: stepIndex * 31 + 13,
      });
      texts.push({
        x: botX + botW / 2,
        y: botY + botH / 2 + 4,
        text: `${truncateLabel(flowNodes[2]!, Math.max(10, Math.floor((botW - 22) / 6.4)))} ✓`,
        fill: c.green,
        fontSize: svgCaptionSize,
        fontWeight: weight.bold,
        anchor: "middle",
      });
    } else {
      const gap = space[24];
      const boxW = Math.max(
        76,
        Math.floor((width - pad * 2 - gap * (count - 1)) / count),
      );
      const boxH = Math.min(68, availH - 30);
      const boxY = contentTop + Math.floor((availH - boxH) / 2) + 8;
      const maxUnits = Math.max(8, Math.floor((boxW - 16) / 6.2));

      flowNodes.forEach((label, idx) => {
        const bx = pad + idx * (boxW + gap);
        boxes.push({
          x: bx,
          y: boxY,
          w: boxW,
          h: boxH,
          fill: palette.fill,
          fillOpacity: isDark ? 0.85 : 0.94,
          stroke: palette.stroke,
          strokeWidth: idx === 0 ? 1.8 : 1.5,
          seed: stepIndex * 19 + idx + 3,
        });
        const lines = wrapSvgLines(label, maxUnits, 2);
        const startY =
          lines.length === 1 ? boxY + boxH / 2 + 4 : boxY + boxH / 2 - 2;
        lines.forEach((line, lIdx) => {
          texts.push({
            x: bx + boxW / 2,
            y: startY + lIdx * 13,
            text: line,
            fill: c.ink,
            fontSize: svgCaptionSize,
            fontWeight: weight.strong,
            anchor: "middle",
          });
        });
        if (idx < count - 1) {
          arrows.push({
            x1: bx + boxW + 2,
            y1: boxY + boxH / 2,
            x2: bx + boxW + gap - 3,
            y2: boxY + boxH / 2,
            stroke: palette.stroke,
            strokeWidth: 1.6,
            seed: stepIndex * 23 + idx + 7,
          });
        }
      });
    }
  } else {
    const subItems =
      step.files.length > 0
        ? step.files.slice(0, 3).map(fileBasename)
        : step.checks
            .slice(0, 3)
            .map((ch) => `${ch.done ? "✓ " : "○ "}${ch.text}`);

    if (subItems.length > 0) {
      const leftW = Math.floor((width - pad * 2 - 26) * 0.46);
      const rightX = pad + leftW + 26;
      const rightW = width - pad - rightX;
      const mainH = Math.min(72, availH - 8);
      const mainY = contentTop + Math.floor((availH - mainH) / 2);

      boxes.push({
        x: pad,
        y: mainY,
        w: leftW,
        h: mainH,
        fill: palette.fill,
        fillOpacity: isDark ? 0.85 : 0.94,
        stroke: palette.stroke,
        strokeWidth: 2,
        seed: stepIndex * 17 + 5,
      });
      texts.push({
        x: pad + 10,
        y: mainY + 20,
        text: `STEP ${stepIndex + 1}`,
        fill: palette.ink,
        fontSize: svgCaptionSize,
        fontWeight: weight.bold,
      });
      texts.push({
        x: pad + 10,
        y: mainY + 40,
        text: truncateLabel(
          step.title,
          Math.max(8, Math.floor((leftW - 20) / 7)),
        ),
        fill: c.ink,
        fontSize: svgCaptionSize,
        fontWeight: weight.strong,
      });

      const subGap = space[8];
      const subH = Math.min(
        26,
        Math.floor((availH - subGap * (subItems.length - 1)) / subItems.length),
      );
      const totalSubH = subItems.length * subH + (subItems.length - 1) * subGap;
      const subStartY = contentTop + Math.floor((availH - totalSubH) / 2);

      subItems.forEach((itemLabel, idx) => {
        const sy = subStartY + idx * (subH + subGap);
        boxes.push({
          x: rightX,
          y: sy,
          w: rightW,
          h: subH,
          fill: el.card,
          fillOpacity: 0.92,
          stroke: c.strong,
          strokeWidth: 1.2,
          seed: stepIndex * 29 + idx + 11,
        });
        texts.push({
          x: rightX + 8,
          y: sy + Math.floor(subH / 2) + 4,
          text: truncateLabel(
            itemLabel,
            Math.max(8, Math.floor((rightW - 16) / 6.5)),
          ),
          fill: c.mutedInk,
          fontSize: svgCaptionSize,
          fontWeight: weight.medium,
        });
        arrows.push({
          x1: pad + leftW + 2,
          y1: mainY + mainH / 2,
          x2: rightX - 3,
          y2: sy + subH / 2,
          stroke: palette.stroke,
          strokeWidth: 1.4,
          opacity: opacity.hover,
          seed: stepIndex * 31 + idx + 13,
        });
      });
    } else {
      const boxW = width - pad * 2;
      const boxH = Math.min(80, availH - 12);
      const boxY = contentTop + Math.floor((availH - boxH) / 2);
      boxes.push({
        x: pad,
        y: boxY,
        w: boxW,
        h: boxH,
        fill: palette.fill,
        fillOpacity: isDark ? 0.85 : 0.94,
        stroke: palette.stroke,
        strokeWidth: 2,
        seed: stepIndex * 13 + 7,
      });
      texts.push({
        x: pad + 14,
        y: boxY + 24,
        text: `STEP ${stepIndex + 1} / ${model.steps.length}`,
        fill: palette.ink,
        fontSize: svgCaptionSize,
        fontWeight: weight.bold,
      });
      texts.push({
        x: pad + 14,
        y: boxY + 48,
        text: truncateLabel(
          step.title,
          Math.max(12, Math.floor((boxW - 28) / 7.5)),
        ),
        fill: c.ink,
        fontSize: svgSmallSize,
        fontWeight: weight.strong,
      });
    }
  }

  return {
    uri: buildWhiteboardSvgUri({
      width,
      height,
      background: boardBg,
      grid: {
        color: gridColor,
        spacing: space[16],
        opacity: whiteboardGridOpacity,
      },
      boxes,
      arrows,
      texts,
    }),
    width,
    height,
  };
}

function buildWidePanoramicSvg(params: {
  model: TaskWhiteboardModel;
  activeIndex: number;
  width: number;
  c: ReturnType<ReturnType<typeof colors>>;
  el: ReturnType<typeof nextElevation>;
  boardBg: string;
  gridColor: string;
}): { uri: string; width: number; height: number } {
  const { model, activeIndex, width, c, el, boardBg, gridColor } = params;
  const isDark = el.isDark;
  const height = wideCanvasHeight;
  const boxes: WhiteboardSvgBox[] = [];
  const arrows: WhiteboardSvgArrow[] = [];
  const texts: WhiteboardSvgText[] = [];
  const pad = 18;
  const stepRowTop = 18;

  // 2-column panoramic hand-drawn step frames + bottom convergence gate (Apple HIG breathing room)
  const visibleSteps = model.steps.slice(0, 4);
  const cols = visibleSteps.length === 1 ? 1 : 2;
  const rows = Math.ceil(visibleSteps.length / cols);
  const showGate = visibleSteps.length >= 2;
  const gateH = showGate ? 32 : 0;
  const gateGap = showGate ? 24 : 0;
  const colGap = space[16];
  const rowGap = space[12];
  const stepW = Math.floor((width - pad * 2 - colGap * (cols - 1)) / cols);
  const gridAvailH = height - stepRowTop - gateH - gateGap - 16;
  const stepH = Math.max(
    68,
    Math.floor((gridAvailH - rowGap * (rows - 1)) / rows),
  );

  const colBottom: number[] = [];

  visibleSteps.forEach((step, idx) => {
    const col = idx % cols;
    const rowIdx = Math.floor(idx / cols);
    const bx = pad + col * (stepW + colGap);
    const by = stepRowTop + rowIdx * (stepH + rowGap);
    colBottom[col] = by + stepH;
    const active = idx === activeIndex;
    const palette = stepPalette(step.tone, c, el);

    boxes.push({
      x: bx,
      y: by,
      w: stepW,
      h: stepH,
      fill: active ? palette.fill : el.card,
      fillOpacity: active ? (isDark ? 0.88 : 0.96) : 0.82,
      stroke: active ? palette.stroke : c.strong,
      strokeWidth: active ? 1.8 : 1.2,
      dashed: !active,
      seed: idx * 17 + 9,
    });

    const titleLines = wrapSvgLines(
      `${idx + 1}. ${step.title}`,
      Math.max(14, Math.floor((stepW - 24) / 6.2)),
      2,
    );
    titleLines.forEach((line, lIdx) => {
      texts.push({
        x: bx + 12,
        y: by + 20 + lIdx * 14,
        text: line,
        fill: active ? palette.ink : c.ink,
        fontSize: svgCaptionSize,
        fontWeight: weight.bold,
      });
    });

    const metaY = by + stepH - 12;
    const subText =
      step.files.length > 0
        ? step.files.slice(0, 2).map(fileBasename).join(" · ")
        : step.checks.length > 0
          ? `${step.checks.filter((ch) => ch.done).length}/${step.checks.length} ✓`
          : "";
    if (subText) {
      texts.push({
        x: bx + 12,
        y: metaY,
        text: truncateLabel(
          subText,
          Math.max(14, Math.floor((stepW - 24) / 6)),
        ),
        fill: c.muted,
        fontSize: svgCaptionSize,
        fontWeight: weight.medium,
      });
    }
  });

  if (showGate) {
    const gridBottom = stepRowTop + rows * stepH + (rows - 1) * rowGap;
    const gateW = Math.min(width - pad * 2, 260);
    const gateX = Math.floor((width - gateW) / 2);
    const gateY = gridBottom + gateGap;

    const leftStartY = colBottom[0] ?? gridBottom;
    arrows.push({
      x1: pad + Math.floor(stepW / 2),
      y1: leftStartY + 2,
      x2: gateX + 24,
      y2: gateY - 3,
      stroke: c.green,
      strokeWidth: 1.5,
      dashed: true,
      seed: 211,
    });
    if (cols > 1 && colBottom[1] !== undefined) {
      arrows.push({
        x1: pad + stepW + colGap + Math.floor(stepW / 2),
        y1: colBottom[1] + 2,
        x2: gateX + gateW - 24,
        y2: gateY - 3,
        stroke: c.muted,
        strokeWidth: 1.5,
        dashed: true,
        seed: 217,
      });
    }

    boxes.push({
      x: gateX,
      y: gateY,
      w: gateW,
      h: gateH,
      fill: c.greenFill,
      fillOpacity: isDark ? 0.85 : 0.94,
      stroke: c.green,
      strokeWidth: 1.8,
      seed: 223,
    });
    const totalChecks = model.steps.reduce(
      (acc, s) => acc + s.checks.length,
      0,
    );
    const doneChecks = model.steps.reduce(
      (acc, s) => acc + s.checks.filter((ch) => ch.done).length,
      0,
    );
    texts.push({
      x: gateX + gateW / 2,
      y: gateY + gateH / 2 + 4,
      text:
        totalChecks > 0
          ? `✓ Verify & confirm (${doneChecks}/${totalChecks})`
          : "✓ Verify & confirm",
      fill: c.green,
      fontSize: svgCaptionSize,
      fontWeight: weight.bold,
      anchor: "middle",
    });
  }

  return {
    uri: buildWhiteboardSvgUri({
      width,
      height,
      background: boardBg,
      grid: {
        color: gridColor,
        spacing: space[16],
        opacity: whiteboardGridOpacity,
      },
      boxes,
      arrows,
      texts,
    }),
    width,
    height,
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
  const activeStep = (): WhiteboardStep | undefined =>
    steps()[selectedIndex()] ?? steps()[0];

  const boardBg = () => (el().isDark ? el().popover : el().recessed);
  const gridColor = () => c().muted;

  const svgDiagram = () => {
    const step = activeStep();
    if (!step) return null;
    if (props.model.sceneScript) {
      const w = isWide()
        ? Math.max(wideCanvasMinW, Math.round(props.panelWidth - 48))
        : Math.max(
            narrowCanvasMinW,
            Math.min(narrowCanvasMaxW, Math.round(props.panelWidth - 48)),
          );
      const h = Math.round((w * 9) / 16);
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
        width: w,
        height: h,
      };
    }
    if (isWide()) {
      const w = Math.max(wideCanvasMinW, Math.round(props.panelWidth - 48));
      return buildWidePanoramicSvg({
        model: props.model,
        activeIndex: selectedIndex(),
        width: w,
        c: c(),
        el: el(),
        boardBg: boardBg(),
        gridColor: gridColor(),
      });
    }
    const w = Math.max(
      narrowCanvasMinW,
      Math.min(narrowCanvasMaxW, Math.round(props.panelWidth - 48)),
    );
    return buildNarrowStepSvg({
      model: props.model,
      step,
      stepIndex: selectedIndex(),
      width: w,
      c: c(),
      el: el(),
      boardBg: boardBg(),
      gridColor: gridColor(),
    });
  };

  const activePalette = () => {
    const step = activeStep();
    return stepPalette(step?.tone ?? "blue", c(), el());
  };

  const allChecks = () => {
    const step = activeStep();
    if (step && step.checks.length > 0) return step.checks;
    return steps().flatMap((s) => s.checks);
  };

  const allFiles = () => {
    const step = activeStep();
    if (step && step.files.length > 0) return step.files;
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

  return (
    <View testID="next-task-whiteboard" style={{ gap: space[12], minWidth: 0 }}>
      {/* Native wrapping guardrail pills above canvas (zero truncation) */}
      <If when={props.model.guardrails.length > 0}>
        <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
          <Each of={props.model.guardrails} key={(g, i) => `${i}:${g.text}`}>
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
                    backgroundColor: guardrailToneColor(rail().tone, c()),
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

      {/* Hand-drawn SVG whiteboard surface */}
      <If when={svgDiagram()}>
        {(diagram) => (
          <View
            testID="next-task-whiteboard-canvas"
            style={{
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
          </View>
        )}
      </If>

      {/* Highlighted 1-sentence caption for active step (borderless Apple tonal callout) */}
      <If when={activeStep()}>
        {(step) => (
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
                backgroundColor: activePalette().stroke,
                flexShrink: 0,
              }}
            />
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <View style={{ ...row, gap: space[4] }}>
                <NextText
                  variant="caption"
                  weight={weight.strong}
                  mono
                  style={{ color: activePalette().ink }}
                >
                  {uiText("taskWhiteboardStep", { index: selectedIndex() + 1 })}
                </NextText>
                <NextText
                  variant="caption"
                  tone="ink"
                  weight={weight.strong}
                  lines={1}
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {step().title}
                </NextText>
              </View>
              <NextText variant="small" tone="mutedInk" lines={3}>
                {step().caption}
              </NextText>
            </View>
          </View>
        )}
      </If>

      {/* Wide mode: horizontal step selector pills + compact 2-column checklist & files/deps */}
      <If
        when={isWide()}
        else={
          /* Narrow mode: calm borderless clickable step rows */
          <View style={{ gap: space[4] }}>
            <If when={steps().length > 1}>
              <View
                testID="next-task-whiteboard-step-list"
                style={{ gap: space[2] }}
              >
                <Each of={steps()} key={(s) => s.id}>
                  {(step, idx) => {
                    const active = () => selectedIndex() === idx();
                    const pal = () => stepPalette(step().tone, c(), el());
                    return (
                      <View
                        testID={`next-whiteboard-step-${idx()}`}
                        role="button"
                        accessibilityState={{ selected: active() }}
                        onPress={() => selectStep(idx())}
                        hoverStyle={{ backgroundColor: c().selectedSoft }}
                        focusVisibleStyle={focusRing(c(), "inset")}
                        style={{
                          ...row,
                          gap: space[8],
                          paddingVertical: space[8],
                          paddingHorizontal: space[8],
                          borderRadius: radius.md,
                          backgroundColor: active()
                            ? c().selectedSoft
                            : "transparent",
                          cursor: "pointer",
                        }}
                      >
                        <View
                          style={{
                            width: stepIndexBadgeSize,
                            height: stepIndexBadgeSize,
                            borderRadius: radius.pill,
                            backgroundColor: active()
                              ? pal().fill
                              : c().selected,
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                          }}
                        >
                          <NextText
                            variant="caption"
                            weight={weight.strong}
                            mono
                            style={{
                              color: active() ? pal().ink : c().muted,
                            }}
                          >
                            {String(idx() + 1)}
                          </NextText>
                        </View>
                        <NextText
                          variant="caption"
                          tone={active() ? "ink" : "mutedInk"}
                          weight={active() ? weight.strong : weight.medium}
                          lines={2}
                          style={{ flex: 1, minWidth: 0 }}
                        >
                          {step().title}
                        </NextText>
                        <If when={step().checks.length > 0}>
                          <NextText variant="caption" tone="faint" mono>
                            {`${step().checks.filter((ch) => ch.done).length}/${step().checks.length}`}
                          </NextText>
                        </If>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>
          </View>
        }
      >
        {/* Wide mode step pills */}
        <If when={steps().length > 1}>
          <View
            testID="next-task-whiteboard-step-pills"
            style={{ ...row, flexWrap: "wrap", gap: space[4] }}
          >
            <Each of={steps()} key={(s) => s.id}>
              {(step, idx) => {
                const active = () => selectedIndex() === idx();
                const pal = () => stepPalette(step().tone, c(), el());
                return (
                  <View
                    testID={`next-whiteboard-pill-${idx()}`}
                    role="button"
                    accessibilityState={{ selected: active() }}
                    onPress={() => selectStep(idx())}
                    hoverStyle={{ backgroundColor: el().cardHover }}
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      ...row,
                      gap: space[4],
                      height: control.sm,
                      paddingHorizontal: space[8],
                      borderRadius: radius.md,
                      ...(active() ? el().cardStyle : el().cardGhostStyle),
                      borderColor: active() ? pal().stroke : el().surfaceBorder,
                      cursor: "pointer",
                    }}
                  >
                    <NextText
                      variant="caption"
                      weight={weight.strong}
                      mono
                      style={{ color: pal().ink }}
                    >
                      {String(idx() + 1)}
                    </NextText>
                    <NextText
                      variant="caption"
                      tone={active() ? "ink" : "muted"}
                      weight={active() ? weight.strong : weight.medium}
                      lines={1}
                    >
                      {truncateLabel(step().title, 18)}
                    </NextText>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>

        {/* Wide mode compact 2-column checklist & files/dependencies */}
        <If
          when={
            allChecks().length > 0 ||
            allFiles().length > 0 ||
            (props.dependents?.length ?? 0) > 0
          }
        >
          <View
            testID="next-task-whiteboard-columns"
            style={{
              ...row,
              alignItems: "flex-start",
              gap: space[12],
              paddingTop: space[4],
            }}
          >
            {/* Left column: Checklist */}
            <If when={allChecks().length > 0}>
              <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
                <NextText variant="caption" tone="muted" weight={weight.medium}>
                  {uiText("taskWhiteboardChecklist")}
                </NextText>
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
              </View>
            </If>

            {/* Right column: Files & Downstream dependencies */}
            <If
              when={
                allFiles().length > 0 || (props.dependents?.length ?? 0) > 0
              }
            >
              <View style={{ flex: 1, minWidth: 0, gap: space[8] }}>
                <If when={allFiles().length > 0}>
                  <View style={{ gap: space[4] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.medium}
                    >
                      {uiText("taskWhiteboardFiles")}
                    </NextText>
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
                  </View>
                </If>

                <If when={(props.dependents?.length ?? 0) > 0}>
                  <View style={{ gap: space[4] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.medium}
                    >
                      {uiText("tasksAfter", {
                        count: props.dependents?.length ?? 0,
                      })}
                    </NextText>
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
                  </View>
                </If>
              </View>
            </If>
          </View>
        </If>
      </If>
    </View>
  );
}
