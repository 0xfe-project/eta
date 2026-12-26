import type { AttachmentView } from "@eta/client-contracts";
import { wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { cleanText } from "../../../connection/clean";
import { formatSize } from "../render/text";

export type Attached = AttachmentView & { sent?: number };

const SHOWN_LINES = 3;

export class Attachments {
  private files: readonly Attached[] = [];
  private readonly parked = new Map<string, readonly Attached[]>();
  private readonly changed: () => void;

  constructor(changed: () => void) {
    this.changed = changed;
  }

  get list(): readonly Attached[] {
    return this.files;
  }

  get uploading(): readonly Attached[] {
    return this.files.filter((file) => file.sent !== undefined);
  }

  get held(): readonly Attached[] {
    return [...this.files, ...[...this.parked.values()].flat()];
  }

  park(message: string, files: readonly Attached[]): void {
    if (files.length === 0) return;
    this.parked.set(message, [...(this.parked.get(message) ?? []), ...files]);
  }

  parkedFor(message: string): readonly Attached[] {
    return this.parked.get(message) ?? [];
  }

  unpark(message: string): readonly Attached[] {
    const files = this.parkedFor(message);
    this.parked.delete(message);
    this.prepend(files);
    return files;
  }

  discard(message: string, ids: readonly string[]): boolean {
    const parked = this.parkedFor(message);
    const kept = parked.filter((file) => !ids.includes(file.id));
    if (kept.length > 0) this.parked.set(message, kept);
    else this.parked.delete(message);
    return kept.length < parked.length;
  }

  drop(kept: ReadonlySet<string>): void {
    this.parked.clear();
    this.remove(
      this.files.map((file) => file.id).filter((id) => !kept.has(id)),
    );
  }

  has(id: string): boolean {
    return this.files.some((file) => file.id === id);
  }

  append(files: readonly Attached[]): void {
    this.files = [...this.files, ...files];
    this.changed();
  }

  prepend(files: readonly Attached[]): void {
    this.files = [...files, ...this.files];
    this.changed();
  }

  remove(ids: readonly string[]): void {
    this.files = this.files.filter((file) => !ids.includes(file.id));
    this.changed();
  }

  replace(id: string, file: Attached): void {
    this.files = this.files.map((each) => (each.id === id ? file : each));
    this.changed();
  }

  lines(
    width: number,
    wrap: (names: string) => string,
    more: (count: number) => string,
  ): string[] {
    const labels = this.files.map(label);
    for (let hidden = 0; ; hidden++) {
      const names = [
        ...(hidden === 0 ? [] : [more(hidden)]),
        ...labels.slice(hidden),
      ].join(", ");
      const lines = wrapTextWithAnsi(wrap(names), width);
      if (lines.length <= SHOWN_LINES || hidden >= labels.length - 1)
        return lines.slice(0, SHOWN_LINES);
    }
  }
}

export function shownName(name: string): string {
  return cleanText(name).replace(/\s/g, " ");
}

function label(file: Attached): string {
  const name = shownName(file.name);
  const size = formatSize(file.size);
  if (file.sent === undefined) return `${name} (${size})`;
  const percent = Math.floor((file.sent / file.size) * 100);
  return `${name} (${size}, ${percent}%)`;
}
