import type { Component, TuiMouseEvent } from "@earendil-works/pi-tui";
import type { Locale, Theme } from "../../../config/types";
import type { Styles } from "../../../ui/styles";
import type {
  FrameStyle,
  RenderedItem,
  RenderItem,
  RenderOptions,
  TranscriptItem,
} from "../contract";
import type { Block, BlockShape, Content } from "./blocks";
import type { Rows } from "./index-rows";
import { stripVTControlCharacters } from "node:util";
import { rowOfKey } from "../model/items";
import { composeBlock } from "./blocks";
import { estimatedRows } from "./estimate";
import { frameEnd, frameStart } from "./frame-lines";
import { drawWidths, frameOwners, shownOwners } from "./frames";
import { blockAt, NO_ROWS } from "./index-rows";

export interface ColumnContent {
  items: readonly TranscriptItem[];
  previewLines: number;
  theme: Theme;
  locale: Locale;
  isExpanded: (key: string) => boolean;
}

export interface Viewport {
  anchor: { key: string; screenRow: number } | undefined;
  height: number;
}

export interface Highlight {
  key: string;
  from: number;
  to: number;
}

interface Drawing {
  item: TranscriptItem;
  options: RenderOptions;
  drawn: RenderedItem;
}

interface Plan {
  content: ColumnContent;
  width: number;
  widths: readonly number[];
  owners: readonly number[];
  replies: readonly number[];
  indexOf: ReadonlyMap<string, number>;
}

interface Composed {
  content: Content;
  shape: BlockShape;
  block: Block;
}

function sameOptions(a: RenderOptions, b: RenderOptions): boolean {
  return (
    a.width === b.width &&
    a.previewLines === b.previewLines &&
    a.expanded === b.expanded &&
    a.theme === b.theme &&
    a.locale === b.locale
  );
}

function sameShape(a: BlockShape, b: BlockShape): boolean {
  return (
    a.gap === b.gap &&
    a.role === b.role &&
    a.closes === b.closes &&
    a.style === b.style &&
    a.width === b.width
  );
}

function sameContent(a: ColumnContent, b: ColumnContent): boolean {
  return (
    a.items === b.items &&
    a.previewLines === b.previewLines &&
    a.theme === b.theme &&
    a.locale === b.locale &&
    a.isExpanded === b.isExpanded
  );
}

export class TranscriptColumn implements Component {
  rows: Rows = NO_ROWS;
  highlight: Highlight | undefined;
  onClick: ((index: number, offset: number) => boolean) | undefined;
  private lines: string[] = [];
  private plan: Plan | undefined;
  private drawings = new Map<string, Drawing>();
  private readonly composed = new Map<string, Composed>();
  private blocks: Block[] = [];
  private stale = true;
  private pending: number[] = [];
  private shownHighlight: Highlight | undefined;
  private shownLines: string[] | undefined;

  private readonly renderItem: RenderItem;
  private readonly styles: Styles;
  private readonly content: () => ColumnContent;
  private readonly viewport: () => Viewport;

  constructor(
    renderItem: RenderItem,
    styles: Styles,
    content: () => ColumnContent,
    viewport: () => Viewport,
  ) {
    this.renderItem = renderItem;
    this.styles = styles;
    this.content = content;
    this.viewport = viewport;
  }

  invalidate(): void {}

  get items(): readonly TranscriptItem[] {
    return this.plan?.content.items ?? [];
  }

  get drawing(): boolean {
    return this.pending.length > 0;
  }

  render(width: number): string[] {
    this.follow(this.content(), width);
    this.drawViewport();
    if (this.stale) this.assemble();
    return this.highlighted();
  }

  handleMouse(event: TuiMouseEvent) {
    if (event.type !== "click" || (event.clickCount ?? 1) !== 1)
      return undefined;
    const block = blockAt(this.rows, event.y);
    const index = this.indexOfBlock(block);
    if (index === undefined) return undefined;
    const offset = event.y - this.bodyStart(index);
    return this.onClick?.(index, offset)
      ? { handled: true, render: true }
      : undefined;
  }

  drawnAt(index: number): RenderedItem | undefined {
    const item = this.items[index];
    if (item === undefined) return undefined;
    this.draw(index);
    return this.drawings.get(item.key)?.drawn;
  }

