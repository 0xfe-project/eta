/**
 * A run of keys acts only on the screen it started on: what is typed past the end of one item,
 * past a layer that closed by itself or past a covered screen reaches nothing else, and the user
 * is told that it did not arrive.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { HANG } from "../../../eta/test/support/models";
import { until } from "../support/temp";
import { TEST_URL } from "../ui-support/app";
import { flush, KEYS, plain } from "../ui-support/render";
import { askedFor, PENDING_KEYS, screenShows, tabBar, twoRooms } from "./world";

const LETTER_MS = 80;
const READING_MS = 700;
const PAUSE_MS = 1_100;

type World = Awaited<ReturnType<typeof twoRooms>>;
type Screen = Awaited<ReturnType<World["show"]>>;

function stoppedClock() {
  let now = performance.now();
  vi.spyOn(performance, "now").mockImplementation(() => now);
  return (ms: number) => {
    now += ms;
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

async function typing(r: Screen, later: (ms: number) => void, text: string) {
  for (const char of text) {
    later(LETTER_MS);
    await r.hasty(char === "\n" ? KEYS.enter : char);
  }
}

const sent = (w: World) =>
  askedFor(w.wire, "conversations.send").map((args) => args.text);

describe("typing on after answering one item", () => {
  it("answers no second item with the rest of the sentence, and says so", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "Read the logs?");
    await w.askIn("Ada", w.ada.group.id, "Drop the database?");
    const later = stoppedClock();
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 2"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Read the logs?");
    later(PAUSE_MS);
    await typing(r, later, "keep the archive\n");
    await screenShows(r, "Drop the database?");
    await typing(r, later, "but delete the rest\n");
    expect(askedFor(w.wire, "inbox.answer")).toHaveLength(1);
    expect(plain(r)).not.toContain("delete the rest");
    expect(plain(r)).toContain("pause a moment");
  });
});

describe("n pressed before the next item could be read", () => {
  it("does not leave its Enter to pick the first row", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "Read the logs?", {
      choices: ["Yes", "No"],
    });
    await w.askIn("Ada", w.ada.group.id, "Run the script?", {
      choices: ["Allow", "Deny"],
    });
    const later = stoppedClock();
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 2"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Read the logs?");
    later(PAUSE_MS);
    await r.hasty(KEYS.enter);
    await screenShows(r, "Run the script?");
    later(400);
    await r.hasty("n");
    expect(plain(r)).toContain("did not arrive");
    later(350);
    await r.hasty(KEYS.enter);
    await flush();
    expect(askedFor(w.wire, "inbox.answer")).toHaveLength(1);
    expect(plain(r)).toContain("pause a moment");
    later(PAUSE_MS);
    await r.hasty(KEYS.enter);
    await until(() => askedFor(w.wire, "inbox.answer").length === 2);
  });
});

describe("typing while a layer waits for the host and then closes", () => {
  it("leaves no second half of the sentence in the input box", async () => {
    const w = await twoRooms();
    w.wire.holding.add("conversations.setSteward");
    const later = stoppedClock();
    const r = await w.showConversations([w.ada.group.id]);
    await screenShows(r, "Write a message");
    later(PAUSE_MS);
    await r.hasty(KEYS.paste("/steward"));
    later(LETTER_MS);
    await r.hasty(KEYS.enter);
    await screenShows(r, "Steward of Ada room");
    later(READING_MS);
    await r.hasty(KEYS.enter);
    await until(() => w.wire.held.length === 1);
    await typing(r, later, "do not ");
    expect(plain(r)).toContain("did not arrive");
    w.wire.held[0]!.release();
    await screenShows(r, "Write a message");
    await typing(r, later, "delete anything\n");
    await flush();
    expect(sent(w)).toEqual([]);
    expect(plain(r)).toContain("Write a message");
    later(PAUSE_MS);
    await typing(r, later, "hello\n");
    await until(() => sent(w).length === 1);
    expect(sent(w)).toEqual(["hello"]);
  });
});

describe("the Tab right after a covered screen comes back", () => {
  it("does not put half a message into the running reply", async () => {
    const w = await twoRooms();
    w.behaviours.set("Ada", () => HANG);
    await w.send(w.ada.group.id, "start");
    const later = stoppedClock();
    const r = await w.showConversations([w.ada.group.id]);
    await screenShows(r, "steer");
    later(PAUSE_MS);
    await typing(r, later, "delete everything");
    r.controller.setPhase({
      name: "reconnecting",
      url: TEST_URL,
      temporary: false,
      since: Date.now(),
      hadConnection: true,
      stillRetryingEveryMs: 5_000,
    });
    await flush();
    await typing(r, later, " except the logs");
    r.controller.setPhase({
      name: "connected",
      url: TEST_URL,
      temporary: false,
    });
    await flush();
    later(LETTER_MS);
    await r.hasty(KEYS.tab);
    await flush();
    expect(sent(w)).toEqual([]);
    later(PAUSE_MS);
    await r.hasty(KEYS.tab);
    await until(() => sent(w).length === 1);
  });
});

describe("a word on a screen that reads none of it", () => {
  it.each(["no\n", "no, keep it\n"])(
    "does not let the Enter that ends %j answer the row under the cursor",
    async (words) => {
      const w = await twoRooms();
      await w.askIn("Ben", w.ben.group.id, "Run the script?", {
        choices: ["Allow", "Deny"],
      });
      const later = stoppedClock();
      const r = await w.show();
      await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
      await r.press(PENDING_KEYS.review);
      await screenShows(r, "Run the script?");
      later(PAUSE_MS);
      await typing(r, later, words);
      await flush();
      expect(askedFor(w.wire, "inbox.answer")).toEqual([]);
      expect(plain(r)).toContain("pause a moment");
      later(PAUSE_MS);
      await r.hasty(KEYS.enter);
      await until(() => askedFor(w.wire, "inbox.answer").length === 1);
    },
    120_000,
  );

  it("says so at the first letter", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "Run the script?", {
      choices: ["Allow", "Deny"],
    });
    const later = stoppedClock();
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Run the script?");
    later(PAUSE_MS);
    await typing(r, later, "w");
    expect(plain(r)).toContain("did not arrive");
  });
});

describe("esc right after a layer closed by itself", () => {
  it("does not stop the reply underneath", async () => {
    const w = await twoRooms();
    w.behaviours.set("Ada", () => HANG);
    await w.send(w.ada.group.id, "start");
    w.wire.holding.add("conversations.setSteward");
    const later = stoppedClock();
    const r = await w.showConversations([w.ada.group.id]);
    await screenShows(r, "steer");
    later(PAUSE_MS);
    await r.hasty(KEYS.paste("/steward"));
    later(LETTER_MS);
    await r.hasty(KEYS.enter);
    await screenShows(r, "Steward of Ada room");
    later(READING_MS);
    await r.hasty(KEYS.enter);
    await until(() => w.wire.held.length === 1);
    w.wire.held[0]!.release();
    await screenShows(r, "Write a message");
    later(50);
    await r.hasty(KEYS.escape);
    await flush();
    expect(askedFor(w.wire, "conversations.stop")).toEqual([]);
    expect(plain(r)).toContain("Press Esc again to stop the reply");
    later(READING_MS);
    await r.hasty(KEYS.escape);
    await until(() => askedFor(w.wire, "conversations.stop").length === 1);
  });
});
