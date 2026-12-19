/**
 * `@Captain` in every group conversation: explicit mentions lazily add Captain to the group and
 * wake Captain without altering `stewardId` or affecting plain messages, single-member default
 * routing, or non-group conversations.
 */
import type { AgentView } from "@eta/client-contracts";
import type { Database } from "bun:sqlite";
import type { Request } from "./support/models";
import { describe, expect, it } from "vitest";
import { until } from "./support/client";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const participantIds = (db: Database, conversationId: string) =>
  db
    .query<{ agent_id: string }, [string]>(
      "SELECT agent_id FROM participant WHERE conversation_id = ? ORDER BY rowid",
    )
    .all(conversationId)
    .map((row) => row.agent_id);

const stewardIdOf = (db: Database, conversationId: string) =>
  db
    .query<{ steward_id: string | null }, [string]>(
      "SELECT steward_id FROM conversation WHERE id = ?",
    )
    .get(conversationId)?.steward_id ?? null;

describe("@Captain in every group conversation", () => {
  it("lazily adds and wakes Captain on explicit @Captain mention without changing stewardId", async () => {
    const { models, requests } = scriptedModels((request: Request) =>
      say(`${request.agent} here`),
    );
    const w = await world({ captain: true, tasks: { runs: false }, models });
    const captainId = w.host.product.captain.identity()!.agentId;
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id, bob.id], "Team", ada.id);
    await w.watch(group.id);

    expect(participantIds(w.host.db, group.id)).toEqual([ada.id, bob.id]);
    expect(stewardIdOf(w.host.db, group.id)).toBe(ada.id);

    // 1. Mentioning only Captain lazily joins Captain and wakes only Captain.
    const sent = await w.send(group.id, "@Captain please check", {
      mentions: [captainId],
    });
    expect(sent.nobody).toBe(false);
    expect(sent.message.mentions).toEqual([captainId]);
    expect(sent.replies.map((reply) => reply.agentId)).toEqual([captainId]);
    const captainReply = await w.settled(group.id, sent.replies[0]!.id);
    expect(captainReply.text).toBe("Captain here");

    expect(participantIds(w.host.db, group.id)).toEqual([
      ada.id,
      bob.id,
      captainId,
    ]);
    expect(stewardIdOf(w.host.db, group.id)).toBe(ada.id);
    await until(() =>
      (
        w.client.section<{ agentId: string }[]>(
          `conversations.${group.id}`,
          "members",
        ) ?? []
      ).some((member) => member.agentId === captainId),
    );
    expect(requests.map((request) => request.agent)).toEqual(["Captain"]);

    // 2. Mentioning a member plus Captain wakes both without waking steward Ada.
    requests.length = 0;
    const both = await w.send(group.id, "@Bob @Captain review together", {
      mentions: [bob.id, captainId],
    });
    expect(both.replies.map((reply) => reply.agentId)).toEqual([
      bob.id,
      captainId,
    ]);
    for (const reply of both.replies) await w.settled(group.id, reply.id);
    expect(requests.map((request) => request.agent).sort()).toEqual([
      "Bob",
      "Captain",
    ]);
    expect(stewardIdOf(w.host.db, group.id)).toBe(ada.id);

    // 3. Name-based "@Captain" in mentions also resolves and joins on a fresh group.
    requests.length = 0;
    const fresh = await w.group(project.id, [ada.id, bob.id], "Fresh", ada.id);
    await w.watch(fresh.id);
    const byName = await w.send(fresh.id, "@Captain hello", {
      mentions: ["@Captain"],
    });
    expect(byName.message.mentions).toEqual([captainId]);
    expect(byName.replies.map((reply) => reply.agentId)).toEqual([captainId]);
    await w.settled(fresh.id, byName.replies[0]!.id);
    expect(participantIds(w.host.db, fresh.id)).toEqual([
      ada.id,
      bob.id,
      captainId,
    ]);
    expect(stewardIdOf(w.host.db, fresh.id)).toBe(ada.id);
  });

  it("does not add or wake Captain on plain messages without @Captain", async () => {
    const { models, requests } = scriptedModels((request: Request) =>
      say(`${request.agent} here`),
    );
    const w = await world({ captain: true, tasks: { runs: false }, models });
    const captainId = w.host.product.captain.identity()!.agentId;
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const project = await w.project();

    // Multi-member group with steward Ada.
    const team = await w.group(project.id, [ada.id, bob.id], "Team", ada.id);
    await w.watch(team.id);
    const teamSent = await w.send(team.id, "hello team");
    expect(teamSent.replies.map((reply) => reply.agentId)).toEqual([ada.id]);
    await w.settled(team.id, teamSent.replies[0]!.id);
    expect(participantIds(w.host.db, team.id)).toEqual([ada.id, bob.id]);
    expect(participantIds(w.host.db, team.id)).not.toContain(captainId);

    // Single-member group with no steward keeps default routing to its only member.
    requests.length = 0;
    const solo = await w.group(project.id, [ada.id], "Solo", null);
    await w.watch(solo.id);
    const soloSent = await w.send(solo.id, "anyone home?");
    expect(soloSent.replies.map((reply) => reply.agentId)).toEqual([ada.id]);
    await w.settled(solo.id, soloSent.replies[0]!.id);
    expect(participantIds(w.host.db, solo.id)).toEqual([ada.id]);
    expect(requests.map((request) => request.agent)).toEqual(["Ada"]);
  });

  it("resolves and lazily adds Captain when an agent calls mention in a fresh group", async () => {
    let called = false;
    const { models } = scriptedModels((request: Request) => {
      if (request.agent === "Ada" && !called) {
        called = true;
        return call("mention", {
          agents: ["Captain", "captain"],
          message: "Can you take a look at this plan?",
        });
      }
      if (request.agent === "Ada" && request.lastRole === "toolResult") {
        expect(request.last).toContain("Woke Captain");
        return say("Asked Captain.");
      }
      if (request.agent === "Captain") {
        return say("Captain joined and reviewed.");
      }
      return say("ok");
    });
    const w = await world({ captain: true, tasks: { runs: false }, models });
    const captainId = w.host.product.captain.identity()!.agentId;
    const [ada, bob] = [await w.agent("Ada"), await w.agent("Bob")] as [
      AgentView,
      AgentView,
    ];
    const project = await w.project();
    const group = await w.group(project.id, [ada.id, bob.id], "Team", ada.id);
    await w.watch(group.id);

    expect(participantIds(w.host.db, group.id)).toEqual([ada.id, bob.id]);
    const sent = await w.send(group.id, "please ask captain");
    await w.settled(group.id, sent.replies[0]!.id);

    await until(() =>
      w
        .rows(group.id)
        .some(
          (row) =>
            row.author === "agent" &&
            row.agentId === captainId &&
            row.status === "done" &&
            row.text === "Captain joined and reviewed.",
        ),
    );
    expect(participantIds(w.host.db, group.id)).toEqual([
      ada.id,
      bob.id,
      captainId,
    ]);
    expect(stewardIdOf(w.host.db, group.id)).toBe(ada.id);
  });

  it("leaves Captain direct conversation routing untouched", async () => {
    const { models } = scriptedModels((request: Request) =>
      say(`${request.agent} direct`),
    );
    const w = await world({ captain: true, tasks: { runs: false }, models });
    const captainId = w.host.product.captain.identity()!.agentId;
    const { conversationId } = await w.host.product.captain.direct();
    await w.watch(conversationId);

    const sent = await w.send(conversationId, "status check");
    expect(sent.nobody).toBe(false);
    expect(sent.replies.map((reply) => reply.agentId)).toEqual([captainId]);
    const done = await w.settled(conversationId, sent.replies[0]!.id);
    expect(done.text).toBe("Captain direct");
    expect(participantIds(w.host.db, conversationId)).toEqual([captainId]);
  });
});
