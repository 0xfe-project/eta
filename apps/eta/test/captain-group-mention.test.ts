/**
 * Singleton global Captain invariant and dual-mode cross-group coordination (`coordinate_group`):
 * - Captain can never join, be invited to, be @-joined into, or hold steward in a group.
 * - Default `"steward"` mode routes directly to target group's Steward (including same-`agentId`
 *   Steward <-> Steward across different groups without `mine` suppression!) or named member,
 *   surfaces `Other groups:` + open tickets in `conversation_info` and `openCoordinationHint` in
 *   `briefing`, and settles via `coordinate_group({ replyTo, message })` with zero reverse ticket.
 * - `"captain"` mode routes the exact same `coordinate_group` tool call to Captain's singleton
 *   `kind === "captain"` session, links downstream `assign_in_group`/`dispatch_task(..., requestId)`,
 *   and closes via `resolve_group_request` with zero reverse `assignment_settled` ping-pong.
 * - Mid-flight `crossGroupMode` toggles keep open tickets on their creation-time `mode` and cause
 *   zero `activeToolNames` pin churn; shared guardrails enforce `hopDepth <= 2`, per-root cap 3,
 *   human turn reset, and no `coordinate_group` on Task/Captain sessions.
 */
import type { Database } from "bun:sqlite";
import type { Request } from "./support/models";
import { describe, expect, it } from "vitest";
import { AgentStore } from "../src/agents/store";
import { captainSessionTools } from "../src/captain/tools";
import {
  createGroup,
  inviteGroupMembers,
  setGroupSteward,
} from "../src/conversations/groups";
import { ConversationStore } from "../src/conversations/store";
import { Timeline } from "../src/conversations/timeline";
import { MachineStore } from "../src/machines/store";
import { ProjectStore } from "../src/projects/store";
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

