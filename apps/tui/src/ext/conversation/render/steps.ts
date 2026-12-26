import type { StepItem, ToolItem, TranscriptItem } from "../contract";
import type { DrawContext, DrawnItem } from "./context";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { truncateToWidth as cut, oneLine } from "../../../ui/text-width";
import { inlinePlain } from "../model/steps";
import { failureReason } from "./failure";
import { linesOf } from "./lines";
import { toolSource, toolTitle } from "./tool";

type StepsItem = Extract<TranscriptItem, { kind: "steps" }>;

const FOLDED_MARK = "▸";
const UNFOLDED_MARK = "▾";
const SEPARATOR = " · ";
const LEAST_TITLE = 4;

export const showsNow = (item: {
  steps: readonly StepItem[];
  keepsSentence: boolean;
}) =>
  item.keepsSentence &&
  item.steps.some((step, at) => at > 0 && step.kind === "text");

export function drawSteps(item: StepsItem, context: DrawContext): DrawnItem {
  const { width } = context;
  const lines = [headLine(item, context), nowLine(item, context)].filter(
    (line) => line !== undefined,
  );
  return {
    lines: linesOf(
      lines.map((line) =>
        visibleWidth(line) <= width
          ? line
          : truncateToWidth(line, Math.max(1, width), "…"),
      ),
      width,
    ),
    source: item.steps.map(stepSource).join("\n\n"),
    foldable: true,
  };
}

const toolsOf = (item: StepsItem) =>
  item.steps.filter((step): step is ToolItem => step.kind === "tool");

function shownTitle(item: StepsItem, context: DrawContext): string | undefined {
  const latest = toolsOf(item).at(-1);
  if (latest === undefined || latest.key === item.silent) return undefined;
  return toolTitle(latest, context.locale);
}

function failures(item: StepsItem, { t }: DrawContext): string | undefined {
  const failed = toolsOf(item).filter((step) => step.tool.status === "failed");
  const last = failed.at(-1);
  if (last === undefined || item.replying) return undefined;
  const count = failed.length;
  const reason = failureReason(last.tool.output ?? "");
  return reason === undefined
    ? t("stepsFailed", { count })
    : t("stepsFailedWhy", { count, reason: oneLine(reason) });
}

function fitted(prefix: string, title: string, width: number): string {
  const room = width - visibleWidth(prefix) - visibleWidth(SEPARATOR);
  return room < LEAST_TITLE ? "" : SEPARATOR + cut(title, room);
}

function onlySentence(item: StepsItem): string | undefined {
  const words = item.steps.filter((step) => step.kind === "text");
  return words.length === 1 && item.steps[0] === words[0]
    ? inlinePlain(words[0]!.text)
    : undefined;
}

function headLine(item: StepsItem, context: DrawContext): string {
  const { styles, width } = context;
  const mark = `${context.expanded ? UNFOLDED_MARK : FOLDED_MARK} `;
  const title = shownTitle(item, context);
  if (item.approval !== undefined) {
    const asked = styles.muted(mark) + styles.warning(item.approval);
    return title === undefined
      ? asked
      : asked + styles.muted(fitted(mark + item.approval, title, width));
  }
  const sentence = onlySentence(item);
  if (sentence === undefined) return countLine(item, context, mark);
  if (item.echoed === true) return toolLine(item, context, mark);
  const head = styles.muted(mark) + styles.text(sentence);
  const failed = failures(item, context);
  if (failed !== undefined) return head + styles.error(SEPARATOR + failed);
  return title === undefined
    ? head
    : head + styles.muted(fitted(mark + sentence, title, width));
}

function toolLine(item: StepsItem, context: DrawContext, mark: string): string {
  const { styles, width } = context;
  const title = shownTitle(item, context);
  if (title === undefined || toolsOf(item).length > 1)
    return countLine(item, context, mark);
  const head = styles.muted(mark + cut(title, width - visibleWidth(mark)));
  const failed = failures(item, context);
  return failed === undefined ? head : head + styles.error(SEPARATOR + failed);
}

function countLine(
  item: StepsItem,
  context: DrawContext,
  mark: string,
): string {
  const { styles, t, width } = context;
  const tools = toolsOf(item);
  const count = tools.length;
  const running = tools.at(-1)?.tool.status === "running";
  const title = shownTitle(item, context);
  const used = count === 1 ? t("stepsUsedOne") : t("stepsUsed", { count });
  if (item.replying && running && title !== undefined && !showsNow(item)) {
    const room =
      width -
      visibleWidth(mark) -
      visibleWidth(t("stepsRunning", { title: "", count }));
    const shown = cut(title, Math.max(1, room));
    return styles.muted(mark + t("stepsRunning", { title: shown, count }));
  }
  if (item.replying && !item.asking && !(running && title === undefined))
    return styles.muted(
      mark +
        (count === 1 ? t("stepsWorkingOne") : t("stepsWorking", { count })),
    );
  const failed = failures(item, context);
  return failed === undefined
    ? styles.muted(mark + used)
    : styles.muted(mark + used + t("stepsSeparator")) + styles.error(failed);
}

function nowLine(item: StepsItem, context: DrawContext): string | undefined {
  if (!showsNow(item)) return undefined;
  const latest = [...item.steps]
    .reverse()
    .find((step) => step.kind === "text")!;
  const sentence = inlinePlain(latest.text);
  const title = shownTitle(item, context);
  const { styles, width } = context;
  return (
    styles.text(sentence) +
    (title === undefined ? "" : styles.muted(fitted(sentence, title, width)))
  );
}

function stepSource(step: StepItem): string {
  return step.kind === "tool" ? toolSource(step) : step.text;
}
