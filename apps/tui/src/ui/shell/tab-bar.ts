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

  line(width: number): string {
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
    const open = keys
      .map((key, index) =>
        this.drawn(
          index + 1,
          names.get(key)?.shown ??
            truncateToWidth(tabs[index]!.id, TITLE_COLUMNS),
          qualified.get(key) ?? NO_QUALIFIERS,
          this.labels.get(key)?.status.get(),
          index === activeTab,
        ),
      )
      .join(" ".repeat(TAB_GAP));
    const right = this.pinned
      .map(({ label, attention }) => {
        const paint = attention.get() ? this.styles.warning : this.styles.muted;
        return `${" ".repeat(TAB_GAP)}${paint(oneLine(label.get()))}`;
      })
      .join("");
    const room = Math.max(0, width - visibleWidth(right));
    const left = cut(open, room, "");
    const gap = " ".repeat(Math.max(0, room - visibleWidth(left)));
    return cut(`${left}${gap}${right}`, width, "");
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
