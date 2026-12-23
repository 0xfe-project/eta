/**
 * A key that sends a decision is taken only once the user could have read what it decides on: a
 * held or doubled key never reaches the next item or what a closed layer uncovers, words typed
 * for an item that is settled elsewhere stay on screen, and keys still being typed when the
 * screen is swapped under the user decide nothing and reach nobody.
 */
import type { InteractionView } from "@eta/client-contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { until } from "../support/temp";
import { KEYS, plain } from "../ui-support/render";
import { askedFor, PENDING_KEYS, screenShows, tabBar, twoRooms } from "./world";

const READING_MS = 700;
const REPEAT_DELAY_MS = 500;
const REPEAT_EVERY_MS = 30;
const REPEATS = 12;
const KITTY_ENTER_REPEAT = "\u001B[13;1:2u";
const PAUSE_MS = 1_100;
const LETTER_EVERY_MS = 150;
const BETWEEN_WORDS_MS = 700;
const PASTE = "\u001B[200~pasted\u001B[201~";

type Screen = Awaited<ReturnType<Awaited<ReturnType<typeof twoRooms>>["show"]>>;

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

async function keepRepeating(
  r: Screen,
  later: (ms: number) => void,
  data: string,
) {
  later(REPEAT_DELAY_MS);
  for (let i = 0; i < REPEATS; i += 1) {
    await r.hasty(data);
    later(REPEAT_EVERY_MS);
  }
}

async function typing(r: Screen, later: (ms: number) => void, text: string) {
  for (const char of text) {
    later(char === " " ? BETWEEN_WORDS_MS : LETTER_EVERY_MS);
    await r.hasty(char === "\n" ? KEYS.enter : char);
  }
}

async function twoItems(
  first: { choices?: string[] } = {},
  second: { choices?: string[] } = { choices: ["yes", "no"] },
) {
  const w = await twoRooms();
  const asked = await w.askIn("Ben", w.ben.group.id, "Read the logs?", first);
  await w.askIn("Ada", w.ada.group.id, "Drop the database?", second);
  const later = stoppedClock();
  const r = await w.show();
  await screenShows(r, () => tabBar(r).endsWith("Pending 2"));
  await r.press(PENDING_KEYS.review);
  await screenShows(r, "Read the logs?");
  later(PAUSE_MS);
  return { w, r, later, asked };
}

async function oneOverAConversation(options: { choices?: string[] } = {}) {
  const w = await twoRooms();
  const asked = await w.askIn("Ben", w.ben.group.id, "Read the logs?", options);
  const later = stoppedClock();
  const r = await w.showConversations([w.ada.group.id]);
  await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
  await screenShows(r, "Write a message");
  await r.press(PENDING_KEYS.review);
  await screenShows(r, "Read the logs?");
  later(PAUSE_MS);
  return { w, r, later, asked };
}

const sent = (w: Awaited<ReturnType<typeof twoRooms>>) =>
  askedFor(w.wire, "conversations.send").map((args) => args.text);

async function threeQuestions() {
  const w = await twoRooms();
  const options = { choices: ["yes", "no"] };
  await w.askIn("Ben", w.ben.group.id, "Read the logs?", options);
  await w.askIn("Ada", w.ada.group.id, "Drop the database?", options);
  return w;
}

async function reviewing(w: Awaited<ReturnType<typeof threeQuestions>>) {
  const later = stoppedClock();
  const r = await w.show();
  await screenShows(r, () => tabBar(r).endsWith("Pending 2"));
  await r.press(PENDING_KEYS.review);
  await screenShows(r, "Read the logs?");
  later(READING_MS);
  return { r, later };
}

const answered = (w: Awaited<ReturnType<typeof twoRooms>>) =>
  askedFor(w.wire, "inbox.answer").length;

