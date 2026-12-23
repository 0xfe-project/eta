import type { TranscriptItem } from "../contract";
import { showsNow } from "../render/steps";

function wrappedRows(text: string, width: number): number {
  let rows = 0;
  let from = 0;
  for (let at = 0; at <= text.length; at += 1) {
    if (at < text.length && text[at] !== "\n") continue;
    rows += Math.max(1, Math.ceil((at - from) / Math.max(1, width)));
    from = at + 1;
  }
  return rows;
}

export function estimatedRows(
  item: TranscriptItem,
  width: number,
  expanded: boolean,
  previewLines: number,
): number {
  switch (item.kind) {
    case "user":
    case "text":
    case "voice":
      return wrappedRows(item.text, width);
    case "thinking":
    case "summary":
      return expanded ? wrappedRows(item.text, width) + 1 : 1;
    case "tool":
      return 1 + previewLines;
    case "files":
      return item.attachments.length;
    case "steps":
      return showsNow(item) ? 2 : 1;
    case "notice":
      return wrappedRows(item.text, width);
    case "author":
    case "outcome":
      return 1;
  }
}
