import type { TranscriptItem } from "../contract";
import type { DrawContext, DrawnItem } from "./context";
import { concat, prefixed, wrapped } from "./lines";
import { drawMarkdown } from "./markdown";
import { attachmentLabel } from "./user";

type VoiceItem = Extract<TranscriptItem, { kind: "voice" }>;

export function drawVoice(item: VoiceItem, context: DrawContext): DrawnItem {
  const { styles } = context;
  const name = styles.bold(styles.text(item.name));
  const heading =
    item.source === undefined ? name : name + styles.muted(` · ${item.source}`);
  return {
    lines: prefixed(styles.accent("‹"), context.width, (width) =>
      concat(
        wrapped(heading, width),
        item.markdown
          ? drawMarkdown(item.text, width, styles)
          : wrapped(item.text, width, styles.text),
        ...item.attachments.map((file) =>
          wrapped(attachmentLabel(file, context), width, styles.muted),
        ),
      ),
    ),
    source: item.text,
    foldable: false,
  };
}
