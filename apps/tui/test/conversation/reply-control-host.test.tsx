/** Recall, `/retry`, `/compact`, `/clear` and `/jobs` typed into the interface on a real host. */
import type { ConversationWatchView } from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import { call, HANG, say } from "../../../eta/test/support/models";
import { until } from "../support/temp";
import { KEYS, plain, realDelay } from "../ui-support/render";
import { askedFor, screenShows, withAda } from "./view-host-world";

const READ_MS = 1_100;

type Screen = Parameters<typeof screenShows>[0];
type World = Awaited<ReturnType<typeof withAda>>;

async function enter(r: Screen, line: string) {
  await r.type(line);
  await r.press(KEYS.enter);
}

const replies = async (world: World) =>
  (await world.rows(world.group.id)).filter((row) => row.author === "agent");

const sessionOfAda = (world: World) =>
  world.listed(world.group.id)?.participants[0]?.sessionId;

async function hostIs(found: () => boolean | Promise<boolean>, what: string) {
  await until(async () => found(), 20_000, what);
}

describe("on a real host", () => {
  it("↑ takes the queued message out of the host's queue", async () => {
    const world = await withAda(() => HANG);
    await world.send(world.group.id, "start working");
    const r = await world.showConversation(world.group.id);
    await screenShows(r, "Ada is replying");
    await enter(r, "@Ada then this");
    await screenShows(r, "↑ take back");

    await r.press(KEYS.up);
    await screenShows(r, (screen) => !screen.includes("⧗"));
    expect(plain(r)).toContain("@Ada then this");
    expect(askedFor(world.wire, "conversations.recall")).toHaveLength(1);
    expect(
      (await world.rows(world.group.id)).map((row) => row.text),
    ).not.toContain("@Ada then this");

    await realDelay(READ_MS);
    await r.press(KEYS.enter);
    await screenShows(r, "⧗ @Ada then this");
  });

  it("/retry asks again for a failed reply", async () => {
    let broken = true;
    const world = await withAda(() => {
      if (broken) throw new Error("the model is down");
      return say("here you are");
    });
    await world.send(world.group.id, "do the thing");
    await hostIs(
      async () => (await replies(world))[0]?.status === "failed",
      "the failure",
    );
    const r = await world.showConversation(world.group.id);
    await screenShows(r, "/retry to try again");

    broken = false;
    await enter(r, "/retry");
    await hostIs(
      async () => (await replies(world)).at(-1)?.status === "done",
      "the retried reply",
    );
    expect(
      (await world.rows(world.group.id))
        .filter((row) => row.author === "user")
        .map((row) => row.text),
    ).toEqual(["do the thing", "do the thing"]);
  });

  it("/clear gives the member a fresh context and keeps the messages", async () => {
    const world = await withAda(() => say("noted"));
    await world.send(world.group.id, "remember this");
    await hostIs(
      async () => (await replies(world))[0]?.status === "done",
      "the reply",
    );
    await hostIs(() => sessionOfAda(world) != null, "the session");
    const r = await world.showConversation(world.group.id);
    await screenShows(r, "noted");

    await enter(r, "/clear");
    await screenShows(r, "messages stay");
    await r.press(KEYS.down);
    await realDelay(READ_MS);
    await r.press(KEYS.enter);
    await screenShows(r, "Context cleared");
    await hostIs(() => sessionOfAda(world) === null, "the session let go");
    expect(await world.rows(world.group.id)).toHaveLength(2);
  });

  it("/compact folds the member's context at the host", async () => {
    const world = await withAda((request) =>
      say(request.agent === undefined ? "a summary" : "noted ".repeat(4000)),
    );
    for (const text of ["first ".repeat(6000), "second ".repeat(6000)]) {
      const sent = await world.send(world.group.id, text);
      await hostIs(
        async () =>
          (await replies(world)).find((row) => row.id === sent.replies[0]!.id)
            ?.status === "done",
        "the reply",
      );
    }
    const r = await world.showConversation(world.group.id);
    await screenShows(r, "noted");

    await enter(r, "/compact");
    await screenShows(r, (screen) =>
      /Compacted Ada|was not compacted/.test(screen),
    );
    expect(askedFor(world.wire, "sessions.compact")).toEqual([
      { session: sessionOfAda(world) },
    ]);
    expect(plain(r)).toContain("Compacted Ada");
  });

  it("/jobs stops a running reply", async () => {
    const world = await withAda(() => HANG);
    const sent = await world.send(world.group.id, "start working");
    const r = await world.showConversation(world.group.id);
    await screenShows(r, "Ada is replying");
    await enter(r, "/jobs");
    await screenShows(r, "Running now");
    await realDelay(READ_MS);
    await r.press(KEYS.enter);
    await screenShows(r, "x stop this reply");
    await realDelay(READ_MS);
    await r.type("x");
    await hostIs(
      async () =>
        (await replies(world)).find((row) => row.id === sent.replies[0]!.id)
          ?.status === "stopped",
      "the stop",
    );
    await screenShows(r, "Nothing is running");
  });

  it("shows an external wait and /jobs cancels it", async () => {
    const world = await withAda((request) =>
      request.lastRole === "toolResult"
        ? say("I will wait.")
        : call("wait_external", {
            summary: "the nightly build",
            dedupeKey: "build",
            watch: { mode: "timer", delaySeconds: 600, handoff: "Check it." },
          }),
    );
    await world.send(world.group.id, "wait for the build");
    const r = await world.showConversation(world.group.id);
    await screenShows(r, "Ada waits for the nightly build");
    await screenShows(r, (s) => !s.includes("is replying"));
    const watches = () =>
      world.raw.store.getState().targets[`conversations.${world.group.id}`]
        ?.sections.watches as ConversationWatchView[] | undefined;
    expect(watches()).toHaveLength(1);

    await enter(r, "/jobs");
    await screenShows(r, "waits for the nightly build");
    await realDelay(READ_MS);
    await r.press(KEYS.enter);
    await screenShows(r, "x cancel this wait");
    await realDelay(READ_MS);
    await r.type("x");
    await hostIs(() => watches()?.length === 0, "the wait cancelled");
  });
});
