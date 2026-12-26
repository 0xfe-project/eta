import type { TranscriptColumn } from "./column";
import type { Rows } from "./index-rows";
import type { Anchor } from "./ui";
import { ScrollView } from "@earendil-works/pi-tui";
import { Glide } from "../../../ui/glide";
import { anchorAt, blockAt, NO_ROWS, rowOfAnchor } from "./index-rows";

export interface ScrollHooks {
  reachedTop: () => void;
  laidOut: () => void;
  redraw: () => void;
  countsBelow: () => boolean;
  covering: () => Covering;
}

export interface Covering {
  menu: number;
  notice: number;
}

const MOST_NOTICE_ROWS = 8;

interface ScrollInternals {
  followingEnd: boolean;
  currentScrollTop: number;
}

export class TranscriptScroll extends ScrollView {
  private shown: Rows = NO_ROWS;
  private restoring: Anchor | undefined;
  private read: Anchor | undefined;
  private held = false;
  private lid = 0;
  private lifted = false;
  private noticed: string | null | undefined;
  private seen: { height: number; tail: string } | undefined;
  private readonly column: TranscriptColumn;
  private readonly hooks: ScrollHooks;
  private readonly glide = new Glide((rows) => this.moveBy(rows) === 0);

  constructor(column: TranscriptColumn, hooks: ScrollHooks) {
    super(column, { follow: "end", primary: true, scrollbar: "hidden" });
    this.column = column;
    this.hooks = hooks;
  }

  get following(): boolean {
    return this.held || this.isFollowingEnd;
  }

  restore(anchor: Anchor | undefined): void {
    this.restoring = anchor;
  }

  glideBy(rows: number): void {
    this.glide.add(rows);
  }

  stopGlide(): void {
    this.glide.stop();
  }

  reveal(anchor: Anchor): void {
    this.stopGlide();
    this.held = false;
    this.restoring = anchor;
    this.hooks.redraw();
  }

  get anchor(): Anchor | undefined {
    if (this.restoring !== undefined) return this.restoring;
    return this.following ? undefined : this.reading();
  }

  override updateLayout(
    contentHeight: number,
    viewportHeight: number,
    requestRender: () => void,
  ): void {
    const { rows } = this.column;
    this.followUnderLid(contentHeight, viewportHeight);
    this.keepInPlace(rows, contentHeight, viewportHeight);
    super.updateLayout(contentHeight, viewportHeight, requestRender);
    if (this.held) this.internal.followingEnd = false;
    this.shown = rows;
    if (this.scrollTop + viewportHeight >= contentHeight)
      this.seen = {
        height: contentHeight,
        tail: this.column.tail(MOST_NOTICE_ROWS),
      };
    if (this.hasUndrawnInView()) this.hooks.redraw();
    this.hooks.laidOut();
  }

  override scrollBy(lines: number): number {
    this.stopGlide();
    return this.moveBy(lines);
  }

  override scrollTo(
    scrollTop: number,
    options?: { disableFollow?: boolean },
  ): void {
    this.stopGlide();
    this.scrolledByUser();
    const before = this.scrollTop;
    const followed = this.isFollowingEnd;
    super.scrollTo(scrollTop, options);
    this.moved(this.scrollTop < before, followed);
  }

  override scrollToStart(): void {
    this.stopGlide();
    this.scrolledByUser();
    const followed = this.isFollowingEnd;
    super.scrollToStart();
    this.moved(true, followed);
  }

  override scrollToEnd(): void {
    this.stopGlide();
    this.scrolledByUser();
    const followed = this.isFollowingEnd;
    super.scrollToEnd();
    this.moved(false, followed);
  }

  private get internal(): ScrollInternals {
    return this as unknown as ScrollInternals;
  }

  private followUnderLid(contentHeight: number, viewportHeight: number): void {
    const behind = this.rowsBehind(contentHeight);
    const following = this.restoring === undefined && this.following;
    this.held = following && behind > 0;
    if (!following) return;
    this.internal.followingEnd = !this.held;
    if (this.held)
      this.internal.currentScrollTop = Math.max(
        0,
        contentHeight - viewportHeight - behind,
      );
  }

  private rowsBehind(contentHeight: number): number {
    const { menu, notice } = this.hooks.covering();
    this.lid = menu + notice;
    if (this.lid === 0) this.lifted = false;
    if (notice === 0) this.noticed = undefined;
    else if (this.noticed !== null) {
      const hidden = `${contentHeight}\n${this.column.tail(notice)}`;
      this.noticed ??= this.seenUnder(notice);
      if (this.noticed !== hidden) this.noticed = null;
    }
    if (this.lifted) return 0;
    return menu + (this.noticed === null ? 0 : notice);
  }

  private seenUnder(notice: number): string | null {
    if (this.seen === undefined) return null;
    const { height, tail } = this.seen;
    return `${height}\n${tail.split("\n").slice(-notice).join("\n")}`;
  }

  private scrolledByUser(): void {
    this.held = false;
    this.lifted = this.lid > 0;
  }

  private moveBy(lines: number): number {
    this.scrolledByUser();
    const followed = this.isFollowingEnd;
    const rest = super.scrollBy(lines);
    this.moved(lines < 0, followed);
    return rest;
  }

  private moved(upward: boolean, followed: boolean): void {
    if (upward && this.scrollTop === 0) this.hooks.reachedTop();
    if (followed !== this.isFollowingEnd || this.hooks.countsBelow())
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
    this.internal.followingEnd = false;
    this.internal.currentScrollTop = top;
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