describe("singleton global Captain invariant", () => {
  it("forbids Captain in createGroup, inviteGroupMembers, setGroupSteward, and Captain group tools", async () => {
    const { models } = scriptedModels((req: Request) => say(`${req.agent} ok`));
    const w = await world({ captain: true, tasks: { runs: false }, models });
    const captainId = w.host.product.captain.identity()!.agentId;
    const ada = await w.agent("Ada");
    const project = await w.project();
    const deps = {
      agents: new AgentStore(w.host.db),
      machines: new MachineStore(w.host.db),
      projects: new ProjectStore(w.host.db),
      conversations: new ConversationStore(w.host.db),
      timeline: new Timeline(w.host.db),
      changed: () => {},
    };

    expect(() =>
      createGroup(deps, {
        projectId: project.id,
        agentIds: [captainId],
        name: "Bad",
      }),
    ).toThrow(/Captain/);

    const group = await w.group(project.id, [ada.id], "Team", ada.id);
    const conv = deps.conversations.get(group.id)!;

    expect(() =>
      inviteGroupMembers(deps, { conversation: conv, agentIds: [captainId] }),
    ).toThrow(/Captain/);

    expect(() =>
      setGroupSteward(deps, { conversation: conv, agentId: captainId }),
    ).toThrow(/Captain/);

    await expect(
      w.host.product.captain.propose.group.check({
        name: "Proposed Bad",
        projectId: project.id,
        memberIds: [captainId],
      }),
    ).rejects.toThrow(/Captain/);

    await expect(
      w.host.product.captain.addGroupMembers({
        conversationId: group.id,
        agentIds: [captainId],
      }),
    ).rejects.toThrow(/Captain/);

    await expect(
      w.host.product.captain.setGroupSteward({
        conversationId: group.id,
        agentId: captainId,
      }),
    ).rejects.toThrow(/Captain/);
  });

  it("never joins Captain on user @Captain, agent mention, assign, post, or dispatch_task", async () => {
    let adaMentioned = false;
    let mentionResult = "";
    const { models } = scriptedModels((req: Request) => {
      if (req.agent === "Ada" && !adaMentioned) {
        adaMentioned = true;
        return call("mention", {
          agents: ["Captain"],
          message: "join here?",
        });
      }
      if (req.agent === "Ada" && req.lastRole === "toolResult") {
        mentionResult = req.last;
        return say("Mention refused as expected.");
      }
      return say(`${req.agent} here`);
    });
    const w = await world({ captain: true, tasks: { runs: false }, models });
    const captainId = w.host.product.captain.identity()!.agentId;
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id, bob.id], "Team", ada.id);
    await w.watch(group.id);

    const userSent = await w.send(group.id, "@Captain please join", {
      mentions: [captainId],
    });
    expect(userSent.replies.map((r) => r.agentId)).not.toContain(captainId);
    expect(participantIds(w.host.db, group.id)).toEqual([ada.id, bob.id]);

    const trigger = await w.send(group.id, "try mention", {
      mentions: [ada.id],
    });
    await w.settled(group.id, trigger.replies[0]!.id);
    expect(mentionResult).toContain("not another member");
    expect(participantIds(w.host.db, group.id)).toEqual([ada.id, bob.id]);

    const assigned = await w.host.product.captain.assign({
      conversationId: group.id,
      text: "Check status",
      agentIds: [bob.id],
    });
    await w.settled(group.id, assigned.replyIds[0]!);
    expect(participantIds(w.host.db, group.id)).toEqual([ada.id, bob.id]);

    await w.host.product.captain.post({
      conversationId: group.id,
      text: "FYI update",
    });
    expect(participantIds(w.host.db, group.id)).toEqual([ada.id, bob.id]);

    await w.host.product.captain.dispatchTask({
      conversationId: group.id,
      title: "Fix bug",
      description: "Fix it",
      assignee: bob.id,
      status: "backlog",
    });
    expect(participantIds(w.host.db, group.id)).toEqual([ada.id, bob.id]);
    expect(stewardIdOf(w.host.db, group.id)).toBe(ada.id);

    const directorId = (await w.host.product.captain.conversation())
      .conversationId;
    const scopedCaptainTools = captainSessionTools({
      service: w.host.product.captain,
      agents: new AgentStore(w.host.db),
      machines: new MachineStore(w.host.db),
      projects: new ProjectStore(w.host.db),
      conversations: new ConversationStore(w.host.db),
      timeline: new Timeline(w.host.db),
      board: undefined as never,
      tasks: undefined as never,
      inbox: undefined as never,
      attachments: undefined as never,
      memory: undefined as never,
      server: () => undefined,
      router: undefined as never,
      answerInbox: async () => ({ answered: false, interaction: null }),
      dataDir: "",
    });
    expect(
      scopedCaptainTools({
        meta: {
          sessionId: "s-bad",
          agentId: captainId,
          conversationId: group.id,
        } as never,
      }),
    ).toEqual([]);
    expect(
      scopedCaptainTools({
        meta: {
          sessionId: "s-cap",
          agentId: captainId,
          conversationId: directorId,
        } as never,
      }).some((t) => t.name === "resolve_group_request"),
    ).toBe(true);
    expect(
      scopedCaptainTools({
        meta: {
          sessionId: "s-routine",
          agentId: captainId,
          conversationId: "routine:r1",
        } as never,
      }).some((t) => t.name === "resolve_group_request"),
    ).toBe(true);
    expect(
      w.host.product.engine
        .sessionTools({
          meta: {
            sessionId: "s-bad",
            agentId: captainId,
            conversationId: group.id,
          } as never,
        })
        .some((t) => t.name === "coordinate_group"),
    ).toBe(false);
  });
});

