import type { TranscriptColumn } from "./column";
import type { Rows } from "./index-rows";
import type { Anchor } from "./ui";
import { ScrollView } from "@earendil-works/pi-tui";
import { anchorAt, blockAt, NO_ROWS, rowOfAnchor } from "./index-rows";

export interface ScrollHooks {
  reachedTop: () => void;
  laidOut: () => void;
  redraw: () => void;
}

interface ScrollInternals {
  followingEnd: boolean;
  currentScrollTop: number;
}

export class TranscriptScroll extends ScrollView {
  private shown: Rows = NO_ROWS;
  private restoring: Anchor | undefined;
  private read: Anchor | undefined;
  private readonly column: TranscriptColumn;
  private readonly hooks: ScrollHooks;

  constructor(column: TranscriptColumn, hooks: ScrollHooks) {
    super(column, { follow: "end", primary: true, scrollbar: "hidden" });
    this.column = column;
    this.hooks = hooks;
  }

  restore(anchor: Anchor | undefined): void {
    this.restoring = anchor;
  }

  reveal(anchor: Anchor): void {
    this.restoring = anchor;
    this.hooks.redraw();
  }

  get anchor(): Anchor | undefined {
    if (this.restoring !== undefined) return this.restoring;
    return this.isFollowingEnd ? undefined : this.reading();
  }

  override updateLayout(
    contentHeight: number,
    viewportHeight: number,
    requestRender: () => void,
  ): void {
    const { rows } = this.column;
    this.keepInPlace(rows, contentHeight, viewportHeight);
    super.updateLayout(contentHeight, viewportHeight, requestRender);
    this.shown = rows;
    if (this.hasUndrawnInView()) this.hooks.redraw();
    this.hooks.laidOut();
  }

  override scrollBy(lines: number): number {
    const rest = super.scrollBy(lines);
    this.moved(lines < 0);
    return rest;
  }

  override scrollTo(
    scrollTop: number,
    options?: { disableFollow?: boolean },
  ): void {
    const before = this.scrollTop;
    super.scrollTo(scrollTop, options);
    this.moved(this.scrollTop < before);
  }

  override scrollToStart(): void {
    super.scrollToStart();
    this.moved(true);
  }

  override scrollToEnd(): void {
    super.scrollToEnd();
    this.moved(false);
  }

  private moved(upward: boolean): void {
    if (upward && this.scrollTop === 0) this.hooks.reachedTop();
    this.hooks.redraw();
  }

  private keepInPlace(
    rows: Rows,
    contentHeight: number,
    viewportHeight: number,
  ): void {
    const unchanged = rows === this.shown || this.isFollowingEnd;
    const anchor = this.restoring ?? (unchanged ? undefined : this.reading());
    if (anchor === undefined) return;
    if (contentHeight <= viewportHeight) {
      if (rows.keys.length > 0) this.restoring = undefined;
      return;
    }
    const top = rowOfAnchor(rows, anchor, this.shown);
    if (rows.keys.length > 0) this.restoring = undefined;
    if (top === undefined) return;
    const internal = this as unknown as ScrollInternals;
    internal.followingEnd = false;
    internal.currentScrollTop = top;
  }

  private reading(): Anchor | undefined {
    this.read = anchorAt(
      this.shown,
      this.scrollTop,
      this.viewportHeight,
      this.read,
    );
    return this.read;
  }

  private hasUndrawnInView(): boolean {
    if (!this.column.drawing) return false;
    const { rows } = this.column;
    for (
      let block = blockAt(rows, this.scrollTop);
      block < rows.keys.length &&
      rows.starts[block]! < this.scrollTop + this.viewportHeight;
      block += 1
    )
      if (!rows.ready[block]) return true;
    return false;
  }
}
