import type { TranscriptItem } from "../contract";
import type { DrawContext, DrawnItem } from "./context";
import { concat, wrapped } from "./lines";
import { attachmentLabel } from "./user";

type FilesItem = Extract<TranscriptItem, { kind: "files" }>;

export function drawFiles(item: FilesItem, context: DrawContext): DrawnItem {
  return {
    lines: concat(
      ...item.attachments.map((file) =>
        wrapped(
          attachmentLabel(file, context),
          context.width,
          context.styles.muted,
        ),
      ),
    ),
    source: item.attachments.map((file) => file.name).join("\n"),
    foldable: false,
  };
}