describe("dual-mode cross-group coordination (coordinate_group)", () => {
  it("routes same-agentId Steward <-> Steward directly with directory, anti-amnesia hints, and zero reverse ticket", async () => {
    let requestId = "";
    let groupATurnDone = false;
    let groupBInboundSeen = false;
    let groupBInfoChecked = false;
    let groupBReplied = false;
    let groupBHintSeen = false;
    let groupAResolvedSeen = false;
    let inboundBriefingText = "";
    let groupBInfoText = "";
    let resolutionBriefingText = "";

    const { models } = scriptedModels((req: Request) => {
      if (req.last.includes("[conversation: Alpha]") && !groupATurnDone) {
        return call("coordinate_group", {
          group: "Beta",
          request: "Confirm Beta deploy flags are green",
          context: "Alpha is preparing release v2",
        });
      }
      if (
        req.lastRole === "toolResult" &&
        !groupATurnDone &&
        req.last.includes("Sent request ")
      ) {
        groupATurnDone = true;
        return say("Asked Beta steward directly.");
      }
      if (
        req.last.includes("[conversation: Beta]") &&
        req.last.includes('Ada (from group "Alpha") says:') &&
        !groupBInboundSeen
      ) {
        inboundBriefingText = req.last;
        const match = /requestId: ([0-9a-f-]+)/.exec(req.last);
        requestId = match?.[1] ?? "";
        groupBInboundSeen = true;
        return call("conversation_info", {});
      }
      if (
        req.lastRole === "toolResult" &&
        groupBInboundSeen &&
        !groupBInfoChecked
      ) {
        groupBInfoText = req.last;
        groupBInfoChecked = true;
        return say("Checking flags in Beta first.");
      }
      if (
        req.last.includes("[conversation: Beta]") &&
        req.last.includes("[open cross-group requests (1):") &&
        !groupBReplied
      ) {
        groupBHintSeen = true;
        return call("coordinate_group", {
          replyTo: requestId,
          message: "Beta deploy flags are green.",
        });
      }
      if (
        req.lastRole === "toolResult" &&
        groupBHintSeen &&
        !groupBReplied &&
        req.last.includes("marked resolved")
      ) {
        groupBReplied = true;
        return say("Sent answer back to Alpha.");
      }
      if (
        req.last.includes("[conversation: Alpha]") &&
        req.last.includes('Ada (from group "Beta") says:') &&
        !groupAResolvedSeen
      ) {
        resolutionBriefingText = req.last;
        groupAResolvedSeen = true;
        return say("Got Beta confirmation, shipping release v2.");
      }
      return say("ok");
    });

    const w = await world({ captain: false, tasks: { runs: false }, models });
    const captain = w.host.product.captain;
    const ada = await w.agent("Ada");
    const projectA = await w.project({ name: "alpha-repo" });
    const projectB = await w.project({ name: "beta-repo" });
    // Same agentId ("Ada") serves as Steward in BOTH groups!
    const groupA = await w.group(projectA.id, [ada.id], "Alpha", ada.id);
    const groupB = await w.group(projectB.id, [ada.id], "Beta", ada.id);
    await w.watch(groupA.id);
    await w.watch(groupB.id);

    // Default crossGroupMode is "steward" (works even when Captain is disabled).
    const initialSettings = (await w.client.call(
      "tasks",
      "setSettings",
      {},
    )) as {
      settings: { crossGroupMode: string };
    };
    expect(initialSettings.settings.crossGroupMode).toBe("steward");

    // Step 1: User wakes Ada in Alpha -> calls coordinate_group({ group: "Beta" }).
    const sent = await w.send(groupA.id, "Check Beta deploy flags");
    await w.settled(groupA.id, sent.replies[0]!.id);
    await until(() => groupBInfoChecked);
    expect(requestId).not.toBe("");

    // Briefing in Beta formats Ada as coming from Alpha (never skipped as `mine`).
    expect(inboundBriefingText).toContain('Ada (from group "Alpha") says:');
    // conversation_info in Beta includes sibling directory (zero transcript leak) + open ticket + enriched steward guidance.
    expect(groupBInfoText).toContain("Other groups:");
    expect(groupBInfoText).toContain(
      "Alpha (project: alpha-repo, steward: Ada)",
    );
    expect(groupBInfoText).not.toContain("Check Beta deploy flags");
    expect(groupBInfoText).toContain("Open inbound cross-group requests:");
    expect(groupBInfoText).toContain(requestId);
    expect(groupBInfoText).toContain("project synthesis");

    // Wait for Beta's first turn to end so ticket stays open across an intermediate turn.
    await until(() =>
      w
        .rows(groupB.id)
        .some(
          (m) =>
            m.author === "agent" &&
            m.status === "done" &&
            m.text.includes("Checking flags in Beta first."),
        ),
    );

    // Step 2: Intermediate user turn in Beta receives openCoordinationHint in briefing and replies via replyTo.
    const followUp = await w.send(groupB.id, "Status check?");
    await w.settled(groupB.id, followUp.replies[0]!.id);
    await until(() => groupAResolvedSeen);
    await until(() =>
      w
        .rows(groupA.id)
        .some(
          (m) =>
            m.author === "agent" &&
            m.status === "done" &&
            m.text.includes("shipping release v2"),
        ),
    );

    expect(groupBHintSeen).toBe(true);
    expect(resolutionBriefingText).toContain('Ada (from group "Beta") says:');
    expect(resolutionBriefingText).toContain("do not send a thank-you");

    // Exactly 1 ticket created, settled by Ada in Beta, zero reverse tickets.
    const allTickets = captain.store.requests({ status: "all" });
    expect(allTickets).toHaveLength(1);
    expect(allTickets[0]).toMatchObject({
      id: requestId,
      mode: "steward",
      fromConversationId: groupA.id,
      toConversationId: groupB.id,
      fromAgentId: ada.id,
      toAgentId: ada.id,
      resolvedByAgentId: ada.id,
      status: "resolved",
    });

    // Outbound, inbound, and resolution metadata rows carry clean labels.
    expect(
      w.rows(groupA.id).some(
        (m) =>
          (
            m.data.groupCoordinationOutbound as {
              toConversationName?: string;
            }
          )?.toConversationName === "Beta",
      ),
    ).toBe(true);
    expect(
      w
        .rows(groupB.id)
        .some(
          (m) =>
            (m.data.groupCoordinationInbound as { requestId?: string })
              ?.requestId === requestId,
        ),
    ).toBe(true);
    expect(
      w
        .rows(groupA.id)
        .some(
          (m) =>
            (m.data.groupCoordinationResolution as { requestId?: string })
              ?.requestId === requestId,
        ),
    ).toBe(true);
  });

  it("supports explicit agent targeting, project-name resolution, wakeRequester=false, and requester-left fallback", async () => {
    const { models } = scriptedModels((req: Request) => say(`${req.agent} ok`));
    const w = await world({ captain: true, tasks: { runs: false }, models });
    const captain = w.host.product.captain;
    const ada = await w.agent("Ada");
    const stewA = await w.agent("StewA");
    const stewB = await w.agent("StewB");
    const spec = await w.agent("Specialist");
    const projectA = await w.project({ name: "proj-a" });
    const projectB = await w.project({ name: "proj-b" });
    const groupA = await w.group(
      projectA.id,
      [stewA.id, ada.id],
      "Alpha",
      stewA.id,
    );
    const groupB = await w.group(
      projectB.id,
      [stewB.id, spec.id],
      "Beta",
      stewB.id,
    );
    await w.watch(groupA.id);
    await w.watch(groupB.id);

    const timeline = new Timeline(w.host.db);
    const startA = await w.send(groupA.id, "ask specialist", {
      mentions: [ada.id],
    });
    await w.settled(groupA.id, startA.replies[0]!.id);
    const replyA = timeline.get(startA.replies[0]!.id)!;

    // Resolve group by project name ("proj-b") and explicit member ("Specialist").
    const sent = await captain.coordinateFromGroup({
      conversationId: groupA.id,
      agentId: ada.id,
      reply: replyA,
      group: "proj-b",
      agent: "Specialist",
      request: "Check database index",
    });
    expect(sent.ok).toBe(true);
    const req1 = captain.store.requests({
      fromConversationId: groupA.id,
      mode: "steward",
    })[0]!;
    expect(req1.toConversationId).toBe(groupB.id);
    expect(req1.toAgentId).toBe(spec.id);

    // Reply with wakeRequester=false posts resolution without waking anyone in Alpha (not even StewA).
    const startB = await w.send(groupB.id, "reply quietly", {
      mentions: [spec.id],
    });
    await w.settled(groupB.id, startB.replies[0]!.id);
    const replyB = timeline.get(startB.replies[0]!.id)!;
    const beforeCount = w.rows(groupA.id).length;
    const quiet = await captain.coordinateFromGroup({
      conversationId: groupB.id,
      agentId: spec.id,
      reply: replyB,
      replyTo: req1.id,
      message: "Index looks good.",
      wakeRequester: false,
    });
    expect(quiet.ok).toBe(true);
    const quietMsg = timeline
      .page(groupA.id, undefined, 50)
      .messages.find((m) => m.text === "Index looks good.");
    expect(quietMsg).toBeDefined();
    expect(quietMsg?.data.woke).toEqual([]);
    await until(() => w.rows(groupA.id).length === beforeCount + 1);

    // Requester left Alpha -> falls back to Alpha's steward when wakeRequester !== false.
    const req2 = captain.store.createRequest({
      mode: "steward",
      fromConversationId: groupA.id,
      fromAgentId: ada.id,
      toConversationId: groupB.id,
      toAgentId: stewB.id,
      rootMessageId: "root-left",
      hopDepth: 1,
      requestText: "Check cache",
    });
    w.host.db
      .query(
        "DELETE FROM participant WHERE conversation_id = ? AND agent_id = ?",
      )
      .run(groupA.id, ada.id);
    const fallback = await captain.coordinateFromGroup({
      conversationId: groupB.id,
      agentId: stewB.id,
      reply: replyB,
      replyTo: req2.id,
      message: "Cache cleared.",
    });
    expect(fallback.ok).toBe(true);
    expect(fallback.text).toContain("woke StewA");
    await until(() =>
      w.rows(groupA.id).some((m) => m.text === "Cache cleared."),
    );
    const fallbackMsg = w
      .rows(groupA.id)
      .find((m) => m.text === "Cache cleared.");
    expect(fallbackMsg?.data.woke).toEqual([stewA.id]);
  });

  it("supports Captain mode via the exact same coordinate_group tool with zero reverse ping-pong and clean mid-flight mode switch", async () => {
    let requestId = "";
    let groupBId = "";
    let bobId = "";
    let adaAsked = false;
    let adaAcked = false;
    let captainDelegated = false;
    let captainDelegationDone = false;
    let bobReplied = false;
    let captainResolved = false;
    let captainResolutionDone = false;
    let adaFinished = false;

    const { models } = scriptedModels((req: Request) => {
      if (req.agent === "Ada" && !adaAsked) {
        adaAsked = true;
        return call("coordinate_group", {
          group: "Group B",
          request: "Need Group B to verify the deploy config",
          context: "Checking prod env flags",
        });
      }
      if (req.agent === "Ada" && !adaAcked && req.lastRole === "toolResult") {
        expect(req.last).toContain("Sent request ");
        adaAcked = true;
        return say("Asked Captain to coordinate with Group B.");
      }
      if (req.agent === "Captain" && !captainDelegated) {
        const match = /requestId: ([0-9a-f-]+)/.exec(req.last);
        requestId = match?.[1] ?? "";
        expect(requestId).not.toBe("");
        captainDelegated = true;
        return call("assign_in_group", {
          conversationId: groupBId,
          text: "Please confirm the deploy config flags.",
          agentIds: [bobId],
          requestId,
        });
      }
      if (
        req.agent === "Captain" &&
        captainDelegated &&
        !captainDelegationDone &&
        req.lastRole === "toolResult"
      ) {
        captainDelegationDone = true;
        return say("Delegated to Group B.");
      }
      if (req.agent === "Bob" && !bobReplied) {
        bobReplied = true;
        return say("Deploy config flags verified green.");
      }
      if (
        req.agent === "Captain" &&
        captainDelegationDone &&
        !captainResolved
      ) {
        expect(req.last).toContain(requestId);
        expect(req.last).toContain("resolve_group_request");
        captainResolved = true;
        return call("resolve_group_request", {
          requestId,
          message: "Group B confirmed deploy config flags are green.",
        });
      }
      if (
        req.agent === "Captain" &&
        captainResolved &&
        !captainResolutionDone &&
        req.lastRole === "toolResult"
      ) {
        captainResolutionDone = true;
        return say("Closed the ticket and notified Group A.");
      }
      if (req.agent === "Ada" && captainResolved && !adaFinished) {
        adaFinished = true;
        return say("Thanks Captain, continuing with release.");
      }
      return say("ok");
    });

    const w = await world({ captain: true, tasks: { runs: false }, models });
    const captain = w.host.product.captain;
    const directorId = (await captain.conversation()).conversationId;
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    bobId = bob.id;
    const project = await w.project();
    const groupA = await w.group(project.id, [ada.id], "Group A", ada.id);
    const groupB = await w.group(project.id, [bob.id], "Group B", bob.id);
    const groupAId = groupA.id;
    groupBId = groupB.id;
    await w.watch(groupAId);
    await w.watch(groupBId);
    await w.watch(directorId);

    // Flip live setting to "captain" — tool set stays identical (`coordinate_group`).
    const beforeTools = w.host.product.engine
      .sessionTools({
        meta: {
          sessionId: "s-a",
          agentId: ada.id,
          conversationId: groupAId,
        } as never,
      })
      .map((t) => t.name);
    await w.client.call("tasks", "setSettings", { crossGroupMode: "captain" });
    const afterTools = w.host.product.engine
      .sessionTools({
        meta: {
          sessionId: "s-a",
          agentId: ada.id,
          conversationId: groupAId,
        } as never,
      })
      .map((t) => t.name);
    expect(afterTools).toEqual(beforeTools);
    expect(afterTools).toContain("coordinate_group");

    const sent = await w.send(groupAId, "Check deploy config with Group B");
    await w.settled(groupAId, sent.replies[0]!.id);
    await until(() => captainDelegationDone && bobReplied);

    const reqRow = captain.store.request(requestId)!;
    expect(reqRow.mode).toBe("captain");
    expect(reqRow.status).toBe("open");
    expect(
      w
        .rows(directorId)
        .some(
          (m) =>
            (m.data.groupCoordinationInbound as { requestId?: string })
              ?.requestId === requestId,
        ),
    ).toBe(true);

    // Toggle mode BACK to "steward" MID-FLIGHT while Captain ticket is open!
    await w.client.call("tasks", "setSettings", { crossGroupMode: "steward" });

    // Captain ticket still settles cleanly along its recorded "captain" mode.
    await captain.observeReviews();
    await until(() => adaFinished);
    const resolved = captain.store.request(requestId)!;
    expect(resolved.status).toBe("resolved");
    expect(resolved.mode).toBe("captain");
    expect(resolved.resolvedByAgentId).toBe(captain.identity()!.agentId);
    expect(participantIds(w.host.db, groupAId)).toEqual([ada.id]);
    expect(participantIds(w.host.db, groupBId)).toEqual([bob.id]);

    // Zero reverse assignment_settled review for Group A.
    expect(
      w.host.db
        .query<{ n: number }, [string]>(
          "SELECT COUNT(*) AS n FROM captain_assignment WHERE conversation_id = ?",
        )
        .get(groupAId)!.n,
    ).toBe(0);
    await captain.observeReviews();
    expect(
      w.host.db
        .query<{ n: number }, [string]>(
          "SELECT COUNT(*) AS n FROM captain_review WHERE conversation_id = ? AND kind = 'assignment_settled'",
        )
        .get(groupAId)!.n,
    ).toBe(0);

    // Conversely, an open "steward" ticket cannot be resolved via resolve_group_request after switching to "captain".
    const stewardTicket = captain.store.createRequest({
      mode: "steward",
      fromConversationId: groupAId,
      fromAgentId: ada.id,
      toConversationId: groupBId,
      toAgentId: bob.id,
      rootMessageId: "root-mixed",
      hopDepth: 1,
      requestText: "Open steward ticket",
    });
    await w.client.call("tasks", "setSettings", { crossGroupMode: "captain" });
    await expect(
      captain.resolveGroupRequest({
        requestId: stewardTicket.id,
        message: "wrong path",
      }),
    ).rejects.toThrow(/steward-direct/);
  });

  it("surfaces openGroupRequest on task_in_review when dispatched with requestId in captain mode", async () => {
    const { models } = scriptedModels((req: Request) => say(`${req.agent} ok`));
    const w = await world({ captain: true, tasks: { runs: false }, models });
    const captain = w.host.product.captain;
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const project = await w.project();
    const groupA = await w.group(project.id, [ada.id], "Group A", ada.id);
    const groupB = await w.group(project.id, [bob.id], "Group B", bob.id);

    const req = captain.store.createRequest({
      mode: "captain",
      fromConversationId: groupA.id,
      fromAgentId: ada.id,
      toAgentId: captain.identity()!.agentId,
      rootMessageId: "root-task",
      hopDepth: 1,
      requestText: "Build feature X",
    });
    const dispatched = await captain.dispatchTask({
      conversationId: groupB.id,
      title: "Feature X",
      description: "Implement it",
      assignee: bob.id,
      status: "backlog",
      requestId: req.id,
    });
    expect(dispatched.assignment.requestId).toBe(req.id);
    expect(captain.openGroupRequestForTask(dispatched.task.id)).toMatchObject({
      requestId: req.id,
      fromConversationId: groupA.id,
      fromAgentId: ada.id,
    });
  });

  it("enforces shared causal guardrails across steward and captain modes", async () => {
    let toolOutput = "";
    let step: "ask" | "mention_then_ask" = "ask";
    let targetGroupName = "B";
    const { models } = scriptedModels((req: Request) => {
      if (step === "mention_then_ask" && req.agent === "Carol") {
        step = "ask";
        return call("mention", {
          agents: ["Dana"],
          message: "Can you coordinate onward?",
        });
      }
      if (req.lastRole === "toolResult") {
        toolOutput = req.last;
        return say(`result:${req.last}`);
      }
      if (step === "ask") {
        const dest = req.agent === "Bob" ? "A" : targetGroupName;
        return call("coordinate_group", {
          group: dest,
          request: "need help",
        });
      }
      return say("done");
    });

    const w = await world({ captain: true, tasks: { runs: false }, models });
    const captain = w.host.product.captain;
    const captainId = captain.identity()!.agentId;
    const directorId = (await captain.conversation()).conversationId;
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const carol = await w.agent("Carol");
    const dana = await w.agent("Dana");
    const project = await w.project();
    const groupA = await w.group(project.id, [ada.id], "A", ada.id);
    const groupB = await w.group(project.id, [bob.id], "B", bob.id);
    const groupC = await w.group(
      project.id,
      [carol.id, dana.id],
      "C",
      carol.id,
    );
    await w.watch(groupA.id);
    await w.watch(groupB.id);
    await w.watch(groupC.id);

    // Never mounted on Task sessions or Captain's own session; mounted on groups.
    expect(
      w.host.product.engine
        .sessionTools({
          meta: {
            sessionId: "s-task",
            agentId: ada.id,
            conversationId: "task:t1",
          } as never,
        })
        .some((t) => t.name === "coordinate_group"),
    ).toBe(false);
    expect(
      w.host.product.engine
        .sessionTools({
          meta: {
            sessionId: "s-cap",
            agentId: captainId,
            conversationId: directorId,
          } as never,
        })
        .some((t) => t.name === "coordinate_group"),
    ).toBe(false);
    expect(
      w.host.product.engine
        .sessionTools({
          meta: {
            sessionId: "s-group",
            agentId: ada.id,
            conversationId: groupA.id,
          } as never,
        })
        .some((t) => t.name === "coordinate_group"),
    ).toBe(true);

    // Cross-mode hop limit: A(1, steward) -> B(2, captain allowed) -> Captain assigns C -> Carol @mentions Dana -> Dana(3 > 2 blocked).
    const r1 = await w.send(groupA.id, "Start chain");
    await w.settled(groupA.id, r1.replies[0]!.id);
    await until(
      () =>
        captain.store.requests({ fromConversationId: groupA.id }).length === 1,
    );
    const req1 = captain.store.requests({ fromConversationId: groupA.id })[0]!;
    expect(req1.hopDepth).toBe(1);
    expect(req1.mode).toBe("steward");

    // Wait for B's automatic turn (from steward inbound) to trigger hop 2? Switch to captain first for B -> Captain -> C!
    await until(
      () =>
        captain.store.requests({ fromConversationId: groupB.id }).length === 1,
    );
    const req2 = captain.store.requests({ fromConversationId: groupB.id })[0]!;
    expect(req2.hopDepth).toBe(2);
    expect(req2.rootMessageId).toBe(req1.rootMessageId);

    // Wait for hop 3 inside C after Carol @mentions Dana.
    step = "mention_then_ask";
    targetGroupName = "A";
    toolOutput = "";
    await w.client.call("tasks", "setSettings", { crossGroupMode: "captain" });
    const req2Cap = captain.store.createRequest({
      mode: "captain",
      fromConversationId: groupB.id,
      fromAgentId: bob.id,
      toAgentId: captainId,
      rootMessageId: req1.rootMessageId,
      hopDepth: 2,
      requestText: "hop 2 captain",
    });
    const asgC = await captain.assign({
      conversationId: groupC.id,
      text: "Handle hop 3",
      agentIds: [carol.id],
      requestId: req2Cap.id,
    });
    await w.settled(groupC.id, asgC.replyIds[0]!);
    await until(() => toolOutput.includes("hop limit exceeded"));
    expect(captain.store.requests({ fromConversationId: groupC.id })).toEqual(
      [],
    );

    // Human turn resets hopDepth back to 1 and root counter.
    step = "ask";
    const freshHuman = await w.send(groupC.id, "Fresh user message");
    await w.settled(groupC.id, freshHuman.replies[0]!.id);
    const resetReq = captain.store.requests({
      fromConversationId: groupC.id,
    })[0]!;
    expect(resetReq.hopDepth).toBe(1);
    expect(resetReq.rootMessageId).toBe(freshHuman.message.id);

    // Per-root cap of 3 across modes (resetReq is #1).
    const timeline = new Timeline(w.host.db);
    const reply = timeline.get(freshHuman.replies[0]!.id)!;
    const ok2 = await captain.coordinateFromGroup({
      conversationId: groupC.id,
      agentId: carol.id,
      reply,
      request: "second",
    });
    await w.client.call("tasks", "setSettings", { crossGroupMode: "steward" });
    const ok3 = await captain.coordinateFromGroup({
      conversationId: groupC.id,
      agentId: carol.id,
      reply,
      group: "A",
      request: "third",
    });
    const blocked4 = await captain.coordinateFromGroup({
      conversationId: groupC.id,
      agentId: carol.id,
      reply,
      group: "A",
      request: "fourth",
    });
    expect(ok2.ok).toBe(true);
    expect(ok3.ok).toBe(true);
    expect(blocked4.ok).toBe(false);
    expect(blocked4.text).toContain("Maximum coordinate_group requests (3)");

    // Captain mode without configured model returns clean error on a fresh human turn.
    await w.client.call("tasks", "setSettings", { crossGroupMode: "captain" });
    w.host.db
      .query("UPDATE agent SET model = NULL WHERE id = ?")
      .run(captainId);
    const freshAfterClear = await w.send(groupA.id, "Fresh turn after clear");
    await w.settled(groupA.id, freshAfterClear.replies[0]!.id);
    const unconfigured = await captain.coordinateFromGroup({
      conversationId: groupA.id,
      agentId: ada.id,
      reply: timeline.get(freshAfterClear.replies[0]!.id)!,
      request: "after model cleared",
    });
    expect(unconfigured.ok).toBe(false);
    expect(unconfigured.text).toContain("no model configured");
  });

  it("returns clean toolError in captain mode when Captain is disabled, while steward mode still works", async () => {
    const { models } = scriptedModels((req: Request) => say(`${req.agent} ok`));
    const w = await world({ captain: false, tasks: { runs: false }, models });
    await w.client.call("tasks", "setSettings", { crossGroupMode: "captain" });
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const project = await w.project();
    const groupA = await w.group(project.id, [ada.id], "Alpha", ada.id);
    await w.group(project.id, [bob.id], "Beta", bob.id);
    await w.watch(groupA.id);
    const start = await w.send(groupA.id, "hi");
    await w.settled(groupA.id, start.replies[0]!.id);
    const reply = new Timeline(w.host.db).get(start.replies[0]!.id)!;
    const capRes = await w.host.product.captain.coordinateFromGroup({
      conversationId: groupA.id,
      agentId: ada.id,
      reply,
      request: "hello?",
    });
    expect(capRes.ok).toBe(false);
    expect(capRes.text).toContain("Captain is off");

    await w.client.call("tasks", "setSettings", { crossGroupMode: "steward" });
    const stewRes = await w.host.product.captain.coordinateFromGroup({
      conversationId: groupA.id,
      agentId: ada.id,
      reply,
      group: "Beta",
      request: "hello beta",
    });
    expect(stewRes.ok).toBe(true);
  });
});