  isUnfolded(index: number): boolean {
    const item = this.items[index];
    return item !== undefined && this.plan!.content.isExpanded(item.key);
  }

  indexOfKey(key: string): number | undefined {
    return this.plan?.indexOf.get(key);
  }

  indexOfBlock(block: number): number | undefined {
    return block >= 0 && block < this.items.length ? block : undefined;
  }

  bodyStart(index: number): number {
    return (this.rows.starts[index] ?? 0) + (this.blocks[index]?.lead ?? 0);
  }

  unframed(text: string): string {
    const content = new Map<string, string>();
    for (const block of this.blocks)
      block.frames.forEach((frame, at) => {
        if (frame === undefined) return;
        const line = stripVTControlCharacters(block.lines[at]!).trimEnd();
        content.set(line, frame.edge === "bottom" ? "" : block.plain[at]!);
      });
    if (content.size === 0) return text;
    const framed = [...content.keys()];
    return text
      .split("\n")
      .map((line) => {
        const exact = content.get(line);
        if (exact !== undefined) return exact;
        if (!framed.some((whole) => whole.endsWith(line)))
          return framed.some((whole) => whole.startsWith(line))
            ? line.replace(/^│ /, "")
            : line;
        return line.replace(/^│ /, "").replace(/\s*│$/, "");
      })
      .join("\n");
  }

  drawSome(budgetMs: number, showNow: boolean): boolean {
    const until = performance.now() + budgetMs;
    const stale = this.stale;
    while (this.pending.length > 0 && performance.now() < until)
      this.draw(this.pending.pop()!);
    const more = this.pending.length > 0;
    this.stale = stale || showNow || !more;
    return more;
  }

  private follow(content: ColumnContent, width: number): void {
    const was = this.plan;
    if (
      was !== undefined &&
      was.width === width &&
      sameContent(was.content, content)
    )
      return;
    const { items } = content;
    const replies = frameOwners(items);
    this.plan = {
      content,
      width,
      widths: drawWidths(items, width),
      owners: shownOwners(replies, width),
      replies,
      indexOf: new Map(items.map((item, index) => [item.key, index])),
    };
    this.stale = true;
    const kept = new Map<string, Drawing>();
    this.pending = [];
    items.forEach((item, index) => {
      const drawing = this.drawings.get(item.key);
      if (drawing !== undefined) kept.set(item.key, drawing);
      if (!this.isDrawn(index, drawing)) this.pending.push(index);
    });
    for (const key of this.composed.keys())
      if (!this.plan.indexOf.has(key)) this.composed.delete(key);
    this.drawings = kept;
  }

  private optionsOf(index: number): RenderOptions {
    const { content, widths } = this.plan!;
    return {
      width: widths[index]!,
      previewLines: content.previewLines,
      expanded: content.isExpanded(content.items[index]!.key),
      theme: content.theme,
      locale: content.locale,
    };
  }

  private isDrawn(index: number, drawing: Drawing | undefined): boolean {
    return (
      drawing !== undefined &&
      drawing.item === this.items[index] &&
      sameOptions(drawing.options, this.optionsOf(index))
    );
  }

  private draw(index: number): void {
    const item = this.items[index]!;
    if (this.isDrawn(index, this.drawings.get(item.key))) return;
    const owner = this.plan!.owners[index]!;
    if (owner >= 0 && owner !== index) this.draw(owner);
    const options = this.optionsOf(index);
    const drawn = this.renderItem(item, options);
    this.drawings.set(item.key, { item, options, drawn });
    this.stale = true;
  }

  private heightOf(index: number): number {
    const item = this.items[index]!;
    const drawing = this.drawings.get(item.key);
    if (drawing !== undefined) return drawing.drawn.lines.length + 1;
    const { content, widths } = this.plan!;
    return (
      estimatedRows(
        item,
        widths[index]!,
        content.isExpanded(item.key),
        content.previewLines,
      ) + 1
    );
  }

