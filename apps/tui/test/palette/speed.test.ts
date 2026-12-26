import { describe, expect, it } from "vitest";
import { paletteView } from "../../src/ext/palette/view";
import { testConfig } from "../ui-support/config";
import { fakeWire } from "../ui-support/fake-wire";
import { KEYS } from "../ui-support/render";
import { viewScreen } from "../ui-support/view";
import { section, summary } from "./world";

const TYPED = [
  "r",
  "o",
  "o",
  "m",
  " ",
  "4",
  ...Array.from<string>({ length: 6 }).fill(KEYS.backspace),
];

const READS_PER_CONVERSATION = 10;

async function mostNameReads(count: number): Promise<number> {
  let reads = 0;
  const list = Array.from({ length: count }, (_, at) => {
    const name = `Room ${at % 50} 发布 topic`;
    return Object.defineProperty(
      summary(`c${at}`, name, { updatedAt: at }),
      "name",
      {
        enumerable: true,
        get: () => {
          reads += 1;
          return name;
        },
      },
    );
  });
  const wire = fakeWire({
    targets: {
      agents: section({ list: [] }),
      conversations: section({ list }),
    },
  });
  const screen = viewScreen({ columns: 80, rows: 24 });
  const view = paletteView(
    {
      ...screen.look,
      wire,
      locale: "en",
      config: testConfig(),
      commands: [],
      activeTab: undefined,
      recentTabs: [],
    } as never,
    { close: () => {} },
  );
  screen.show(view);
  let most = 0;
  for (const key of TYPED) {
    reads = 0;
    await screen.press(key);
    most = Math.max(most, reads);
  }
  expect(screen.text()).toContain("Go to");
  view.dispose();
  return most;
}

describe("the palette with many conversations", () => {
  it("reads each name a bounded number of times for one key", async () => {
    for (const count of [50, 500]) {
      const reads = await mostNameReads(count);
      expect(reads, `${count} conversations`).toBeGreaterThanOrEqual(count);
      expect(reads, `${count} conversations`).toBeLessThanOrEqual(
        count * READS_PER_CONVERSATION,
      );
    }
  });
});
