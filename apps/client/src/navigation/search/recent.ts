import type { RecentEntry } from "./model";
import { signal, Storage } from "nsh";

/** The groups and tasks opened last, newest first, for the palette's empty input; kept per device. */
const key = "eta.search.recent";
const kept = 20;
const recent = signal<RecentEntry[]>([]);
let loaded = false;
let edited = false;

function load() {
  if (loaded) return;
  loaded = true;
  void Storage.getItem(key)
    .then((value) => {
      if (edited || !value) return;
      const list = JSON.parse(value) as unknown;
      if (Array.isArray(list))
        recent.set(
          list.filter(
            (entry): entry is RecentEntry =>
              typeof entry?.id === "string" &&
              (entry.kind === "group" || entry.kind === "task") &&
              typeof entry.at === "number",
          ),
        );
    })
    .catch(() => {});
}

export function recentPlaces(): RecentEntry[] {
  load();
  return recent();
}

/** `id` was opened now: it goes to the front of the list. */
export function rememberPlace(kind: RecentEntry["kind"], id: string) {
  if (!id) return;
  load();
  edited = true;
  const next = [
    { kind, id, at: Date.now() },
    ...recent().filter((entry) => !(entry.kind === kind && entry.id === id)),
  ].slice(0, kept);
  recent.set(next);
  void Storage.setItem(key, JSON.stringify(next)).catch(() => {});
}