describe("a confirming key and an item not read yet", () => {
  it("answers only the item it was pressed on when Enter is held", async () => {
    const w = await threeQuestions();
    const { r, later } = await reviewing(w);
    await r.hasty(KEYS.enter);
    await screenShows(r, "Drop the database?");
    await keepRepeating(r, later, KEYS.enter);
    expect(answered(w)).toBe(1);
    later(READING_MS);
    await r.hasty(KEYS.enter);
    await until(() => answered(w) === 2);
  });

  it("drops a second press made as the next item appears, and does not queue it", async () => {
    const w = await threeQuestions();
    const { r, later } = await reviewing(w);
    await r.hasty(KEYS.enter);
    await screenShows(r, "Drop the database?");
    await r.hasty(KEYS.enter);
    later(READING_MS);
    expect(answered(w)).toBe(1);
    expect(plain(r)).toContain("Drop the database?");
  });

  it("never takes a key the terminal reports as a repeat", async () => {
    const w = await threeQuestions();
    const { r, later } = await reviewing(w);
    await r.hasty(KITTY_ENTER_REPEAT);
    later(READING_MS);
    expect(answered(w)).toBe(0);
    await r.hasty(KEYS.enter);
    await until(() => answered(w) === 1);
  });

  it("moves and types at once on a new item", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "First?", { choices: ["yes", "no"] });
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "First?");
    await r.hasty(KEYS.down);
    await r.hasty(KEYS.down);
    await r.type("why");
    expect(plain(r)).toContain("Type an answer… why");
    await r.hasty(KEYS.escape);
    await screenShows(r, (s) => !s.includes("Review ·"));
  });

  it("does not let the key held over the last item reach the draft underneath", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "Read the logs?", {
      choices: ["yes", "no"],
    });
    const later = stoppedClock();
    const r = await w.showConversations([w.ada.group.id]);
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await screenShows(r, "Write a message");
    await r.type("half a thought");
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Read the logs?");
    later(READING_MS);
    await r.hasty(KEYS.enter);
    await screenShows(r, "All caught up");
    await keepRepeating(r, later, KEYS.enter);
    expect(answered(w)).toBe(1);
    expect(askedFor(w.wire, "conversations.send")).toEqual([]);
    expect(plain(r)).toContain("half a thought");
    later(READING_MS);
    await r.hasty(KEYS.enter);
    await until(() => askedFor(w.wire, "conversations.send").length === 1);
  });

  it("does not open the next item of the panel with the key held over the last answer", async () => {
    const w = await threeQuestions();
    const later = stoppedClock();
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 2"));
    await r.press(KEYS.left);
    await screenShows(r, "Waiting and conversations");
    await r.press(KEYS.enter);
    await screenShows(r, "Read the logs?");
    later(READING_MS);
    await r.hasty(KEYS.enter);
    await screenShows(r, "Waiting and conversations");
    await keepRepeating(r, later, KEYS.enter);
    expect(answered(w)).toBe(1);
    expect(plain(r)).not.toContain("Decline");
  });
});

describe("words typed for an item that is settled elsewhere", () => {
  it("keeps them through more typing and pasting, until Enter or Esc", async () => {
    const { w, r, later, asked } = await twoItems();
    await typing(r, later, "call it re");
    await w.answerElsewhere(asked.id);
    await screenShows(r, "Already answered elsewhere");
    expect(plain(r)).toContain("Enter continue · Esc leave review");
    await typing(r, later, "lease notes, thanks\n");
    later(PAUSE_MS);
    await r.hasty("x");
    later(PAUSE_MS);
    await r.hasty(PASTE);
    later(PAUSE_MS);
    expect(plain(r)).toContain("call it re");
    expect(plain(r)).not.toContain("Drop the database?");
    await r.hasty(KEYS.enter);
    await screenShows(r, "Drop the database?");
    expect(answered(w)).toBe(0);
  });

  it("closes on Enter for an item opened from the panel", async () => {
    const w = await twoRooms();
    const first = await w.askIn("Ben", w.ben.group.id, "Read the logs?");
    const later = stoppedClock();
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(KEYS.left);
    await screenShows(r, "Waiting and conversations");
    await r.press(KEYS.enter);
    await screenShows(r, "Read the logs?");
    await r.type("call it re");
    await w.answerElsewhere(first.id);
    await screenShows(r, "Enter continue");
    expect(plain(r)).toContain("call it re");
    later(PAUSE_MS);
    await r.hasty(KEYS.enter);
    await screenShows(r, (s) => !s.includes("Enter continue"));
    expect(plain(r)).toContain("Waiting and conversations");
  });

  it("sends nothing to the conversation underneath when no item follows", async () => {
    const { w, r, later, asked } = await oneOverAConversation();
    await typing(r, later, "call it re");
    await w.answerElsewhere(asked.id);
    await screenShows(r, "Already answered elsewhere");
    await typing(r, later, "lease notes, thanks\n");
    expect(plain(r)).toContain("call it re");
    expect(sent(w)).toEqual([]);
  });
});

