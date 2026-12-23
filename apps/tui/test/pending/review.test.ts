/**
 * Review mode: every waiting item in turn, oldest first, in one layer; skipping, items that come
 * or go meanwhile, how it ends, Esc, and going to an item's conversation.
 */
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vitest";
import { until } from "../support/temp";
import { KEYS, plain, realDelay } from "../ui-support/render";
import { askedFor, PENDING_KEYS, screenShows, tabBar, twoRooms } from "./world";

const noReview = (s: string) => !s.includes("Review ·");

describe("review mode", () => {
  it("does not open when nothing waits, and says so", async () => {
    const w = await twoRooms();
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 0"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Nothing is waiting");
    expect(plain(r)).not.toContain("Review ·");
  });

  it("goes through the items oldest first, one after another, and says when all are done", async () => {
    const w = await twoRooms();
    const q = await w.askIn("Ben", w.ben.group.id, "Which colour?", {
      choices: ["red", "blue"],
    });
    const task = await w.reviewTask(
      "Ada",
      w.ada.group.id,
      "Ship it",
      "Make the release",
    );
    const r = await w.showConversations([w.ben.group.id]);
    await screenShows(r, () => tabBar(r).endsWith("Pending 2"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Review · 2 left");
    expect(plain(r)).toContain("Which colour?");
    expect(plain(r)).toContain("Ben · Ben room");

    await r.press(KEYS.enter);
    await screenShows(r, "Review · 1 left");
    await screenShows(r, "#1 Ship it · in review");
    expect(plain(r)).not.toContain("Which colour?");

    await r.press(KEYS.enter);
    await screenShows(r, "All caught up");
    await screenShows(r, noReview);
    expect(askedFor(w.wire, "inbox.answer")).toEqual([
      { id: q.id, response: { kind: "selection", selections: ["red"] } },
    ]);
    expect(askedFor(w.wire, "tasks.update")).toEqual([
      { taskId: task.id, status: "done" },
    ]);
    // The user stayed where they were.
    expect(tabBar(r)).toContain("1:Ben room");
  }, 120_000);

  it("skips with Tab, and closes saying the rest was skipped when only skipped items are left", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "First?");
    await w.askIn("Ada", w.ada.group.id, "Second?");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 2"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Review · 2 left");
    expect(plain(r)).toContain("First?");
    await r.press(KEYS.tab);
    await screenShows(r, "Review · 1 left");
    expect(plain(r)).toContain("Second?");
    expect(plain(r)).not.toContain("First?");
    await r.press(KEYS.tab);
    await screenShows(r, "Skipped the rest");
    await screenShows(r, noReview);
    expect(askedFor(w.wire, "inbox.answer")).toEqual([]);
    // Skipping is for this review only: the next one starts from the oldest again.
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Review · 2 left");
    expect(plain(r)).toContain("First?");
  });

  it("does not skip on Tab while the answer is on its way", async () => {
    const w = await twoRooms();
    const options = { choices: ["yes", "no"] };
    await w.askIn("Ben", w.ben.group.id, "First?", options);
    await w.askIn("Ada", w.ada.group.id, "Second?", options);
    w.wire.holding.add("inbox.answer");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 2"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "First?");
    await r.press(KEYS.enter);
    await until(() => w.wire.held.length === 1);
    await r.press(KEYS.tab);
    expect(plain(r)).toContain("First?");
    expect(plain(r)).not.toContain("Second?");
    w.wire.held[0]!.release();
    await screenShows(r, "Second?");
  });

  it("leaves with Esc without answering", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "First?");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Review · 1 left");
    await r.press(KEYS.escape);
    await screenShows(r, noReview);
    expect(askedFor(w.wire, "inbox.answer")).toEqual([]);
    expect(tabBar(r).endsWith("Pending 1")).toBe(true);
  });

  it("takes in an item that comes meanwhile, in its turn", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "First?", { choices: ["yes", "no"] });
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Review · 1 left");
    await w.askIn("Ada", w.ada.group.id, "Second?", { choices: ["a", "b"] });
    await screenShows(r, "Review · 2 left");
    expect(plain(r)).toContain("First?");
    await r.press(KEYS.enter);
    await screenShows(r, "Second?");
    expect(plain(r)).toContain("Review · 1 left");
  });

  it("keeps a half typed answer and the cursor while other items come and go", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "First?");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Review · 1 left");
    await r.type("half wri");
    const other = await w.askIn("Ada", w.ada.group.id, "Second?");
    await screenShows(r, "Review · 2 left");
    expect(tabBar(r).endsWith("Pending 2")).toBe(true);
    await w.answerElsewhere(other.id);
    await screenShows(r, "Review · 1 left");
    expect(tabBar(r).endsWith("Pending 1")).toBe(true);
    await r.type("tten");
    expect(plain(r)).toMatch(/❯ half written/);
    await r.press(KEYS.enter);
    await until(() => askedFor(w.wire, "inbox.answer").length === 1);
    expect(askedFor(w.wire, "inbox.answer")[0]).toMatchObject({
      response: { kind: "freeform", text: "half written" },
    });
  });

  it("moves on when the current item is handled elsewhere, saying so", async () => {
    const w = await twoRooms();
    const first = await w.askIn("Ben", w.ben.group.id, "First?");
    await w.askIn("Ada", w.ada.group.id, "Second?");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 2"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "First?");
    await w.answerElsewhere(first.id);
    await screenShows(r, "Already answered elsewhere");
    await r.press(KEYS.enter);
    await screenShows(r, "Second?");
    expect(plain(r)).toContain("Review · 1 left");
  });

  it("goes to the current item's conversation and leaves review mode", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "First?");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Review · 1 left");
    await r.press(PENDING_KEYS.openConversation);
    await screenShows(r, () => tabBar(r).includes("1:Ben room"));
    await screenShows(r, noReview);
    await until(() => !plain(r).includes("Decline"));
  });
});

