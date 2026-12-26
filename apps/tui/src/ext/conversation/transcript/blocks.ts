import type { FrameStyle, RenderedItem } from "../contract";
import type { LineFrame } from "./frame-lines";
import { visibleWidth } from "@earendil-works/pi-tui";
import { truncateToWidth } from "../../../ui/text-width";
import {
  emptyFramedLine,
  framedLine,
  frameName,
  lineFrame,
  paintedName,
} from "./frame-lines";
import { FRAME_INSET } from "./frames";

export interface Block {
  lines: string[];
  plain: string[];
  frames: (LineFrame | undefined)[];
  lead: number;
}

export interface BlockShape {
  gap: "none" | "plain" | "framed";
  role: "bare" | "top" | "inside";
  closes: boolean;
  style: FrameStyle | undefined;
  width: number;
}

export type Content = RenderedItem | number;

function add(
  block: Block,
  line: string,
  plain: string,
  frame?: LineFrame,
): void {
  block.lines.push(line);
  block.plain.push(plain);
  block.frames.push(frame);
}

function addFramed(
  block: Block,
  line: string,
  text: string,
  style: FrameStyle,
  width: number,
): void {
  const inside = width - FRAME_INSET;
  const fits = visibleWidth(text) <= inside;
  const shown = fits ? text : truncateToWidth(text, inside);
  const frame = lineFrame("side", style, shown, width);
  add(
    block,
    shown === ""
      ? emptyFramedLine(frame)
      : framedLine(frame, fits ? line : shown),
    shown,
    frame,
  );
}

export function composeBlock(content: Content, shape: BlockShape): Block {
  const { gap, role, closes, style, width } = shape;
  const block: Block = { lines: [], plain: [], frames: [], lead: 0 };
  if (gap === "framed" && style !== undefined) {
    const frame = lineFrame("side", style, "", width);
    add(block, emptyFramedLine(frame), "", frame);
  } else if (gap === "plain") add(block, "", "");
  block.lead = block.lines.length;
  if (role === "top" && style !== undefined) {
    const name = frameName(style, width);
    const frame = lineFrame("top", style, name, width);
    add(block, framedLine(frame, paintedName(frame, name)), name, frame);
  } else {
    const count = typeof content === "number" ? content : content.lines.length;
    for (let at = 0; at < count; at += 1) {
      const line = typeof content === "number" ? "" : content.lines[at]!;
      const text = typeof content === "number" ? "" : content.plain[at]!;
      if (role === "inside" && style !== undefined)
        addFramed(block, line, text, style, width);
      else add(block, line, text);
    }
  }
  if (closes && style !== undefined) {
    const frame = lineFrame("bottom", style, "", width);
    add(block, emptyFramedLine(frame), "", frame);
  }
  return block;
}
