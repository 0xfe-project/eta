/**
 * A reply's steps folded on a real host: the model calls two tools and then answers, and the
 * conversation shows one line for the calls while the reply works and after it ends, unfolding
 * and folding with the toggle key.
 */
import { describe, expect, it, vi } from "vitest";
import { call, gate, say } from "../../../eta/test/support/models";
import { KEYS, plain } from "../ui-support/render";
import { screenShows, withAda } from "./view-host-world";

vi.hoisted(() => {
  globalThis.process.env.FORCE_COLOR = "3";
});

describe("a reply that calls tools", () => {
  it("folds its calls into one line while it works and once it is done, and unfolds on the toggle key", async () => {
    const answer = gate();
    const world = await withAda(async (request) => {
      if (request.index === 0) return call("not_a_tool", { what: "first" });
      if (request.index === 1) return call("not_a_tool", { what: "second" });
      await answer.opened;
      return say("all done");
    });
    const r = await world.showConversation(world.group.id);
    await screenShows(r, "Write a message");
    await world.send(world.group.id, "go");

    await screenShows(r, "▸ Working (2 tools so far)");
    expect(plain(r)).not.toContain("not_a_tool");

    answer.open();
    await screenShows(r, "all done");
    await screenShows(r, "▸ Used 2 tools, 2 failed: unknown tool: not_a_tool");
    expect(plain(r)).not.toContain("not_a_tool first");

    await r.press(KEYS.alt("e"));
    await screenShows(r, "▾ Used 2 tools, 2 failed");
    await screenShows(r, "not_a_tool first");
    expect(plain(r)).toContain("not_a_tool second");
    expect(plain(r)).toContain("all done");

    await r.press(KEYS.alt("e"));
    await screenShows(r, "▸ Used 2 tools, 2 failed");
    expect(plain(r)).not.toContain("not_a_tool first");
  });

  it("asks in one place while it waits, and keeps the question and answer afterwards", async () => {
    // `ask_user` runs until the user answers, so the reply stays on it.
    const world = await withAda(async (request) => {
      if (request.index === 0) return call("not_a_tool", { what: "first" });
      if (request.index === 1)
        return call("ask_user", {
          question: "Which colour?",
          options: [{ title: "red" }, { title: "blue" }],
        });
      return say("painted");
    });
    const r = await world.showConversation(world.group.id);
    await screenShows(r, "Write a message");
    await world.send(world.group.id, "go");

    await screenShows(r, "Waiting for you (Ctrl+R answer)");
    expect(plain(r).split("Which colour?")).toHaveLength(2);
    expect(plain(r)).not.toContain("ask_user");
    expect(plain(r)).toContain("▸ Used 1 tool");
    expect(plain(r)).toContain("waits for your answer");

    await r.press("\u0012");
    await screenShows(r, "❯ red");
    // Review mode does not take an Enter typed as it opens.
    await new Promise((done) => setTimeout(done, 1_500));
    await r.press(KEYS.enter);
    await screenShows(r, "painted");
    await screenShows(r, "You answered: red");
    expect(plain(r)).toContain("· Which colour?");
    expect(plain(r)).not.toContain("Waiting for you");

    await r.press(KEYS.alt("e"));
    await r.press(KEYS.alt("e"));
    await screenShows(r, "You answered: red");
  });
});
