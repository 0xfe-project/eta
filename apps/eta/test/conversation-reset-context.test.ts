/**
 * A member's context can be started over by hand: its session is let go and the next wake makes a
 * new one. The old journal stays; a reply still running refuses it.
 */
import { describe, expect, it } from "vitest";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { gate, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const options = { captain: true, tasks: { runs: false } } as const;

describe("conversations.resetContext", () => {
  it("keeps Captain history across restart but leaves it out of the next session", async () => {
    const dataDir = await tempDir();
    const { models, requests } = scriptedModels(() => say("Hello."));
    const start = () => world({ ...options, models, dataDir });
    const w = await start();
    const { conversationId } = await w.host.product.captain.direct();
    await w.watch(conversationId);
    const sessionOf = (instance: typeof w) =>
      instance.host.db
        .query<{ id: string | null }, [string]>(
          "SELECT session_id AS id FROM participant WHERE conversation_id = ?",
        )
        .get(conversationId)!.id;
    const sent = await w.send(conversationId, "before-reset-marker");
    await w.settled(conversationId, sent.replies[0]!.id);
    const before = sessionOf(w);
    expect(before).not.toBeNull();
    expect(
      await w.client.call("conversations", "resetContext", { conversationId }),
    ).toEqual({ cleared: 1 });
    expect(sessionOf(w)).toBeNull();
    await w.host.close();

    const restarted = await start();
    await restarted.watch(conversationId);
    expect(restarted.row(conversationId, sent.message.id)?.text).toBe(
      "before-reset-marker",
    );
    expect(sessionOf(restarted)).toBeNull();
    const again = await restarted.send(conversationId, "after-reset-marker");
    await restarted.settled(conversationId, again.replies[0]!.id);
    expect(sessionOf(restarted)).not.toBeNull();
    expect(sessionOf(restarted)).not.toBe(before);
    const request = requests.find((r) => r.last.includes("after-reset-marker"));
    expect(request?.transcript.join(" ")).toContain("after-reset-marker");
    expect(request?.transcript.join(" ")).not.toContain("before-reset-marker");
  });

  it("refuses a reset while Captain is replying", async () => {
    const hold = gate();
    const { models, requests } = scriptedModels(async () => {
      await hold.opened;
      return say("Done");
    });
    const w = await world({ ...options, models });
    const { conversationId } = await w.host.product.captain.direct();
    await w.watch(conversationId);
    const sent = await w.send(conversationId, "Hold");
    try {
      await until(() => requests.length > 0);
      await expect(
        w.client.call("conversations", "resetContext", { conversationId }),
      ).rejects.toThrow(/still running/);
    } finally {
      hold.open();
    }
    await w.settled(conversationId, sent.replies[0]!.id, ["done"]);
  });

  it("refuses a conversation that does not exist", async () => {
    const w = await world(options);
    await expect(
      w.client.call("conversations", "resetContext", {
        conversationId: "nope",
      }),
    ).rejects.toThrow(/no such conversation: nope/);
  });
});
