import type { TranscriptItem } from "../contract";
import type { DrawContext, DrawnItem } from "./context";
import { Box } from "ink";
import { draw } from "./lines";
import { attachmentLine } from "./user";

type FilesItem = Extract<TranscriptItem, { kind: "files" }>;

export function drawFiles(item: FilesItem, context: DrawContext): DrawnItem {
  const node = (
    <Box flexDirection="column">
      {item.attachments.map((file) => attachmentLine(file, context))}
    </Box>
  );
  return {
    lines: draw(node, context.width),
    source: item.attachments.map((file) => file.name).join("\n"),
    foldable: false,
  };
}
