/**
 * Captain manages membership and steward assignment on existing group conversations
 * via `add_group_members`, `remove_group_member`, and `set_group_steward`.
 */
import type { Request } from "./support/models";
import { describe, expect, it } from "vitest";
import { until } from "./support/client";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const options = { captain: true, tasks: { runs: false } } as const;

describe("captain existing-group membership tools", () => {
  it("adds members by id and name, changes steward, and removes members", async () => {
    let groupId = "";
    let bobId = "";
    const { models, requests } = scriptedModels((request: Request) => {
      if (request.agent !== "Captain") return say("Ok.");
      if (request.lastRole === "toolResult") {
        if (request.last.includes("Added"))
          return call("set_group_steward", {
            conversationId: groupId,
            agentId: "Bob",
          });
        if (request.last.includes("Set steward"))
          return call("remove_group_member", {
            conversationId: groupId,
            agentId: "Ada",
          });
        return say("Done.");
      }
      if (request.last.includes("Manage group"))
        return call("add_group_members", {
          conversationId: groupId,
          agentIds: [bobId, "Cara"],
        });
      return say("Ready.");
    });

    const w = await world({ ...options, models });
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const cara = await w.agent("Cara");
    bobId = bob.id;
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "Team", ada.id);
    groupId = group.id;

    const { conversationId: captainConv } =
      await w.host.product.captain.direct();
    await w.watch(captainConv);
    await w.watch(group.id);

    const asked = await w.send(captainConv, "Manage group");
    await w.settled(captainConv, asked.replies[0]!.id);

    // Final group state: Bob and Cara remain, Bob is steward, Ada was removed.
    const convRow = w.host.db
      .query<{ steward_id: string | null }, [string]>(
        "SELECT steward_id FROM conversation WHERE id = ?",
      )
      .get(group.id);
    expect(convRow?.steward_id).toBe(bob.id);
    const memberIds = w.host.db
      .query<{ agent_id: string }, [string]>(
        "SELECT agent_id FROM participant WHERE conversation_id = ? ORDER BY rowid",
      )
      .all(group.id)
      .map((row) => row.agent_id);
    expect(memberIds).toEqual([bob.id, cara.id]);

    // Steward change was announced on the group timeline.
    const rows = w.rows(group.id);
    expect(
      rows.some(
        (row) =>
          row.author === "system" &&
          row.text.includes("Bob is now the steward, taking over from Ada."),
      ),
    ).toBe(true);

    // Captain receives the tools; non-Captain agents do not.
    const captainRequest = requests.find((r) => r.agent === "Captain")!;
    expect(captainRequest.tools).toContain("add_group_members");
    expect(captainRequest.tools).toContain("remove_group_member");
    expect(captainRequest.tools).toContain("set_group_steward");

    const agentTools = w.host.product.sessionHooks
      .sessionTools({
        meta: {
          id: "session-agent",
          agentId: ada.id,
          conversationId: group.id,
          createdAt: 0,
          cwd: project.path,
        },
        session: undefined as never,
      })
      .map((t) => t.name);
    expect(agentTools).not.toContain("add_group_members");
    expect(agentTools).not.toContain("remove_group_member");
    expect(agentTools).not.toContain("set_group_steward");
  });

  it("clears steward cleanly when removing the current steward", async () => {
    const w = await world(options);
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id, bob.id], "Team", ada.id);
    await w.watch(group.id);

    const res = await w.host.product.captain.removeGroupMember({
      conversationId: group.id,
      agentId: "Ada",
    });

    expect(res.removed).toBe(true);
    expect(res.conversation.stewardId).toBeNull();
    expect(res.conversation.participants.map((p) => p.agentId)).toEqual([
      bob.id,
    ]);
    await until(() =>
      w
        .rows(group.id)
        .some(
          (row) =>
            row.author === "system" &&
            row.text.includes("Ada left the group, which has no steward now."),
        ),
    );
  });

  it("rejects invalid operations: non-group, archived, last regular member, Captain, non-member, and cross-machine external agent", async () => {
    const w = await world(options);
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "Solo", ada.id);
    const { conversationId: captainConv } =
      await w.host.product.captain.direct();
    const captainId = w.host.product.captain.identity()!.agentId;
    const captain = w.host.product.captain;

    // 1. Non-group (Captain's direct conversation)
    await expect(
      captain.addGroupMembers({
        conversationId: captainConv,
        agentIds: [bob.id],
      }),
    ).rejects.toThrow("group");
    await expect(
      captain.removeGroupMember({
        conversationId: captainConv,
        agentId: ada.id,
      }),
    ).rejects.toThrow("group");
    await expect(
      captain.setGroupSteward({
        conversationId: captainConv,
        agentId: ada.id,
      }),
    ).rejects.toThrow("group");

    // 2. Removing the last remaining regular member (even if Captain is also a participant)
    await captain.assign({
      conversationId: group.id,
      text: "Check status.",
    });
    await expect(
      captain.removeGroupMember({
        conversationId: group.id,
        agentId: ada.id,
      }),
    ).rejects.toThrow("last remaining member");

    // 3. Adding or setting Captain or unknown agent
    await expect(
      captain.addGroupMembers({
        conversationId: group.id,
        agentIds: [captainId],
      }),
    ).rejects.toThrow("Captain");
    await expect(
      captain.addGroupMembers({
        conversationId: group.id,
        agentIds: ["Captain"],
      }),
    ).rejects.toThrow("Captain");
    await expect(
      captain.addGroupMembers({
        conversationId: group.id,
        agentIds: ["missing-agent"],
      }),
    ).rejects.toThrow("no agent");
    await expect(
      captain.setGroupSteward({
        conversationId: group.id,
        agentId: captainId,
      }),
    ).rejects.toThrow("Captain");

    // 4. Setting a non-member as steward
    await expect(
      captain.setGroupSteward({
        conversationId: group.id,
        agentId: bob.id,
      }),
    ).rejects.toThrow("not a member");

    // 5. Cross-machine external agent bounds
    w.host.db
      .query(
        "INSERT INTO machine (id, kind, name, status, home, os, created_at, last_seen_at) VALUES (?, 'daemon', ?, 'online', '/remote', 'linux', 0, 0)",
      )
      .run("remote-1", "Remote Box");
    const external = await w.agent("Ext", {
      runtime: "codex",
      machineId: "remote-1",
    });
    await expect(
      captain.addGroupMembers({
        conversationId: group.id,
        agentIds: [external.id],
      }),
    ).rejects.toThrow("Remote Box");

    // 6. Archived group
    await w.client.call("conversations", "update", {
      conversationId: group.id,
      archived: true,
    });
    await expect(
      captain.addGroupMembers({
        conversationId: group.id,
        agentIds: [bob.id],
      }),
    ).rejects.toThrow("archived");
    await expect(
      captain.removeGroupMember({
        conversationId: group.id,
        agentId: ada.id,
      }),
    ).rejects.toThrow("archived");
    await expect(
      captain.setGroupSteward({
        conversationId: group.id,
        agentId: ada.id,
      }),
    ).rejects.toThrow("archived");
  });
});
