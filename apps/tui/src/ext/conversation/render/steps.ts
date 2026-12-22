import type { StepItem, ToolItem, TranscriptItem } from "../contract";
import type { DrawContext, DrawnItem } from "./context";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { truncateToWidth as cut } from "../../../ui/text-width";
import { linesOf } from "./lines";
import { toolSource, toolTitle } from "./tool";

type StepsItem = Extract<TranscriptItem, { kind: "steps" }>;

const FOLDED_MARK = "▸";
const UNFOLDED_MARK = "▾";

export function drawSteps(item: StepsItem, context: DrawContext): DrawnItem {
  const { styles, width } = context;
  const mark = context.expanded ? UNFOLDED_MARK : FOLDED_MARK;
  const [words, failures] = stepsWords(item, context, visibleWidth(`${mark} `));
  const line =
    styles.muted(`${mark} ${words}`) +
    (failures === "" ? "" : styles.error(failures));
  return {
    lines: linesOf(
      [
        visibleWidth(line) <= width
          ? line
          : truncateToWidth(line, Math.max(1, width), "…"),
      ],
      width,
    ),
    source: item.steps.map(stepSource).join("\n\n"),
    foldable: true,
  };
}

function stepsWords(
  item: StepsItem,
  context: DrawContext,
  markWidth: number,
): [string, string] {
  const { t } = context;
  const tools = item.steps.filter(
    (step): step is ToolItem => step.kind === "tool",
  );
  const count = tools.length;
  const last = tools.at(-1);
  if (item.replying && last?.tool.status === "running") {
    const room =
      context.width -
      markWidth -
      visibleWidth(t("stepsRunning", { title: "", count }));
    const title = cut(toolTitle(last.tool, t), Math.max(1, room));
    return [t("stepsRunning", { title, count }), ""];
  }
  if (item.replying)
    return [
      count === 1 ? t("stepsWorkingOne") : t("stepsWorking", { count }),
      "",
    ];
  const used = count === 1 ? t("stepsUsedOne") : t("stepsUsed", { count });
  const failed = tools.filter((step) => step.tool.status === "failed").length;
  if (failed === 0) return [used, ""];
  return [used + t("stepsSeparator"), t("stepsFailed", { count: failed })];
}

function stepSource(step: StepItem): string {
  return step.kind === "tool" ? toolSource(step) : step.text;
}
