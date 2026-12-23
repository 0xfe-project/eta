/**
 * The pending entry at the right end of the tab bar: its number follows the host, it asks for
 * attention while something waits, it opens the panel once, and a new item changes nothing else
 * on the screen.
 */
import { describe, expect, it, vi } from "vitest";
import { KEYS, plain, realDelay } from "../ui-support/render";
import { PENDING_KEYS, probe, screenShows, tabBar, twoRooms } from "./world";

const READ_MS = 650;

vi.hoisted(() => {
  globalThis.process.env.FORCE_COLOR = "3";
});

const PANEL = "Waiting and conversations";

describe("the pending entry", () => {
  it("counts the questions and tasks waiting, and follows the host as they come and go", async () => {
    const w = await twoRooms();
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 0"));

    const question = await w.askIn("Ben", w.ben.group.id, "Which colour?", {
      choices: ["red", "blue"],
    });
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));

    const task = await w.reviewTask(
      "Ada",
      w.ada.group.id,
      "Ship it",
      "Make the release",
    );
    await screenShows(r, () => tabBar(r).endsWith("Pending 2"));

    await w.answerElsewhere(question.id, "red");
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));

    await w.moveTask(task.id, "blocked");
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await w.moveTask(task.id, "done");
    await screenShows(r, () => tabBar(r).endsWith("Pending 0"));
  }, 120_000);

  it("opens nothing, rings nothing and notifies nothing when a question comes", async () => {
    const w = await twoRooms();
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 0"));
    const before = plain(r).split("\n").slice(0, -1).join("\n");
    await w.askIn("Ben", w.ben.group.id, "Which colour?");
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));

    expect(plain(r)).not.toContain(PANEL);
    // Everything above the tab bar is as it was: the home screen and the status line.
    expect(plain(r).split("\n").slice(0, -1).join("\n")).toBe(before);
    const written = r.stdout.frames.join("").replaceAll("\u001B]8;;\u0007", "");
    expect(written).not.toContain("\u0007");
    // Terminal notifications: OSC 9 and OSC 777.
    expect(written).not.toContain("\u001B]9;");
    expect(written).not.toContain("\u001B]777;");
  });

  it("opens the panel when selected, and selecting it again with the panel open opens no second one", async () => {
    const w = await twoRooms();
    const watch = probe();
    const r = await w.show(undefined, { extensions: [watch.extension] });
    await screenShows(r, () => tabBar(r).endsWith("Pending 0"));

    watch.ctx().selectPinnedTab("pending");
    await screenShows(r, PANEL);
    watch.ctx().selectPinnedTab("pending");
    await screenShows(r, PANEL);

    await realDelay(READ_MS);
    await r.press(KEYS.escape);
    await screenShows(r, (s) => !s.includes(PANEL));
  });
});

describe("the pending entry after the panel closed", () => {
  it("opens the panel again, however the panel was closed", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "Which colour?", {
      choices: ["red", "blue"],
    });
    const watch = probe();
    const r = await w.show(undefined, { extensions: [watch.extension] });
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));

    // Closed with Esc: the entry and Left both open it again.
    watch.ctx().selectPinnedTab("pending");
    await screenShows(r, PANEL);
    await realDelay(READ_MS);
    await r.press(KEYS.escape);
    await screenShows(r, (s) => !s.includes(PANEL));
    watch.ctx().selectPinnedTab("pending");
    await screenShows(r, PANEL);
    await realDelay(READ_MS);
    await r.press(KEYS.escape);
    await screenShows(r, (s) => !s.includes(PANEL));
    await r.press(KEYS.left);
    await screenShows(r, PANEL);

    // Closed by going to the item's conversation from the item over it.
    await r.press(KEYS.enter);
    await screenShows(r, "Ben · Ben room");
    await r.press(PENDING_KEYS.openConversation);
    await screenShows(r, () => tabBar(r).includes("1:Ben room"));
    await screenShows(r, (s) => !s.includes(PANEL) && !s.includes("Decline"));
    watch.ctx().selectPinnedTab("pending");
    await screenShows(r, PANEL);

    // Closed by opening a conversation from it.
    await realDelay(READ_MS);
    await r.press(KEYS.down);
    await r.press(KEYS.enter);
    await screenShows(r, (s) => !s.includes(PANEL));
    watch.ctx().selectPinnedTab("pending");
    await screenShows(r, PANEL);
  });
});

describe("the pending entry's colour", () => {
  // The test theme's warning and muted colours, yellow and gray.
  const WARNING = "\u001B[33m";
  const MUTED = "\u001B[90m";
  const drawnBar = (r: { lastFrame: () => string }) =>
    r.lastFrame().split("\n").at(-1) ?? "";

  it("is the warning colour while something waits, and muted once nothing does", async () => {
    const w = await twoRooms();
    const task = await w.reviewTask("Ada", w.ada.group.id, "One", "One");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    expect(drawnBar(r)).toContain(`${WARNING}Pending 1`);

    await w.moveTask(task.id, "todo");
    await screenShows(r, () => tabBar(r).endsWith("Pending 0"));
    expect(drawnBar(r)).toContain(`${MUTED}Pending 0`);
  }, 120_000);
});
