import { afterEach, describe, expect, it } from "vitest";
import { KEYS, plain, realDelay } from "../ui-support/render";
import { CTRL_P, paletteWorld, section, shows, summary } from "./world";

const rendered: { unmount: () => void }[] = [];
afterEach(() => {
  for (const r of rendered.splice(0)) r.unmount();
});

async function world(...args: Parameters<typeof paletteWorld>) {
  const made = await paletteWorld(...args);
  rendered.push(made.r);
  return made;
}

const marked = (screen: string) =>
  screen.split("\n").find((line) => line.includes("❯ ")) ?? "";

const three = [
  summary("c1", "Release room", { updatedAt: 9 }),
  summary("c2", "Design talk", { updatedAt: 2 }),
  summary("c4", "Billing", { updatedAt: 1 }),
];

describe("the palette with nothing typed", () => {
  it("goes back to the conversation viewed before on ctrl+p, Enter", async () => {
    const { r } = await world({ conversations: three, tabs: ["c4"] });
    await r.press(CTRL_P);
    await r.type("design");
    await r.press(KEYS.enter);
    await realDelay(50);
    await r.press(CTRL_P);
    await shows(r, "Go to");
    expect(marked(plain(r))).toContain("Billing");
    await r.press(KEYS.enter);
    await realDelay(50);
    expect(r.saved.at(-1)).toMatchObject({
      activeTab: 0,
      recent: [{ id: "c4" }, { id: "c2" }],
    });
  });

  it("keeps the order across a restart", async () => {
    const { r } = await world({ conversations: three, recent: ["c4", "c2"] });
    await r.press(CTRL_P);
    await shows(r, "Go to");
    const lines = plain(r).split("\n");
    const at = (name: string) => lines.findIndex((one) => one.includes(name));
    expect(marked(plain(r))).toContain("Billing");
    expect(at("Billing")).toBeLessThan(at("Design talk"));
    expect(at("Design talk")).toBeLessThan(at("Release room"));
  });

  it("starts on the conversation viewed last when something waits above it", async () => {
    const { r, wire } = await world({ conversations: three, recent: ["c2"] });
    wire.store.setState((state) => ({
      targets: {
        ...state.targets,
        routines: section({
          list: [
            {
              id: "f1",
              name: "Nightly check",
              conversationId: "c1",
              unseenFailures: 1,
              unseenReports: 0,
              updatedAt: 2,
              runs: [{ id: "r1", status: "failed", startedAt: 2 }],
            },
          ],
        }),
      },
    }));
    await r.press(CTRL_P);
    await shows(r, "Waiting on you");
    expect(marked(plain(r))).toContain("Design talk");
    await r.press(KEYS.up);
    expect(marked(plain(r))).toContain("Nightly check");
  });
});
