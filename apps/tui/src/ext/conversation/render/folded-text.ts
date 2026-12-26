import type { Paint } from "../../../ui/styles";
import type { TranscriptItem } from "../contract";
import type { DrawContext, DrawnItem } from "./context";
import { concat, indented, wrapped } from "./lines";
import { drawMarkdown } from "./markdown";
import { countLines, linesLabel } from "./text";

type ThinkingItem = Extract<TranscriptItem, { kind: "thinking" }>;
type SummaryItem = Extract<TranscriptItem, { kind: "summary" }>;

export function drawThinking(
  item: ThinkingItem,
  context: DrawContext,
): DrawnItem {
  const { t } = context;
  const title = item.streaming
    ? t("thinkingStreaming")
    : t("thinking", { lines: linesLabel(countLines(item.text), t) });
  return foldedText(title, item.text, context.styles.muted, context);
}

export function drawSummary(
  item: SummaryItem,
  context: DrawContext,
): DrawnItem {
  const { t } = context;
  const lines = linesLabel(countLines(item.text), t);
  const title =
    item.summary === "branch"
      ? t("branch", { lines })
      : t("compaction", { lines });
  return foldedText(title, item.text, context.styles.text, context);
}

function foldedText(
  title: string,
  text: string,
  paint: Paint,
  context: DrawContext,
): DrawnItem {
  const titleLines = wrapped(title, context.width, context.styles.muted);
  const hasText = text.trim() !== "";
  const lines =
    context.expanded && hasText
      ? concat(
          titleLines,
          indented(context.width, (width) =>
            drawMarkdown(text, width, context.styles, paint),
          ),
        )
      : titleLines;
  return { lines, source: text, foldable: hasText };
}
