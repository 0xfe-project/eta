import type { AttachmentView } from "@eta/client-contracts";
import type { PasteRange, TranscriptItem } from "../contract";
import type { DrawContext, DrawnItem } from "./context";
import { concat, prefixed, wrapped } from "./lines";
import { countLines, formatSize, imageLabel, linesLabel } from "./text";

type UserItem = Extract<TranscriptItem, { kind: "user" }>;

type Stretch =
  | { kind: "words"; text: string }
  | { kind: "paste"; lines: number };

export function drawUser(item: UserItem, context: DrawContext): DrawnItem {
  const { styles, t } = context;
  const words = stretchesOf(item.text, item.pastes)
    .map((stretch) =>
      stretch.kind === "words"
        ? styles.text(stretch.text)
        : styles.muted(t("pasted", { lines: linesLabel(stretch.lines, t) })),
    )
    .join("");
  const extras = [
    ...item.attachments.map((file) => attachmentLabel(file, context)),
    ...item.images.map((image) => imageLabel(image, context.t)),
  ];
  return {
    lines: prefixed(styles.accent("›"), context.width, (width) =>
      concat(
        wrapped(words, width),
        ...extras.map((extra) => wrapped(extra, width, styles.muted)),
      ),
    ),
    source: item.text,
    foldable: false,
  };
}

function stretchesOf(text: string, pastes: readonly PasteRange[]): Stretch[] {
  const stretches: Stretch[] = [];
  let cursor = 0;
  const sorted = [...pastes].sort((a, b) => a[0] - b[0]);
  for (const [start, end] of sorted) {
    if (start < cursor || end > text.length || start >= end) continue;
    if (start > cursor)
      stretches.push({ kind: "words", text: text.slice(cursor, start) });
    stretches.push({
      kind: "paste",
      lines: countLines(text.slice(start, end)),
    });
    cursor = end;
  }
  if (cursor < text.length)
    stretches.push({ kind: "words", text: text.slice(cursor) });
  return stretches;
}

export function attachmentLabel(
  file: AttachmentView,
  context: DrawContext,
): string {
  return `${context.t("file")} ${file.name} · ${formatSize(file.size)}`;
}
