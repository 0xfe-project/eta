import { describe, expect, it } from "vitest";
import { call, say } from "../../../eta/test/support/models";
import { until } from "../support/temp";
import { KEYS, plain, realDelay } from "../ui-support/render";
import { askedFor, PENDING_KEYS, screenShows, tabBar, twoRooms } from "./world";

const CTRL_J = "\n";
const CTRL_K = "\u000B";
const READABLE_MS = 900;

async function draftOnScreen() {
  const w = await twoRooms();
  w.behaviours.set("Ben", (request) =>
    request.lastRole === "toolResult"
      ? say("Drafted.")
      : call("draft_task", { title: "Ship it", goal: "g", acceptance: "a" }),
  );
  await w.send(w.ben.group.id, "draft it");
  const r = await w.show();
  await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
  await r.press(PENDING_KEYS.review);
  await screenShows(r, "❯ Confirm");
  await realDelay(READABLE_MS);
  return { w, r };
}

const marked = (screen: string) => /❯ (\w+)/.exec(screen)?.[1];

describe("moving in a waiting item with no text field", () => {
  it.each([
    ["Ctrl+J", CTRL_J],
    ["j", "j"],
    ["Ctrl+N", "\u000E"],
  ])(
    "moves with %s and decides nothing",
    async (_name, key) => {
      const { w, r } = await draftOnScreen();
      await r.hasty(key);
      expect(marked(plain(r))).toBe("Discard");
      await r.hasty(key === "j" ? "k" : key === CTRL_J ? CTRL_K : "\u0010");
      expect(marked(plain(r))).toBe("Confirm");
      expect(askedFor(w.wire, "tasks.confirmDraft")).toEqual([]);
      expect(askedFor(w.wire, "tasks.discardDraft")).toEqual([]);
    },
    120_000,
  );

  it("says nothing about a letter that does nothing here", async () => {
    const { r } = await draftOnScreen();
    await r.hasty("x");
    await realDelay(100);
    expect(tabBar(r)).not.toContain("did not arrive");
  });

  it("still refuses to decide after a word whose last letter moves", async () => {
    const { w, r } = await draftOnScreen();
    for (const key of ["o", "k", KEYS.enter]) await r.hasty(key);
    await realDelay(200);
    expect(askedFor(w.wire, "tasks.confirmDraft")).toEqual([]);
    expect(tabBar(r)).toContain("pause a moment");
  });
});

describe("j in a question that can be typed into", () => {
  it("is text", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "Name?");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Name?");
    await realDelay(READABLE_MS);
    await r.type("jk");
    expect(plain(r)).toContain("❯ jk");
    expect(askedFor(w.wire, "inbox.answer")).toEqual([]);
    await r.press(KEYS.enter);
    await until(() => askedFor(w.wire, "inbox.answer").length === 1);
  });
});