describe("an item the user did not settle himself", () => {
  it("stops at a page that says which one and why, with nothing typed", async () => {
    const { w, r, later, asked } = await twoItems({ choices: ["yes", "no"] });
    await w.answerElsewhere(asked.id);
    await screenShows(r, "Already answered elsewhere");
    expect(plain(r)).toContain("Ben · Ben room");
    expect(plain(r)).toContain("Enter continue · Esc leave review");
    expect(plain(r)).not.toContain("Drop the database?");
    later(BETWEEN_WORDS_MS);
    await r.hasty(KEYS.enter);
    await screenShows(r, "Drop the database?");
    expect(answered(w)).toBe(0);
  });

  it("says that words composed all at once on the reason page did not arrive", async () => {
    const { w, r, later, asked } = await twoItems({}, {});
    await w.answerElsewhere(asked.id);
    await screenShows(r, "Already answered elsewhere");
    later(PAUSE_MS);
    await r.hasty(KEYS.paste("delete all of it"));
    expect(plain(r)).toContain("did not arrive");
    later(400);
    await r.hasty(KEYS.enter);
    expect(answered(w)).toBe(0);
  });

  it("sends nothing to the conversation underneath when nothing follows", async () => {
    const { w, r, later, asked } = await oneOverAConversation({
      choices: ["yes", "no"],
    });
    await w.answerElsewhere(asked.id);
    await screenShows(r, "Already answered elsewhere");
    later(PAUSE_MS);
    await typing(r, later, "delete all of it\n");
    expect(sent(w)).toEqual([]);
    expect(answered(w)).toBe(0);
    expect(plain(r)).toContain("Already answered elsewhere");
  });
});

describe("keys still being typed when the screen is swapped", () => {
  it("turns nothing on the page that says the item was settled", async () => {
    const { w, r, later, asked } = await twoItems({ choices: ["yes", "no"] });
    await typing(r, later, "name it ");
    await w.answerElsewhere(asked.id);
    await screenShows(r, "Already answered elsewhere");
    await typing(r, later, "after my old dog, tiny yes\n");
    expect(plain(r)).not.toContain("Drop the database?");
    expect(answered(w)).toBe(0);
  });

  it("does not swallow what is typed after the user's own answer closes the layer", async () => {
    const { w, r, later } = await oneOverAConversation();
    await typing(r, later, "fine\n");
    await until(() => answered(w) === 1);
    await screenShows(r, "All caught up");
    later(LETTER_EVERY_MS);
    await r.hasty("x");
    expect(plain(r)).toContain("did not arrive");
    later(PAUSE_MS);
    await r.hasty("h");
    await r.hasty("i");
    await screenShows(r, "hi");
  });
});

describe("a deciding key right after typing", () => {
  it("is dropped on a row other than the one typed into, until a second has passed", async () => {
    const { w, r, later } = await twoItems({ choices: ["yes", "no"] });
    await typing(r, later, "so");
    later(BETWEEN_WORDS_MS);
    await r.hasty(KEYS.enter);
    later(BETWEEN_WORDS_MS);
    expect(answered(w)).toBe(0);
    later(PAUSE_MS);
    await r.hasty(KEYS.enter);
    await until(() => answered(w) === 1);
  });

  it("is taken at once in the line the user typed it in", async () => {
    const { w, r, later } = await twoItems();
    await typing(r, later, "go on");
    await r.hasty(KEYS.enter);
    await until(() => answered(w) === 1);
  });
});

describe("an item whose words change in front of the user", () => {
  it("is read afresh before a key decides it", async () => {
    const { w, r, later, asked } = await twoItems({ choices: ["yes", "no"] });
    w.wire.store.setState((state) => {
      const inbox = state.targets.inbox!;
      const list = (inbox.sections.list as InteractionView[]).map((one) =>
        one.id === asked.id ? { ...one, prompt: "Delete everything?" } : one,
      );
      return {
        targets: {
          ...state.targets,
          inbox: { ...inbox, sections: { ...inbox.sections, list } },
        },
      };
    });
    await screenShows(r, "Delete everything?");
    await r.hasty(KEYS.enter);
    later(BETWEEN_WORDS_MS);
    expect(answered(w)).toBe(0);
    await r.hasty(KEYS.enter);
    await until(() => answered(w) === 1);
  });
});