  private drawViewport(): void {
    const { length } = this.items;
    if (length === 0) return;
    const { anchor, height } = this.viewport();
    const at =
      anchor === undefined ? undefined : this.plan!.indexOf.get(anchor.key);
    if (anchor !== undefined && at === undefined)
      this.drawReply(rowOfKey(anchor.key));
    if (anchor === undefined || at === undefined) {
      this.drawFrom(length - 1, -1, height * 2);
      if (anchor !== undefined) this.drawFrom(0, 1, height * 2);
      return;
    }
    this.drawFrom(at, 1, height * 2);
    this.drawFrom(at - 1, -1, height + anchor.screenRow);
  }

  private drawReply(row: string): void {
    this.items.forEach((item, index) => {
      if (rowOfKey(item.key) === row) this.draw(index);
    });
  }

  private drawFrom(start: number, step: 1 | -1, rows: number): void {
    let covered = 0;
    for (
      let index = start;
      index >= 0 && index < this.items.length && covered < rows;
      index += step
    ) {
      this.draw(index);
      if (this.rows.ready[index] === false) this.stale = true;
      covered += this.heightOf(index);
    }
  }

  private shapeOf(index: number): BlockShape {
    const { content, owners, replies, width } = this.plan!;
    const { items } = content;
    const owner = owners[index]!;
    const style: FrameStyle | undefined =
      owner < 0 ? undefined : this.drawings.get(items[owner]!.key)?.drawn.frame;
    const underItsAuthor =
      items[index - 1]?.kind === "author" && replies[index] === index - 1;
    return {
      gap:
        index === 0 || underItsAuthor
          ? "none"
          : style !== undefined && owners[index - 1] === owner
            ? "framed"
            : "plain",
      role:
        style === undefined
          ? "bare"
          : items[index]!.kind === "author"
            ? "top"
            : "inside",
      closes: style !== undefined && owners[index + 1] !== owner,
      style,
      width,
    };
  }

  private blockFor(index: number): Block {
    const item = this.items[index]!;
    const content: Content =
      this.drawings.get(item.key)?.drawn ??
      Math.max(1, this.heightOf(index) - 1);
    const shape = this.shapeOf(index);
    const kept = this.composed.get(item.key);
    if (
      kept !== undefined &&
      kept.content === content &&
      sameShape(kept.shape, shape)
    )
      return kept.block;
    const block = composeBlock(content, shape);
    this.composed.set(item.key, { content, shape, block });
    return block;
  }

  private assemble(): void {
    const { items } = this.plan!.content;
    const keys: string[] = [];
    const starts: number[] = [];
    const counts: number[] = [];
    const ready: boolean[] = [];
    const indexOf = new Map<string, number>();
    const lines: string[] = [];
    this.blocks = [];
    items.forEach((item, index) => {
      const block = this.blockFor(index);
      indexOf.set(item.key, index);
      keys.push(item.key);
      starts.push(lines.length);
      counts.push(block.lines.length);
      ready.push(this.isDrawn(index, this.drawings.get(item.key)));
      this.blocks.push(block);
      for (const line of block.lines) lines.push(line);
    });
    for (const item of items) {
      if (item.kind !== "steps") continue;
      for (const step of item.steps)
        if (!indexOf.has(step.key))
          indexOf.set(step.key, indexOf.get(item.key)!);
    }
    const { blocks } = this;
    this.rows = {
      keys,
      starts,
      counts,
      ready,
      indexOf,
      total: lines.length,
      width: this.plan!.width,
      textOf: (block) => blocks[block]!.plain,
    };
    this.lines = lines;
    this.shownLines = undefined;
    this.stale = false;
  }

  private highlighted(): string[] {
    const mark = this.highlight;
    if (mark === undefined) return this.lines;
    if (this.shownLines !== undefined && this.shownHighlight === mark)
      return this.shownLines;
    const block = this.rows.indexOf.get(mark.key);
    if (block === undefined) return this.lines;
    const { lines, frames, plain, lead } = this.blocks[block]!;
    const shown = [...this.lines];
    for (
      let row = lead + mark.from;
      row < Math.min(lead + mark.to, lines.length);
      row += 1
    ) {
      const frame = frames[row];
      const text = this.styles.selection(plain[row]! || " ");
      shown[this.rows.starts[block]! + row] =
        frame === undefined ? text : frameStart(frame) + text + frameEnd(frame);
    }
    this.shownHighlight = mark;
    this.shownLines = shown;
    return shown;
  }
}