describe("an answer that lands after review mode was left", () => {
  it("says nothing about review mode ending, left with Esc", async () => {
    const w = await twoRooms();
    const q = await w.askIn("Ben", w.ben.group.id, "First?", {
      choices: ["yes", "no"],
    });
    w.wire.holding.add("inbox.answer");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Review · 1 left");
    await r.press(KEYS.enter);
    await r.press(KEYS.escape);
    await screenShows(r, noReview);
    w.wire.held[0]!.release();
    await until(() => w.interaction(q.id)?.status === "answered");
    await screenShows(r, () => tabBar(r).endsWith("Pending 0"));
    await realDelay(200);
    const shown = r.stdout.frames.map((frame) =>
      stripVTControlCharacters(frame),
    );
    expect(shown.some((frame) => frame.includes("All caught up"))).toBe(false);
  });

  it("says nothing about review mode ending, left for the conversation", async () => {
    const w = await twoRooms();
    const q = await w.askIn("Ben", w.ben.group.id, "First?", {
      choices: ["yes", "no"],
    });
    w.wire.holding.add("inbox.answer");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Review · 1 left");
    await r.press(KEYS.enter);
    await r.press(PENDING_KEYS.openConversation);
    await screenShows(r, () => tabBar(r).includes("1:Ben room"));
    w.wire.held[0]!.release();
    await until(() => w.interaction(q.id)?.status === "answered");
    await realDelay(200);
    const shown = r.stdout.frames.map((frame) =>
      stripVTControlCharacters(frame),
    );
    expect(shown.some((frame) => frame.includes("All caught up"))).toBe(false);
  });
});

describe("a task title or an option that holds a line break", () => {
  it("is drawn on one line", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "Which colour?", {
      choices: ["deep\nred", "blue"],
    });
    await w.reviewTask("Ada", w.ada.group.id, "Ship\nit", "Make the release");
    const r = await w.showConversations([w.ben.group.id]);
    await screenShows(r, () => tabBar(r).endsWith("Pending 2"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Review · 2 left");
    expect(plain(r)).toContain("deep red");
    await r.press(KEYS.enter);
    await screenShows(r, "#1 Ship it · in review");
  }, 120_000);

  it("says why a task left again after the user had accepted it once", async () => {
    const w = await twoRooms();
    const task = await w.reviewTask(
      "Ada",
      w.ada.group.id,
      "Ship it",
      "Make the release",
    );
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "#1 Ship it · in review");
    await r.press(KEYS.enter);
    await screenShows(r, noReview);
    await w.moveTask(task.id, "in_review");
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "#1 Ship it · in review");
    await w.moveTask(task.id, "done");
    await screenShows(r, "#1 was moved to done by You");
  }, 120_000);
});
