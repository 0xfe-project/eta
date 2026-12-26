import type { TUI } from "@earendil-works/pi-tui";
import type { TuiConfig } from "../../../config/types";
import type { Styles } from "../../../ui/styles";
import type { RenderItem, TranscriptItem } from "../contract";
import type { ColumnContent } from "./column";
import type { Covering } from "./scroll";
import type { TranscriptUi } from "./ui";
import type { Unit, UnitRef } from "./units";
import { getKeybindings, matchesKey } from "@earendil-works/pi-tui";
import { controlStep, letterStep, matchesAction } from "../../../ui/keys";
import { rowOfKey } from "../model/items";
import { TranscriptColumn } from "./column";
import { blockAt } from "./index-rows";
import { TranscriptScroll } from "./scroll";
import { turnToToggle } from "./turns";
import { toggledExpanded } from "./ui";
import { followUnit, lastUnit, stepUnit, unitAt } from "./units";

export interface PaneHost {
  tui: TUI;
  styles: Styles;
  renderItem: RenderItem;
  keybindings: () => TuiConfig["keybindings"];
  content: (width: number) => ColumnContent;
  ui: () => TranscriptUi;
  setUi: (update: Partial<TranscriptUi>) => void;
  reachedTop: () => void;
  dragging: () => boolean;
  laidOut: () => void;
  countsBelow: () => boolean;
  covering: () => Covering;
  copy: (text: string) => void;
}

const DRAW_BUDGET_MS = 8;
const PROGRESS_MS = 100;
const FOUND_SCREEN_ROW = 2;

const textOf = (item: TranscriptItem): string =>
  "text" in item ? item.text : "";

export class TranscriptPane {
  readonly scroll: TranscriptScroll;
  private readonly column: TranscriptColumn;
  private readonly host: PaneHost;
  private selected: (UnitRef & { source: string }) | undefined;
  private found: string | undefined;
  private reveal = false;
  private wasFollowing = true;
  private olderAfterDrag = false;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private progressAt = 0;
  private disposed = false;

  constructor(host: PaneHost) {
    this.host = host;
    this.column = new TranscriptColumn(
      host.renderItem,
      host.styles,
      host.content,
      () => ({
        anchor: this.scroll.anchor,
        height: this.scroll.viewportHeight || host.tui.terminal.rows,
      }),
    );
    this.column.onClick = (index, offset) => this.clicked(index, offset);
    this.scroll = new TranscriptScroll(this.column, {
      reachedTop: () => this.reachedTop(),
      laidOut: () => this.laidOut(),
      redraw: () => host.tui.requestRender(),
      countsBelow: () => host.countsBelow(),
      covering: () => host.covering(),
    });
    this.scroll.restore(host.ui().anchor);
  }

  get following(): boolean {
    return this.scroll.following;
  }

  get selecting(): boolean {
    return this.selected !== undefined;
  }

  get drawing(): boolean {
    return this.column.drawing;
  }

  get height(): number {
    return this.column.rows.total;
  }

  unframed(text: string): string {
    return this.column.unframed(text);
  }

  revealRow(rowId: string, needle: string): boolean {
    const wanted = needle.toLowerCase();
    const holds = (item: TranscriptItem) =>
      wanted !== "" && textOf(item).toLowerCase().includes(wanted);
    const own = this.content()
      .items.flatMap<TranscriptItem>((item) =>
        item.kind === "steps" ? [item, ...item.steps] : [item],
      )
      .filter((item) => rowOfKey(item.key) === rowId);
    const item =
      own.find(holds) ?? own.find((each) => each.kind !== "author") ?? own[0];
    if (item === undefined) return false;
    this.unfoldTo(item);
    this.scroll.reveal({
      key: item.key,
      offset: 0,
      screenRow: FOUND_SCREEN_ROW,
    });
    this.selected = undefined;
    this.found = item.key;
    this.column.highlight = {
      key: item.key,
      from: 0,
      to: Number.POSITIVE_INFINITY,
    };
    return true;
  }

  handleKey(data: string): boolean {
    this.forgetFound();
    const keys = this.host.keybindings();
    if (this.selected !== undefined) {
      this.selectionKey(data, this.selected);
      return true;
    }
    if (matchesAction(data, "transcript.expandAll", keys))
      this.host.setUi({ expandAll: !this.host.ui().expandAll });
    else if (matchesAction(data, "transcript.toggleTurn", keys))
      this.toggleTurn();
    else if (matchesAction(data, "transcript.select", keys)) {
      const lowest = this.shownItems().at(-1);
      if (lowest !== undefined) this.select(lastUnit(this.column, lowest));
    } else return false;
    return true;
  }

  save(): void {
    this.host.setUi({ anchor: this.scroll.anchor });
  }

  dispose(): void {
    this.save();
    this.disposed = true;
    this.scroll.stopGlide();
    clearTimeout(this.idle);
  }

  private content(): ColumnContent {
    return this.host.content(
      this.column.width ?? this.host.tui.terminal.columns,
    );
  }

  private unfoldTo(target: TranscriptItem): void {
    const { items, isExpanded } = this.content();
    const around = items.find(
      (item) =>
        item.kind === "steps" &&
        item.steps.some((step) => step.key === target.key),
    );
    const folded = target.kind === "thinking" || target.kind === "summary";
    for (const key of [around?.key, folded ? target.key : undefined])
      if (key !== undefined && !isExpanded(key)) this.toggle(key);
  }

