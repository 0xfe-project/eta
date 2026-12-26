import type { SelectItem } from "@earendil-works/pi-tui";
import type { Followed, Part } from "./layer-view";
import type { Look } from "./look";
import { stripVTControlCharacters } from "node:util";
import {
  getKeybindings,
  matchesKey,
  SelectList,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { decisionGuard } from "../decision-guard";
import { letterStep } from "../keys";
import { oneLine } from "../text-width";
import { keptIndex } from "./selection";

export type ListItem =
  | { heading: string }
  | {
      key: string;
      label: string;
      hint?: string | undefined;
      disabled?: boolean;
      reason?: string | undefined;
      tag?: string | undefined;
    };

export interface ListOptions {
  items: () => readonly ListItem[];
  empty: () => string;
  onPick: (key: string) => void;
  initialKey?: string | undefined;
  numbered?: boolean;
  cursor?: {
    key: () => string | undefined;
    moved: (key: string) => void;
  };
  check?: {
    initial?: Iterable<string>;
    checked?: () => ReadonlySet<string>;
    onToggle?: (key: string, next: boolean) => void;
    onConfirm: (checked: ReadonlySet<string>) => void;
  };
}

type Entry = Exclude<ListItem, { heading: string }>;

const DEFAULT_ROWS = 11;
const MARKER = "❯ ";

const keyOfItem = (item: ListItem) => ("key" in item ? item.key : undefined);

export class List implements Part {
  readonly takes = "rows";
  private selected: string | undefined;
  private index = 0;
  private moved = false;
  private rows = DEFAULT_ROWS;
  private followed: Followed | undefined;
  private readonly checked: Set<string>;

  private readonly look: Look;
  private readonly options: ListOptions;

  constructor(look: Look, options: ListOptions) {
    this.look = look;
    this.options = options;
    this.checked = new Set(options.check?.initial);
  }

  private ticked(): ReadonlySet<string> {
    return this.options.check?.checked?.() ?? this.checked;
  }

  get selectedKey(): string | undefined {
    this.resolve(this.options.items());
    return this.selected;
  }

  fit(rows: number): void {
    this.rows = rows;
  }

  vacant(): boolean {
    return !this.options.items().some((item) => "key" in item);
  }

  follow(): Followed | undefined {
    return this.followed;
  }

  page(direction: -1 | 1): void {
    const items = this.options.items();
    this.resolve(items);
    const target = this.index + direction * this.visible(items.length);
    const clamped = Math.max(0, Math.min(items.length - 1, target));
    const next = this.selectable(items, clamped, direction);
    if (next !== undefined) this.select(items, next, direction);
  }

  invalidate(): void {}

  handleInput(data: string): boolean {
    const keys = getKeybindings();
    const items = this.options.items();
    const swapped = this.resolve(items);
    if (swapped && keys.matches(data, "tui.select.confirm")) {
      decisionGuard(this.look.tui).decline();
      return true;
    }
    const last = items.length - 1;
    const letter = letterStep(data);
    if (keys.matches(data, "tui.select.up") || letter === -1)
      this.select(items, this.index > 0 ? this.index - 1 : last, -1);
    else if (keys.matches(data, "tui.select.down") || letter === 1)
      this.select(items, this.index < last ? this.index + 1 : 0, 1);
    else if (keys.matches(data, "tui.select.pageUp")) this.page(-1);
    else if (keys.matches(data, "tui.select.pageDown")) this.page(1);
    else if (matchesKey(data, "home")) this.select(items, 0, 1);
    else if (matchesKey(data, "end")) this.select(items, last, -1);
    else if (keys.matches(data, "tui.select.confirm")) this.confirm(items);
    else if (this.options.check && matchesKey(data, "space")) this.tick(items);
    else if (this.options.numbered && /^[1-9]$/.test(data))
      this.pickNumber(items, Number(data));
    else return false;
    decisionGuard(this.look.tui).claim();
    this.look.tui.requestRender();
    return true;
  }

  render(width: number): string[] {
    const items = this.options.items();
    this.resolve(items);
    this.followed = undefined;
    const { styles } = this.look;
    if (this.selected === undefined)
      return wrapTextWithAnsi(styles.muted(this.options.empty()), width);
    let number = 0;
    const rows = items.map((item) => ({
      item,
      number: "key" in item ? (number += 1) : 0,
    }));
    const select = new SelectList(
      rows.map(
        (row, index): SelectItem => ({ value: String(index), label: "" }),
      ),
      this.visible(items.length),
      {
        ...styles.selectList,
        selectedText: (text) => styles.accent(text.replace(/^→ /, MARKER)),
      },
      {
        truncatePrimary: ({ item: { value }, maxWidth }) => {
          const row = rows[Number(value)];
          return row === undefined
            ? ""
            : this.draw(row.item, row.number, maxWidth);
        },
      },
    );
    select.setSelectedIndex(this.index);
    const lines = select.render(width);
    const row = lines.findIndex((line) =>
      stripVTControlCharacters(line).startsWith(MARKER),
    );
    if (row >= 0) this.followed = { row, at: this.selected };
    return lines;
  }

  private draw(item: ListItem, number: number, width: number): string {
    const { styles } = this.look;
    if ("heading" in item)
      return styles.bold(truncateToWidth(oneLine(item.heading), width, "…"));
    const box = this.options.check
      ? `[${this.ticked().has(item.key) ? "x" : " "}] `
      : "";
    const numbering = this.options.numbered ? `${number}. ` : "";
    const label = `${box}${numbering}${oneLine(item.label)}`;
    const note = item.disabled ? (item.reason ?? item.hint) : item.hint;
    const noted = note === undefined ? "" : `  ${oneLine(note)}`;
    const text = item.disabled
      ? styles.muted(`${label}${noted}`)
      : `${label}${noted === "" ? "" : styles.muted(noted)}`;
    if (item.tag === undefined) return truncateToWidth(text, width, "…");
    const tag = oneLine(item.tag);
    const room = Math.max(1, width - visibleWidth(tag) - 2);
    const left = truncateToWidth(text, room, "…");
    const gap = " ".repeat(
      Math.max(0, width - visibleWidth(left) - visibleWidth(tag)),
    );
    return `${left}${gap}${styles.muted(tag)}`;
  }

  private visible(count: number): number {
    return count <= this.rows ? count : Math.max(1, this.rows - 1);
  }

  private resolve(items: readonly ListItem[]): boolean {
    const keys = items.map(keyOfItem);
    const initial = this.options.initialKey;
    const wanted = this.options.cursor
      ? this.options.cursor.key()
      : !this.moved && initial !== undefined && keys.includes(initial)
        ? initial
        : this.selected;
    const kept = keptIndex(keys, wanted, this.index);
    this.index = this.selectable(items, kept, 1) ?? 0;
    const before = this.selected;
    this.selected = keys[this.index];
    const swapped =
      !this.options.cursor && before !== undefined && before !== this.selected;
    if (swapped) decisionGuard(this.look.tui).appeared();
    return swapped;
  }

  private selectable(
    items: readonly ListItem[],
    from: number,
    direction: -1 | 1,
  ): number | undefined {
    for (const step of [direction, -direction])
      for (let at = from; at >= 0 && at < items.length; at += step) {
        const item = items[at];
        if (item !== undefined && "key" in item) return at;
      }
    return undefined;
  }

  private select(
    items: readonly ListItem[],
    target: number,
    direction: -1 | 1,
  ): void {
    const wrapped = items.map((_, step) => {
      const at = target + direction * step;
      return ((at % items.length) + items.length) % items.length;
    });
    const next = wrapped.find((at) => keyOfItem(items[at]!) !== undefined);
    if (next === undefined) return;
    this.moved = true;
    this.index = next;
    this.selected = keyOfItem(items[next]!);
    if (this.selected !== undefined) this.options.cursor?.moved(this.selected);
  }

  private entry(items: readonly ListItem[]): Entry | undefined {
    const item = items[this.index];
    return item !== undefined && "key" in item ? item : undefined;
  }

  private confirm(items: readonly ListItem[]): void {
    if (this.options.check) {
      if (this.selected !== undefined)
        this.options.check.onConfirm(new Set(this.ticked()));
      return;
    }
    const entry = this.entry(items);
    if (entry !== undefined && !entry.disabled) this.options.onPick(entry.key);
  }

  private tick(items: readonly ListItem[]): void {
    const entry = this.entry(items);
    if (entry === undefined || entry.disabled) return;
    const next = !this.ticked().has(entry.key);
    if (!this.options.check?.checked) {
      if (next) this.checked.add(entry.key);
      else this.checked.delete(entry.key);
    }
    this.options.check?.onToggle?.(entry.key, next);
  }

  private pickNumber(items: readonly ListItem[], number: number): void {
    const entries = items.filter((item): item is Entry => "key" in item);
    const picked = entries[number - 1];
    if (picked === undefined) return;
    this.moved = true;
    this.index = items.indexOf(picked);
    this.selected = picked.key;
    if (!picked.disabled) this.options.onPick(picked.key);
  }
}
