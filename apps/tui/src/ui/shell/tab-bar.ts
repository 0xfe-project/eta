import type { TabRef } from "../../config/types";
import type { Registry } from "../../extensions/registry";
import type { Source } from "../../extensions/source";
import type { ShellContext, TabStatus } from "../../extensions/types";
import type { Styles } from "../styles";
import type { Session } from "./session";
import type { TabName } from "./tab-names";
import {
  truncateToWidth as cut,
  stripTerminalSequences,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { constant } from "../../extensions/source";
import { oneLine, truncateToWidth } from "../text-width";
import { qualifiersToShow } from "./tab-names";

const TITLE_COLUMNS = 20;
const TAB_GAP = 2;
const LEAST_NOTICE_COLUMNS = 16;
const QUALIFIER_SEPARATOR = " · ";
const NO_QUALIFIERS: readonly string[] = Object.freeze([]);

const STATUS_MARKS: Record<
  TabStatus,
  { mark: string; token: "accent" | "warning" | "success" | "error" }
> = {
  running: { mark: "●", token: "accent" },
  waiting: { mark: "!", token: "warning" },
  done: { mark: "✓", token: "success" },
  failed: { mark: "✗", token: "error" },
};

interface Label {
  title: Source<string>;
  status: Source<TabStatus | undefined>;
  qualifiers: Source<readonly string[]>;
  release: () => void;
}

interface Pinned {
  label: Source<string>;
  attention: Source<boolean>;
}

function listen(sources: readonly Source<unknown>[], redraw: () => void) {
  const releases = sources.map((source) => source.subscribe(redraw));
  return () => {
    for (const release of releases) release();
  };
}

export class TabBar {
  private readonly labels = new Map<string, Label>();
  private readonly pinned: readonly Pinned[];
  private readonly releasePinned: () => void;
  private readonly ctx: ShellContext;
  private readonly registry: Registry;
  private readonly session: Session;
  private readonly styles: Styles;

  constructor(
    ctx: ShellContext,
    registry: Registry,
    session: Session,
    styles: Styles,
  ) {
    this.ctx = ctx;
    this.registry = registry;
    this.session = session;
    this.styles = styles;
    this.pinned = registry.pinnedTabs.map((entry) => ({
      label: entry.label(ctx),
      attention: entry.attention?.(ctx) ?? constant(false),
    }));
    this.releasePinned = listen(
      this.pinned.flatMap((each) => [each.label, each.attention]),
      () => ctx.tui.requestRender(),
    );
  }

  follow(): void {
    const open = new Map(
      this.session.store
        .getState()
        .tabs.map((tab) => [JSON.stringify([tab.kind, tab.id]), tab]),
    );
    for (const [key, label] of this.labels)
      if (!open.has(key)) {
        this.labels.delete(key);
        label.release();
      }
    for (const [key, tab] of open)
      if (!this.labels.has(key)) {
        const label = this.label(tab);
        if (label) this.labels.set(key, label);
      }
  }

  dispose(): void {
    for (const label of this.labels.values()) label.release();
    this.labels.clear();
    this.releasePinned();
  }

  line(width: number, passing: string): string {
    const { tabs, activeTab } = this.session.store.getState();
    const keys = tabs.map((tab) => JSON.stringify([tab.kind, tab.id]));
    const names = new Map<string, TabName>();
    tabs.forEach((tab, index) => {
      const key = keys[index]!;
      const label = this.labels.get(key);
      if (label)
        names.set(key, {
          shown: truncateToWidth(oneLine(label.title.get()), TITLE_COLUMNS),
          qualifiers: label.qualifiers.get(),
        });
    });
    const qualified = qualifiersToShow(names);
    const open = keys.map((key, index) =>
      this.drawn(
        index + 1,
        names.get(key)?.shown ??
          truncateToWidth(tabs[index]!.id, TITLE_COLUMNS),
        qualified.get(key) ?? NO_QUALIFIERS,
        this.labels.get(key)?.status.get(),
        index === activeTab,
      ),
    );
    const right = this.pinned
      .map(({ label, attention }) => {
        const paint = attention.get() ? this.styles.warning : this.styles.muted;
        return `${" ".repeat(TAB_GAP)}${paint(oneLine(label.get()))}`;
      })
      .join("");
    const all = open.join(" ".repeat(TAB_GAP));
    const front = activeTab === undefined ? "" : (open[activeTab] ?? "");
    const marked =
      activeTab === undefined
        ? this.hidden(open.length, "…")
        : this.window(open, activeTab, 0);
    return passing === ""
      ? this.justified(
          this.window(open, activeTab, width - visibleWidth(right)),
          right,
          width,
        )
      : this.withPassing({ all, front, marked, passing, right }, width);
  }

  private window(
    open: readonly string[],
    active: number | undefined,
    room: number,
  ): string {
    const gap = " ".repeat(TAB_GAP);
    const drawn = (from: number, to: number) =>
      [
        this.hidden(from, "‹"),
        ...open.slice(from, to),
        this.hidden(open.length - to, "›"),
      ]
        .filter((part) => part !== "")
        .join(gap);
    let from = active ?? 0;
    let to = Math.min(open.length, from + 1);
    const fits = (nextFrom: number, nextTo: number) =>
      visibleWidth(drawn(nextFrom, nextTo)) <= room;
    for (let grew = true; grew; ) {
      grew = false;
      if (to < open.length && fits(from, to + 1)) {
        to += 1;
        grew = true;
      }
      if (from > 0 && fits(from - 1, to)) {
        from -= 1;
        grew = true;
      }
    }
    if (fits(from, to) || room <= 0) return drawn(from, to);
    const before = this.hidden(from, "‹");
    const after = this.hidden(open.length - to, "›");
    const around = [before, after].filter((part) => part !== "");
    const spare =
      room -
      around.reduce((sum, part) => sum + visibleWidth(part) + TAB_GAP, 0);
    return [before, cut(open[from] ?? "", Math.max(1, spare), "…"), after]
      .filter((part) => part !== "")
      .join(gap);
  }

  private hidden(count: number, mark: "‹" | "›" | "…"): string {
    if (count === 0) return "";
    return this.styles.muted(
      mark === "›" ? `${count}${mark}` : `${mark}${count}`,
    );
  }

  private withPassing(
    parts: {
      all: string;
      front: string;
      marked: string;
      passing: string;
      right: string;
    },
    width: number,
  ): string {
    const { all, front, marked, passing, right } = parts;
    const gap = " ".repeat(TAB_GAP);
    const after = (tabs: string) => (tabs === "" ? "" : `${tabs}${gap}`);
    const needed = visibleWidth(passing);
    const whole = `${after(all)}${passing}`;
    if (visibleWidth(whole) + visibleWidth(right) <= width)
      return this.justified(whole, right, width);
    const lead = after(front);
    const spare = width - visibleWidth(lead);
    const beside = spare - visibleWidth(right);
    const yields =
      beside < Math.min(needed, LEAST_NOTICE_COLUMNS) ||
      (beside < needed && needed <= spare);
    const pinned = yields ? "" : right;
    const counted = `${after(marked)}${passing}`;
    if (visibleWidth(counted) + visibleWidth(pinned) <= width)
      return this.justified(counted, pinned, width);
    const room = Math.max(0, spare - visibleWidth(pinned));
    return this.justified(`${lead}${cut(passing, room, "…")}`, pinned, width);
  }

  private justified(left: string, right: string, width: number): string {
    const room = Math.max(0, width - visibleWidth(right));
    const shown = cut(left, room, "");
    const gap = " ".repeat(Math.max(0, room - visibleWidth(shown)));
    return cut(`${shown}${gap}${right}`, width, "");
  }

  private drawn(
    number: number,
    shown: string,
    qualifiers: readonly string[],
    status: TabStatus | undefined,
    active: boolean,
  ): string {
    const name =
      qualifiers.length === 0
        ? shown
        : `${shown} (${qualifiers.join(QUALIFIER_SEPARATOR)})`;
    const text = `${number}:${stripTerminalSequences(oneLine(name))}`;
    const styled = active
      ? this.styles.bold(this.styles.accent(text))
      : this.styles.muted(text);
    if (status === undefined) return styled;
    const { mark, token } = STATUS_MARKS[status];
    return `${styled} ${this.styles[token](mark)}`;
  }

  private label(tab: TabRef): Label | undefined {
    const view = this.registry.view(tab.kind);
    if (view === undefined) return undefined;
    const sources = {
      title: view.title(tab, this.ctx),
      status: view.status?.(tab, this.ctx) ?? constant(undefined),
      qualifiers: view.qualifiers?.(tab, this.ctx) ?? constant(NO_QUALIFIERS),
    };
    return {
      ...sources,
      release: listen(Object.values(sources), () =>
        this.ctx.tui.requestRender(),
      ),
    };
  }
}
