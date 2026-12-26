import type { Component } from "@earendil-works/pi-tui";
import type { Source } from "../../extensions/source";
import type { View } from "../../extensions/types";
import type { Look } from "./look";
import {
  getKeybindings,
  matchesKey,
  ScrollView,
  truncateToWidth,
  visibleWidth,
  VStack,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { Lifecycle } from "../../extensions/view";
import { decisionGuard } from "../decision-guard";
import { letterStep } from "../keys";
import { oneLine } from "../text-width";
import { areaRows } from "./area";
import { layerMessages } from "./layer-messages";

export interface Followed {
  row: number;
  at: string | number;
}

export type Takes = "nothing" | "rows" | "text" | "any";

export interface Part extends Component {
  readonly takes: Takes;
  focused?: boolean;
  fit?: (rows: number) => void;
  follow?: () => Followed | undefined;
  page?: (direction: -1 | 1) => void;
  vacant?: () => boolean;
}

export interface LayerViewOptions {
  title: () => string;
  footer: () => string;
  body: () => readonly Part[];
  pinned?: () => readonly Part[];
  onKey?: (data: string) => void;
  deafTo?: (key: string) => boolean;
}

const FEWEST_FITTED_ROWS = 3;
const FEWEST_PINNED_ROWS = 2;
const RULED_BODY_ROWS = 2;
const MOST_FOOTER_ROWS = 2;
const SIDES = 4;
const KEY_SEPARATOR = " · ";
const WITHOUT_ROWS = /^(?:Esc|Tab|a |←)/;

class FollowingScroll extends ScrollView {
  private shown: string | undefined;
  private readonly followed: () => Followed | undefined;
  private readonly redraw: () => void;
  private readonly measured: (content: number) => void;

  constructor(
    body: Component,
    followed: () => Followed | undefined,
    redraw: () => void,
    measured: (content: number) => void,
  ) {
    super(body, { primary: true });
    this.followed = followed;
    this.redraw = redraw;
    this.measured = measured;
  }

  override scrollBy(rows: number): number {
    const rest = super.scrollBy(rows);
    if (rest !== rows) this.redraw();
    return rest;
  }

  override updateLayout(
    content: number,
    viewport: number,
    requestRender: () => void,
  ): void {
    super.updateLayout(content, viewport, requestRender);
    this.measured(content);
    const followed = this.followed();
    const mark =
      followed === undefined
        ? undefined
        : `${followed.at}:${followed.row}:${viewport}`;
    if (mark === this.shown) return;
    this.shown = mark;
    if (followed !== undefined) this.reveal(followed.row);
  }

  rewind(): void {
    this.shown = undefined;
    this.scrollTo(0);
  }

  reveal(row: number): void {
    const viewport = this.viewportHeight;
    if (row < this.scrollTop) this.scrollTo(row);
    else if (viewport > 0 && row >= this.scrollTop + viewport)
      this.scrollTo(row - viewport + 1);
  }
}

export class LayerView extends VStack implements View {
  focused = false;
  private readonly lifecycle: Lifecycle;
  private readonly scroll: FollowingScroll;
  private followed: Followed | undefined;
  private contentRows = 0;
  private readonly look: Look;
  private readonly options: LayerViewOptions;

  constructor(look: Look, options: LayerViewOptions) {
    super();
    this.look = look;
    this.options = options;
    this.lifecycle = new Lifecycle(look.tui);
    this.lifecycle.own(decisionGuard(look.tui).layered());
    this.scroll = new FollowingScroll(
      { render: (width) => this.body(width), invalidate: () => {} },
      () => this.followed,
      () => this.lifecycle.redraw(),
      (content) => {
        this.contentRows = content;
      },
    );
    this.addChild(
      { render: (width) => [this.top(width)], invalidate: () => {} },
      { shrink: 0 },
    );
    this.addChild(this.scroll, { shrink: 1 });
    this.addChild(
      { render: (width) => this.below(width), invalidate: () => {} },
      { shrink: 0 },
    );
    this.addChild(
      { render: (width) => this.footer(width), invalidate: () => {} },
      { shrink: 0 },
    );
    this.addChild(
      { render: (width) => [this.bottom(width)], invalidate: () => {} },
      { shrink: 0, basis: 1 },
    );
  }

  own(release: () => void): void {
    this.lifecycle.own(release);
  }

  watch<T>(source: Source<T>, listener: (value: T) => void): void {
    this.lifecycle.watch(source, listener);
  }

  rewind(): void {
    this.scroll.rewind();
  }

  redraw(): void {
    this.lifecycle.redraw();
  }

  dispose(): void {
    this.lifecycle.dispose();
  }

  takesKey(data: string): boolean {
    return (
      matchesKey(data, "pageUp") ||
      matchesKey(data, "pageDown") ||
      getKeybindings().matches(data, "tui.altScreen.search")
    );
  }

  protected get overflows(): boolean {
    return this.contentRows > this.scroll.viewportHeight;
  }

  takesListKeys(): boolean {
    return !this.has("text") || this.has("rows");
  }

  isDeafTo(key: string): boolean {
    return this.options.deafTo?.(key) === true;
  }

  handleInput(data: string): void {
    if (matchesKey(data, "pageUp")) this.page(-1);
    else if (matchesKey(data, "pageDown")) this.page(1);
    else if (
      !getKeybindings().matches(data, "tui.altScreen.search") &&
      !this.line(data) &&
      this.mayAct(data)
    )
      this.options.onKey?.(data);
  }

  private pinned(): readonly Part[] {
    return this.options.pinned?.() ?? [];
  }

  private parts(): readonly Part[] {
    return [...this.options.body(), ...this.pinned()];
  }

  private has(takes: Takes): boolean {
    return this.parts().some((part) => part.takes === takes);
  }

  private line(data: string): boolean {
    if (this.has("rows") || this.has("any")) return false;
    const keys = getKeybindings();
    const letter = letterStep(data);
    if (keys.matches(data, "tui.select.up")) this.scroll.scrollBy(-1);
    else if (keys.matches(data, "tui.select.down")) this.scroll.scrollBy(1);
    else if (letter === undefined || !this.takesListKeys()) return false;
    else {
      decisionGuard(this.look.tui).claim();
      this.scroll.scrollBy(letter);
    }
    return true;
  }

  private page(direction: -1 | 1): void {
    const viewport = this.scroll.viewportHeight;
    if (this.contentRows > viewport)
      this.scroll.scrollBy(direction * Math.max(1, viewport - 1));
    else
      this.parts()
        .find((part) => part.page !== undefined)
        ?.page?.(direction);
  }

  private mayAct(data: string): boolean {
    const followed = this.followed;
    const acts = matchesKey(data, "enter") || matchesKey(data, "space");
    if (!acts || followed === undefined || this.pinned().length > 0)
      return true;
    const { scrollTop, viewportHeight } = this.scroll;
    if (followed.row >= scrollTop && followed.row < scrollTop + viewportHeight)
      return true;
    this.scroll.reveal(followed.row);
    return false;
  }

  private footerLines(width: number): string[] {
    const inner = Math.max(1, width - SIDES);
    return wrapTextWithAnsi(this.acting(this.options.footer()), inner).slice(
      0,
      MOST_FOOTER_ROWS,
    );
  }

  private acting(footer: string): string {
    const parts = this.parts();
    const lists = parts.filter((part) => part.vacant !== undefined);
    const nothingToAct =
      lists.length > 0 &&
      lists.every((part) => part.vacant?.() === true) &&
      !this.has("text");
    return nothingToAct
      ? footer
          .split(KEY_SEPARATOR)
          .filter((keys) => WITHOUT_ROWS.test(keys))
          .join(KEY_SEPARATOR)
      : footer;
  }

  private row(line: string, width: number): string {
    const { border } = this.look.styles;
    const inner = Math.max(1, width - SIDES);
    const padding = " ".repeat(Math.max(0, inner - visibleWidth(line)));
    return `${border("│")} ${line}${padding} ${border("│")}`;
  }

  private body(width: number): string[] {
    const { lines, followed } = this.compose(
      this.options.body(),
      width,
      this.roomForBody(width),
    );
    this.followed = followed;
    return lines.map((line) => this.row(line, width));
  }

  private below(width: number): string[] {
    const pinned = this.pinned();
    const hasBody = this.options.body().length > 0;
    if (pinned.length === 0) return [];
    const room = this.roomFor(width) - (hasBody ? RULED_BODY_ROWS : 0);
    const lines = this.compose(
      pinned,
      width,
      room,
      hasBody ? FEWEST_PINNED_ROWS : FEWEST_FITTED_ROWS,
    ).lines.map((line) => this.row(line, width));
    const rule = `├${"─".repeat(Math.max(0, width - 2))}┤`;
    return hasBody ? [this.look.styles.border(rule), ...lines] : lines;
  }

  private roomFor(width: number): number {
    return areaRows(this.look.tui) - 2 - this.footerLines(width).length;
  }

  private roomForBody(width: number): number {
    const pinned = this.pinned();
    if (pinned.length === 0) return this.roomFor(width);
    const taken = this.compose(
      pinned,
      width,
      this.roomFor(width) - RULED_BODY_ROWS,
      FEWEST_PINNED_ROWS,
    ).lines.length;
    return this.roomFor(width) - taken - 1;
  }

  private compose(
    parts: readonly Part[],
    width: number,
    room: number,
    fewest = FEWEST_FITTED_ROWS,
  ): { lines: string[]; followed: Followed | undefined } {
    const inner = Math.max(1, width - SIDES);
    for (const part of parts)
      if ("focused" in part) part.focused = this.focused;
    const rendered = parts.map((part) =>
      part.fit === undefined ? part.render(inner) : undefined,
    );
    const left = rendered.reduce(
      (rows, lines) => rows - (lines?.length ?? 0),
      room,
    );
    const lines: string[] = [];
    let followed: Followed | undefined;
    for (const [index, part] of parts.entries()) {
      let own = rendered[index];
      if (own === undefined) {
        part.fit?.(Math.max(fewest, left));
        own = [...part.render(inner)];
      }
      const marked = part.follow?.();
      if (marked !== undefined)
        followed = { row: lines.length + marked.row, at: marked.at };
      lines.push(...own);
    }
    return { lines, followed };
  }

  private top(width: number): string {
    const { border, bold } = this.look.styles;
    const title = truncateToWidth(
      oneLine(this.options.title()),
      Math.max(1, width - 5),
      "…",
    );
    const fill = "─".repeat(Math.max(0, width - 5 - visibleWidth(title)));
    return `${border("╭─")} ${bold(title)} ${border(`${fill}╮`)}`;
  }

  private footer(width: number): string[] {
    return this.footerLines(width).map((line) =>
      this.row(this.look.styles.muted(line), width),
    );
  }

  private bottom(width: number): string {
    const { border, muted } = this.look.styles;
    const t = this.look.messages(layerMessages);
    const above = this.scroll.scrollTop;
    const below =
      this.contentRows - this.scroll.viewportHeight - this.scroll.scrollTop;
    const more = [
      above > 0 ? t("moreAbove", { count: above }) : "",
      below > 0 ? t("moreBelow", { count: below }) : "",
    ]
      .filter((part) => part !== "")
      .join(" · ");
    if (more === "") return border(`╰${"─".repeat(Math.max(0, width - 2))}╯`);
    const hint = truncateToWidth(more, Math.max(1, width - 5), "…");
    const fill = "─".repeat(Math.max(0, width - 5 - visibleWidth(hint)));
    return `${border("╰─")} ${muted(hint)} ${border(`${fill}╯`)}`;
  }
}
