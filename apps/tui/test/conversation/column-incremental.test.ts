/**
 * The column lays out again only from where something changed. Whatever the change, its lines and
 * rows are those of a column that has never seen anything else.
 */
import type {
  RenderItem,
  TranscriptItem,
} from "../../src/ext/conversation/contract";
import { describe, expect, it } from "vitest";
import { TranscriptColumn } from "../../src/ext/conversation/transcript/column";
import { createStyles } from "../../src/ui/styles";
import { testConfig } from "../ui-support/config";

const config = testConfig();
const styles = createStyles(() => config.theme);

function renderer(): RenderItem {
  return ((item: TranscriptItem, options: { width: number }) => {
    const text = "text" in item ? item.text : item.kind;
    const plain = text.split("|").map((line) => line.slice(0, options.width));
    return {
      lines: plain,
      plain,
      source: text,
      foldable: false,
      ...(item.kind === "author"
        ? {
            frame: {
              name: item.name,
              nameStyle: { open: "", close: "" },
              border: { open: "", close: "" },
            },
          }
        : {}),
    };
  }) as RenderItem;
}

interface Scene {
  items: readonly TranscriptItem[];
  expanded: ReadonlySet<string>;
  width: number;
}

function column(scene: () => Scene) {
  let expanded: ReadonlySet<string> | undefined;
  let isExpanded = (_key: string) => false;
  return new TranscriptColumn(
    renderer(),
    styles,
    () => {
      const now = scene();
      if (now.expanded !== expanded) {
        const set = now.expanded;
        expanded = set;
        isExpanded = (key) => set.has(key);
      }
      return {
        items: now.items,
        previewLines: 5,
        theme: config.theme,
        locale: "en",
        isExpanded,
      };
    },
    () => ({ anchor: undefined, height: 6 }),
  );
}

const text = (key: string, value: string): TranscriptItem => ({
  kind: "text",
  key,
  text: value,
  streaming: false,
});

const author = (key: string, name: string): TranscriptItem =>
  ({
    kind: "author",
    key,
    name,
    agentId: name,
    members: [name],
  }) as TranscriptItem;

function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 16807) % 2147483647;
    return state % below;
  };
}

function reply(next: (below: number) => number, id: number): TranscriptItem[] {
  const words = () =>
    Array.from({ length: 1 + next(3) }, () => "w".repeat(1 + next(30))).join(
      "|",
    );
  return next(2) === 0
    ? [text(`u${id}`, words())]
    : [
        author(`r${id}:author`, `agent${next(2)}`),
        ...Array.from({ length: next(4) }, (_, at) =>
          text(`r${id}:t${at}`, words()),
        ),
      ];
}

const snapshot = (subject: TranscriptColumn, lines: readonly string[]) => ({
  lines: [...lines],
  keys: [...subject.rows.keys],
  starts: [...subject.rows.starts],
  counts: [...subject.rows.counts],
  total: subject.rows.total,
  found: subject.rows.keys.map((key) => subject.rows.indexOf.get(key)),
});

describe("laying out from the change on", () => {
  it("gives what a fresh column gives, through random changes", () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const next = random(seed);
      let id = 0;
      let scene: Scene = { items: [], expanded: new Set(), width: 60 };
      const kept = column(() => scene);
      for (let step = 0; step < 40; step += 1) {
        const items = [...scene.items];
        let { width, expanded } = scene;
        const at = next(items.length + 1);
        switch (next(8)) {
          case 0:
          case 1:
            items.push(...reply(next, (id += 1)));
            break;
          case 2: {
            const tail = items.at(-1);
            if (tail?.kind === "text")
              items[items.length - 1] = text(tail.key, `${tail.text}|more`);
            break;
          }
          case 3:
            items.splice(at, 1 + next(3));
            break;
          case 4:
            items.splice(at, 0, ...reply(next, (id += 1)));
            break;
          case 5:
            width = 20 + next(60);
            break;
          case 6:
            expanded = new Set(items[at] ? [items[at].key] : []);
            break;
          default:
            kept.drawSome(next(2), next(2) === 0);
        }
        scene = { items, expanded, width };
        kept.render(scene.width);
        while (kept.drawSome(1000, true));
        const lines = kept.render(scene.width);
        const fresh = column(() => scene);
        fresh.render(scene.width);
        while (fresh.drawSome(1000, true));
        expect(snapshot(kept, lines), `seed ${seed} step ${step}`).toEqual(
          snapshot(fresh, fresh.render(scene.width)),
        );
      }
    }
  });
});
