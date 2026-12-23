import { describe, expect, it } from "vitest";
import { call, say } from "../../../eta/test/support/models";
import { createStyles } from "../../src/ui/styles";
import { until } from "../support/temp";
import { testConfig } from "../ui-support/config";
import { KEYS, plain, realDelay } from "../ui-support/render";
import { PENDING_KEYS, screenShows, tabBar, twoRooms } from "./world";

const styles = createStyles(() => testConfig().theme, {});

type World = Awaited<ReturnType<typeof twoRooms>>;
type Screen = Awaited<ReturnType<World["show"]>>;

const rawLine = (r: Screen, text: string) =>
  r.screen.getScreenLines().find((line) => line.includes(text)) ?? "";

const firstFrameWith = (r: Screen, ...texts: string[]) =>
  r.stdout.frames.find((frame) =>
    texts.every((text) => frame.includes(text)),
  ) ?? "";

const rowsOf = (r: Screen, text: string) =>
  plain(r)
    .split("\n")
    .findIndex((line) => line.includes(text));

describe("whether a choice can be pressed shows", () => {
  it("draws the choices dim until a decision would be taken, without moving them", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "Which colour?", {
      choices: ["red", "blue"],
    });
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "❯ red");
    const opened = firstFrameWith(r, "Which colour?", "❯ red");
    expect(opened).toContain(styles.muted("❯ red"));
    expect(opened).not.toContain(styles.accent("❯ red"));
    const at = rowsOf(r, "❯ red");
    await screenShows(
      r,
      () => rawLine(r, "❯ red").includes(styles.accent("❯ red")),
      5_000,
    );
    expect(rowsOf(r, "❯ red")).toBe(at);
  });

  it("dims them again for the next item", async () => {
    const w = await twoRooms();
    const options = { choices: ["red", "blue"] };
    await w.askIn("Ben", w.ben.group.id, "First?", options);
    await w.askIn("Ada", w.ada.group.id, "Second?", options);
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 2"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "First?");
    await r.press(KEYS.enter);
    await screenShows(r, "Second?");
    expect(firstFrameWith(r, "Second?", "❯ red")).toContain(
      styles.muted("❯ red"),
    );
    await screenShows(
      r,
      () => rawLine(r, "❯ red").includes(styles.accent("❯ red")),
      5_000,
    );
  });
});

describe("the hint left by one item", () => {
  it("goes as soon as the next item shows", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "First?");
    await w.askIn("Ada", w.ada.group.id, "Second?");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 2"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "First?");
    await r.hasty(KEYS.enter);
    await screenShows(r, () => tabBar(r).includes("press Enter again"), 5_000);
    await r.hasty(KEYS.tab);
    await screenShows(r, "Second?");
    expect(tabBar(r)).not.toContain("press Enter again");
  });
});

describe("a receipt for what was done", () => {
  it("says what was chosen while the next item is on screen", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "First?", {
      choices: ["30 days", "7 days"],
    });
    await w.askIn("Ada", w.ada.group.id, "Second?");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 2"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "First?");
    await r.press(KEYS.enter);
    await screenShows(r, "Second?");
    await screenShows(r, () => tabBar(r).includes("Chose: 30 days"), 5_000);
    await realDelay(900);
    await r.type("keep it");
    await r.press(KEYS.enter);
    await screenShows(
      r,
      () => tabBar(r).includes("Answered: keep it · All caught up"),
      10_000,
    );
  });

  it("says which choice was taken for a question", async () => {
    const w = await twoRooms();
    w.behaviours.set("Ben", (request) =>
      request.lastRole === "toolResult"
        ? say("done")
        : call("ask_user", {
            question: "Approve running edit?",
            options: [{ title: "allow" }, { title: "deny" }],
          }),
    );
    await w.send(w.ben.group.id, "go");
    await until(() => w.interactions().some((one) => one.status === "pending"));
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "❯ allow");
    await r.press(KEYS.enter);
    await screenShows(r, () => tabBar(r).includes("Chose: allow"), 5_000);
  });

  it("says which task was accepted", async () => {
    const w = await twoRooms();
    await w.reviewTask("Ada", w.ada.group.id, "Ship it", "Make the release");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "#1 Ship it · in review");
    await screenShows(r, "❯ Accept");
    await r.press(KEYS.enter);
    await screenShows(
      r,
      () => tabBar(r).includes("Accepted: #1 Ship it"),
      10_000,
    );
  }, 120_000);

  it("is given when the answer lands after the layer was left", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "First?", { choices: ["yes", "no"] });
    w.wire.holding.add("inbox.answer");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "First?");
    await r.press(KEYS.enter);
    await until(() => w.wire.held.length === 1);
    await r.press(KEYS.escape);
    w.wire.held[0]!.release();
    await screenShows(r, () => tabBar(r).includes("Chose: yes"), 10_000);
  });
});
