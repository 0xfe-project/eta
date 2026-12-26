import type {
  AuthorDrawing,
  AuthorItem,
  RenderedItem,
  RenderOptions,
  TranscriptItem,
} from "../contract";
import type { DrawContext, DrawnItem } from "./context";
import { contextFor } from "./context";
import { drawFiles } from "./files";
import { drawSummary, drawThinking } from "./folded-text";
import { drawAuthor, drawNotice, drawOutcome } from "./labels";
import { trimBlank } from "./lines";
import { drawMarkdown, drawStreaming } from "./markdown";
import { drawSteps } from "./steps";
import { drawTool } from "./tool";
import { drawUser } from "./user";
import { drawVoice } from "./voice";

export function renderItem(
  item: AuthorItem,
  options: RenderOptions,
): AuthorDrawing;
export function renderItem(
  item: TranscriptItem,
  options: RenderOptions,
): RenderedItem;
export function renderItem(
  item: TranscriptItem,
  options: RenderOptions,
): RenderedItem {
  const context = contextFor(options);
  if (item.kind === "author") {
    const drawn = drawAuthor(item, context);
    return { ...finished(drawn), frame: drawn.frame };
  }
  return finished(drawItem(item, context));
}

function finished(drawn: DrawnItem): RenderedItem {
  const lines = trimBlank(drawn.lines);
  return {
    lines: lines.styled,
    plain: lines.plain,
    source: drawn.source,
    foldable: drawn.foldable,
  };
}

function drawItem(
  item: Exclude<TranscriptItem, AuthorItem>,
  context: DrawContext,
): DrawnItem {
  switch (item.kind) {
    case "user":
      return drawUser(item, context);
    case "voice":
      return drawVoice(item, context);
    case "files":
      return drawFiles(item, context);
    case "thinking":
      return drawThinking(item, context);
    case "text":
      return {
        lines: item.streaming
          ? drawStreaming(item.key, item.text, context.width, context.styles)
          : drawMarkdown(item.text, context.width, context.styles),
        source: item.text,
        foldable: false,
      };
    case "tool":
      return drawTool(item, context);
    case "steps":
      return drawSteps(item, context);
    case "outcome":
      return drawOutcome(item, context);
    case "summary":
      return drawSummary(item, context);
    case "notice":
      return drawNotice(item, context);
  }
}
