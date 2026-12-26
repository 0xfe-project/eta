/** The bottom of the screen: one tab line that also carries what passes, and a line for what stays. */
import type { NoticeTone } from "../src/extensions/types";
import { afterEach, describe, expect, it } from "vitest";
import { renderApp, TEST_URL } from "./ui-support/app";
import { testConfig } from "./ui-support/config";
import { flush, KEYS, plain } from "./ui-support/render";
import { testFeature } from "./ui-support/test-extension";

const open: { unmount: () => void }[] = [];
afterEach(() => {
  for (const r of open.splice(0)) r.unmount();
});

type Options = NonNullable<Parameters<typeof renderApp>[0]>;

const TABS = ["login", "release", "docs"];

async function shell(options: Options = {}, tabs: readonly string[] = TABS) {
  const feature = testFeature();
  const r = await renderApp({
    columns: 80,
    rows: 24,
    ...options,
    extensions: [feature.extension],
    without: ["pending"],
    state: {
      tabs: tabs.map((id) => ({ kind: "chat", id })),
      activeTab: undefined,
    },
  });
  open.push(r);
  await r.type("/grab");
  await r.press(KEYS.enter);
  const front = async (index: number) => {
    await r.press(KEYS.alt(String(index)));
  };
  const say = async (text: string, tone: NoticeTone = "info") => {
    feature.ctx().notify(text, tone);
    await flush();
  };
  const lines = () => plain(r).split("\n");
  return { r, feature, front, say, lines };
}

describe("the bottom of the screen", () => {
  it("is the tab line alone", async () => {
    const { front, lines } = await shell();
    await front(1);
    const all = lines();
    expect(all.at(-1)).toContain("1:login");
    expect(all.at(-1)).toContain("Pending 3");
    expect(all.at(-2)).toBe("");
  });

  it("carries a notice after the tabs, moving no other line", async () => {
    const { front, say, lines } = await shell();
    await front(1);
    const before = lines();
    await say("Saved the file.");
    const after = lines();
    expect(after.slice(0, -1)).toEqual(before.slice(0, -1));
    expect(after.at(-1)).toMatch(
      /^1:login +2:release +3:docs +Saved the file\. +Pending 3$/,
    );
  });

  it("shrinks the tabs to the one in front before it cuts a notice", async () => {
    const { front, say, lines } = await shell({ columns: 40 });
    await front(2);
    await say("Saved the file.");
    expect(lines().at(-1)).toMatch(/^2:release +Saved the file\. +Pending 3$/);
  });

  it("cuts a notice that still does not fit, never the tab in front", async () => {
    const { front, say, lines } = await shell({ columns: 40 });
    await front(2);
    await say("Could not save the file because the disk is full.");
    expect(lines().at(-1)).toMatch(/^2:release +Could not sav.*… +Pending 3$/);
  });

  it("gives up the pending count before a notice is cut to nothing", async () => {
    const { front, say, lines } = await shell({ columns: 40 }, [
      "a-very-long-tab-name-here",
    ]);
    await front(1);
    await say("Could not save the file.");
    const last = lines().at(-1)!;
    expect(last).toContain("1:a-very-long-tab");
    expect(last).toContain("Could not sav");
    expect(last).not.toContain("Pending");
  });

  it("gives up the pending count when that lets the notice show whole", async () => {
    const { front, say, lines } = await shell({ columns: 40 });
    await front(2);
    await say("Saved the file to the disk.");
    expect(lines().at(-1)).toMatch(
      /^2:release +Saved the file to the disk\. *$/,
    );
  });

  it("lets the notice go when the user switches tabs", async () => {
    const { r, front, say, lines } = await shell({ columns: 40 });
    await front(1);
    await say("Saved the file.");
    await r.press(KEYS.altRight);
    expect(lines().at(-1)).not.toContain("Saved");
    expect(lines().at(-1)).toContain("1:login");
    expect(lines().at(-1)).toContain("3:docs");
  });

  it("asks for the second quit key on the tab line", async () => {
    const { r, front, lines } = await shell();
    await front(1);
    const before = lines();
    await r.press(KEYS.ctrlC);
    expect(lines().slice(0, -1)).toEqual(before.slice(0, -1));
    expect(lines().at(-1)).toContain("Press Ctrl+C again to quit");
  });

  it("shows a notice on the home screen, on the same line", async () => {
    const { say, lines } = await shell({}, []);
    await say("Saved the file.");
    expect(lines().at(-1)).toMatch(/Saved the file\. +Pending 3$/);
  });

  it("shows the quit hint where there is no tab line", async () => {
    const r = await renderApp({
      phase: { name: "connecting", url: TEST_URL },
    } as Options);
    open.push(r);
    await r.press(KEYS.ctrlC);
    expect(plain(r)).toContain("Press Ctrl+C again to quit");
  });

  it("gives a lasting warning a line of its own above the tabs", async () => {
    const { front, say, lines } = await shell({
      phase: { name: "connected", url: TEST_URL, temporary: true },
      columns: 120,
    });
    await front(1);
    expect(lines().at(-2)).toContain("Temporary host:");
    await say("Saved the file.");
    expect(lines().at(-2)).toContain("Temporary host:");
    expect(lines().at(-2)).not.toContain("Saved");
    expect(lines().at(-1)).toContain("Saved the file.");
  });

  it("puts the line at the top with the tabs, warnings staying below", async () => {
    const { front, say, lines } = await shell({
      config: testConfig({ layout: { tabBar: "top" } }),
      phase: { name: "connected", url: TEST_URL, temporary: true },
      columns: 120,
    });
    await front(1);
    await say("Saved the file.");
    expect(lines()[0]).toContain("Saved the file.");
    expect(lines().at(-1)).toContain("Temporary host:");
  });
});