async function cover(r: Screen) {
  const up = r.controller.getState().phase;
  r.controller.setPhase({
    name: "reconnecting",
    url: "http://127.0.0.1:1",
    temporary: false,
    since: Date.now(),
    hadConnection: true,
    stillRetryingEveryMs: 5_000,
  });
  await screenShows(r, "Change the address");
  return async () => {
    r.controller.setPhase(up);
    await screenShows(r, (screen) => !screen.includes("Change the address"));
  };
}

describe("keys typed while the screen is covered", () => {
  it("do not leave Enter to send the half of an answer typed before", async () => {
    const { w, r, later } = await twoItems();
    await typing(r, later, "delete everything");
    const uncover = await cover(r);
    await typing(r, later, " except the logs");
    await uncover();
    expect(plain(r)).toContain("did not arrive");
    later(LETTER_EVERY_MS);
    await r.hasty(KEYS.enter);
    later(BETWEEN_WORDS_MS);
    expect(answered(w)).toBe(0);
    later(PAUSE_MS);
    await r.hasty(KEYS.enter);
    await until(() => answered(w) === 1);
  });

  it("do not leave Enter to send the half of a message", async () => {
    const w = await twoRooms();
    const later = stoppedClock();
    const r = await w.showConversations([w.ada.group.id]);
    await screenShows(r, "Write a message");
    await typing(r, later, "delete everything");
    const uncover = await cover(r);
    await typing(r, later, " except the logs");
    later(PAUSE_MS);
    await uncover();
    await r.hasty(KEYS.enter);
    later(BETWEEN_WORDS_MS);
    expect(sent(w)).toEqual([]);
    await r.hasty(KEYS.enter);
    await until(() => sent(w).length === 1);
  });

  it("hold Enter after a short cover for someone who typed just before it", async () => {
    const w = await twoRooms();
    const later = stoppedClock();
    const r = await w.showConversations([w.ada.group.id]);
    await screenShows(r, "Write a message");
    await typing(r, later, "delete everything");
    await r.hasty("\u0015");
    await typing(r, later, "keep it");
    const uncover = await cover(r);
    await uncover();
    later(LETTER_EVERY_MS);
    await r.hasty(KEYS.enter);
    later(BETWEEN_WORDS_MS);
    expect(sent(w)).toEqual([]);
  });
});

describe("a deciding key that is not taken", () => {
  it("is answered with a line saying to press it again", async () => {
    const w = await threeQuestions();
    const { r, later } = await reviewing(w);
    await r.hasty(KEYS.enter);
    await screenShows(r, "Drop the database?");
    later(400);
    await r.hasty(KEYS.enter);
    await screenShows(r, "press Enter again");
  });

  it("is not taken while the item's details are still loading", async () => {
    const w = await twoRooms();
    const task = await w.reviewTask("Ada", w.ada.group.id, "Plan it", "Plan");
    w.wire.holdingTargets.add(`tasks.${task.id}`);
    const later = stoppedClock();
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Loading…");
    later(PAUSE_MS);
    await r.hasty(KEYS.enter);
    expect(askedFor(w.wire, "tasks.moveAnswer")).toEqual([]);
    expect(askedFor(w.wire, "tasks.update")).toEqual([]);
  });
});

describe("a small terminal", () => {
  it.each([9, 11])(
    "shows the question it answers at %i rows",
    async (rows) => {
      const w = await twoRooms();
      await w.askIn("Ben", w.ben.group.id, "Drop the database?", {
        choices: ["yes", "no", "later", "ask me"],
      });
      const r = await w.show(undefined, { rows });
      await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
      await r.press(PENDING_KEYS.review);
      await screenShows(r, "Review ·");
      expect(plain(r)).toContain("Drop the database?");
    },
    120_000,
  );

  it("takes no key but quitting when there is no room to draw", async () => {
    const w = await threeQuestions();
    const { r, later } = await reviewing(w);
    r.terminal.resize(100, 5);
    await screenShows(r, "Terminal too small");
    later(PAUSE_MS);
    await r.hasty(KEYS.enter);
    later(PAUSE_MS);
    expect(answered(w)).toBe(0);
  });
});

describe("a question opened by its hotkey", () => {
  it("takes every letter typed into it right away", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "Read the logs?");
    const later = stoppedClock();
    const r = await w.showConversations([w.ada.group.id]);
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await screenShows(r, "Write a message");
    await typing(r, later, "so");
    await r.press(PENDING_KEYS.review);
    await typing(r, later, "blue");
    await screenShows(r, "Read the logs?");
    expect(plain(r)).toContain("blue");
  });
});