  private forgetFound(): void {
    if (this.found === undefined) return;
    if (this.column.highlight?.key === this.found) {
      this.column.highlight = undefined;
      this.host.tui.requestRender();
    }
    this.found = undefined;
  }

  private shownItems(): number[] {
    const { rows } = this.column;
    const shown: number[] = [];
    const end = this.scroll.scrollTop + this.scroll.viewportHeight;
    for (
      let block = blockAt(rows, this.scroll.scrollTop);
      block < rows.keys.length && rows.starts[block]! < end;
      block += 1
    ) {
      const index = this.column.indexOfBlock(block);
      if (index !== undefined) shown.push(index);
    }
    return shown;
  }

  private toggle(key: string): void {
    this.host.setUi({
      expanded: toggledExpanded(this.host.ui().expanded, key),
    });
    this.host.tui.requestRender();
  }

  private toggleTurn(): void {
    const key = turnToToggle(this.column.items, this.shownItems());
    if (key === undefined) return;
    const turn = this.column.items.flatMap((item) =>
      item.kind === "steps" && rowOfKey(item.key) === rowOfKey(key)
        ? [item.key]
        : [],
    );
    const { isExpanded } = this.content();
    const open = turn.some((each) => !isExpanded(each));
    for (const each of turn) if (isExpanded(each) !== open) this.toggle(each);
  }

  private clicked(index: number, offset: number): boolean {
    const item = this.column.items[index];
    if (item === undefined || offset !== 0) return false;
    const foldable =
      item.kind === "steps" || this.column.drawnAt(index)?.foldable === true;
    if (foldable) this.toggle(item.key);
    return foldable;
  }

  private select(unit: Unit | undefined): void {
    if (unit === undefined) return;
    this.selected = { key: unit.key, from: unit.from, source: unit.source };
    this.mark(unit);
    this.reveal = true;
    this.host.tui.requestRender();
  }

  private mark({ key, from, to }: Unit): void {
    this.column.highlight = { key, from, to };
  }

  private leave(): void {
    this.selected = undefined;
    this.column.highlight = undefined;
    this.host.tui.requestRender();
  }

  private selectionKey(data: string, ref: UnitRef): void {
    const bindings = getKeybindings();
    const step = controlStep(data) ?? letterStep(data);
    if (step !== undefined) this.select(stepUnit(this.column, ref, step));
    else if (matchesKey(data, "up"))
      this.select(stepUnit(this.column, ref, -1));
    else if (matchesKey(data, "down"))
      this.select(stepUnit(this.column, ref, 1));
    else if (matchesKey(data, "escape")) this.leave();
    else if (bindings.matches(data, "tui.select.confirm")) {
      const unit = unitAt(this.column, ref);
      if (unit !== undefined) this.host.copy(unit.source);
    } else if (data === " ") this.fold(ref);
  }

  private fold({ key }: UnitRef): void {
    const index = this.column.indexOfKey(key);
    if (index === undefined || !this.column.drawnAt(index)?.foldable) return;
    this.toggle(key);
    const unit = unitAt(this.column, { key, from: 0 });
    this.select(unit);
  }

  private reachedTop(): void {
    if (this.host.dragging()) this.olderAfterDrag = true;
    else this.host.reachedTop();
  }

  private laidOut(): void {
    if (this.olderAfterDrag && !this.host.dragging()) {
      this.olderAfterDrag = false;
      if (this.scroll.scrollTop === 0) this.host.reachedTop();
    }
    if (this.following !== this.wasFollowing) {
      this.wasFollowing = this.following;
      this.host.tui.requestRender();
    }
    this.remark();
    if (this.reveal) this.revealSelected();
    this.drawLater();
    this.host.laidOut();
  }

  private remark(): void {
    if (this.selected === undefined) return;
    const unit = followUnit(this.column, this.selected);
    const mark = this.column.highlight;
    if (unit === undefined) return;
    this.selected = { key: unit.key, from: unit.from, source: unit.source };
    if (mark?.key === unit.key && mark.to === unit.to) return;
    this.mark(unit);
    this.host.tui.requestRender();
  }

  private revealSelected(): void {
    this.reveal = false;
    if (this.selected === undefined) return;
    const unit = unitAt(this.column, this.selected);
    const index = this.column.indexOfKey(this.selected.key);
    if (unit === undefined || index === undefined) return;
    const top = this.column.bodyStart(index) + unit.from;
    const bottom = top + unit.to - unit.from;
    const { scrollTop, viewportHeight } = this.scroll;
    if (top < scrollTop) this.scroll.scrollTo(top, { disableFollow: true });
    else if (bottom > scrollTop + viewportHeight)
      this.scroll.scrollTo(Math.min(top, bottom - viewportHeight));
  }

  private drawLater(): void {
    if (this.idle !== undefined || this.disposed || !this.column.drawing)
      return;
    this.idle = setTimeout(() => {
      this.idle = undefined;
      const due =
        this.host.tui.hasOverlay() &&
        performance.now() - this.progressAt > PROGRESS_MS;
      if (!this.column.drawSome(DRAW_BUDGET_MS, due) || due) {
        this.progressAt = performance.now();
        this.host.tui.requestRender();
      }
      this.drawLater();
    }, 0);
  }
}
