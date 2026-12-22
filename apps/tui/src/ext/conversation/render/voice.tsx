import type { TranscriptItem } from "../contract";
import type { DrawContext, DrawnItem } from "./context";
import { Box, Text } from "ink";
import { createElement } from "react";
import { MarkdownDisplay } from "../../../ui/gemini/markdown-display";
import { draw, MARK_WIDTH } from "./lines";
import { Prefixed } from "./prefixed";
import { attachmentLine } from "./user";

type VoiceItem = Extract<TranscriptItem, { kind: "voice" }>;

export function drawVoice(item: VoiceItem, context: DrawContext): DrawnItem {
  const { colors } = context;
  const body = item.markdown
    ? createElement(MarkdownDisplay, {
        text: item.text,
        width: Math.max(1, context.width - MARK_WIDTH),
        palette: context.palette,
      })
    : createElement(Text, { wrap: "wrap", color: colors.text }, item.text);
  const node = (
    <Prefixed mark="‹" markColor={colors.accent}>
      <Text wrap="wrap">
        <Text bold color={colors.text}>
          {item.name}
        </Text>
        {item.source === undefined ? null : (
          <Text color={colors.muted}>{` · ${item.source}`}</Text>
        )}
      </Text>
      {item.text === "" ? null : <Box flexDirection="column">{body}</Box>}
      {item.attachments.map((file) => attachmentLine(file, context))}
    </Prefixed>
  );
  return {
    lines: draw(node, context.width),
    source: item.text,
    foldable: false,
  };
}
