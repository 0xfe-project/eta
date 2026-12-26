import { expect, it } from "vitest";
import { say } from "../../../eta/test/support/models";
import { pendingWorld, screenShows } from "../pending/world";
import { until } from "../support/temp";
import { testConfig } from "../ui-support/config";
import { flush } from "../ui-support/render";
import { bellsIn, FOCUS_OUT, noticesIn, titlesIn } from "./world";

it("tells of a question and of a finished reply, over a real host", async () => {
  const world = await pendingWorld();
  const ada = await world.room("Ada", "Ada room");
  const ben = await world.room("Ben", "Ben room");
  const r = await world.showConversations([ada.group.id], 0, {
    config: testConfig({ notify: "desktop" }),
  });
  await screenShows(r, "Ada room");
  r.terminal.input(FOCUS_OUT);
  const title = () => titlesIn(r.terminal.written).at(-1);
  const notices = () => noticesIn(r.terminal.written);
  const sees = (holds: () => boolean, what: string) =>
    until(
      async () => {
        await flush();
        return holds();
      },
      20_000,
      what,
    );
  await sees(() => title() === "eta · Ada room", "the title");
  expect(notices()).toEqual([]);

  await world.askIn("Ben", ben.group.id, "Which colour?", {
    choices: ["red"],
  });
  await sees(() => title() === "(1) eta · Ada room", "the count");
  await sees(() => notices().length === 1, "the question's notification");
  expect(notices()[0]).toContain("Which colour?");

  let finish: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  world.behaviours.set("Ada", () => held.then(() => say("Done.")));
  await world.send(ada.group.id, "do it");
  await sees(() => title() === "(1) ● eta · Ada room", "the running mark");
  finish();
  await sees(() => title() === "(1) eta · Ada room", "the mark gone");
  await sees(() => notices().length === 2, "the reply's notification");
  expect(notices()[1]).toBe("eta: reply finished in Ada room");
  expect(bellsIn(r.terminal.written)).toBe(0);
});
