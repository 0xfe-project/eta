/**
 * The stores over a real (in-memory) database with the shipped migrations: the rules that live in
 * the schema and the statements, with no socket and no session in the way.
 */
import type { Database } from "bun:sqlite";
import type { HistoryAnchor } from "../src/conversations/timeline";
import { afterEach, describe, expect, it } from "vitest";
import { AgentStore } from "../src/agents/store";
import { ConversationStore } from "../src/conversations/store";
import { Timeline } from "../src/conversations/timeline";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { MachineStore } from "../src/machines/store";
import { ProjectStore } from "../src/projects/store";

const open: Database[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

function stores() {
  const db = openDatabase(":memory:");
  open.push(db);
  applyMigrations(db, loadMigrations());
  const agents = new AgentStore(db);
  const machines = new MachineStore(db);
  const projects = new ProjectStore(db);
  const conversations = new ConversationStore(db);
  const timeline = new Timeline(db);
  const machine = machines.ensurePrimary({
    name: "box",
    home: "/home/u",
    os: "linux",
  });
  const project = projects.create({
    machineId: machine.id,
    path: "/work/a",
    name: "a",
  });
  return {
    db,
    agents,
    machines,
    projects,
    conversations,
    timeline,
    machine,
    project,
  };
}

describe("agents", () => {
  it("keeps what was given, lists by name without regard to case, and clears with null", () => {
    const { agents } = stores();
    const zed = agents.create({ name: "zed" });
    const ada = agents.create({
      name: "Ada",
      instructions: "x",
      persona: "Executor",
      model: "p:m",
      thinkingLevel: "high",
    });
    expect(agents.list().map((agent) => agent.name)).toEqual(["Ada", "zed"]);
    expect(zed).toMatchObject({
      instructions: "",
      persona: "",
      model: null,
      thinkingLevel: null,
    });
    expect(ada).toMatchObject({ model: "p:m", thinkingLevel: "high" });

    const edited = agents.update(ada.id, { name: "Ada L", model: null })!;
    expect(edited).toMatchObject({
      name: "Ada L",
      model: null,
      instructions: "x",
      thinkingLevel: "high",
    });
    expect(edited.updatedAt).toBeGreaterThanOrEqual(ada.updatedAt);
    expect(agents.update("nope", { name: "x" })).toBeUndefined();
    expect(agents.remove(ada.id)).toBe(true);
    expect(agents.remove(ada.id)).toBe(false);
    expect(agents.get(ada.id)).toBeUndefined();
  });
});

describe("machines", () => {
  it("has one primary, whose id and name stay while its facts are refreshed", () => {
    const { machines, machine, db } = stores();
    machines.rename(machine.id, "the desk");
    const again = machines.ensurePrimary({
      name: "other",
      home: "/home/v",
      os: "darwin",
    });
    expect(again.id).toBe(machine.id);
    expect(again).toMatchObject({
      name: "the desk",
      home: "/home/v",
      os: "darwin",
      kind: "primary",
      status: "online",
    });
    expect(machines.list()).toHaveLength(1);
    // The schema will not hold a second one, whatever asks.
    expect(() =>
      db.exec(
        "INSERT INTO machine (id, kind, name, created_at) VALUES ('x', 'primary', 'x', 0)",
      ),
    ).toThrow(/UNIQUE/);
    expect(machines.rename("nope", "x")).toBeUndefined();
  });

  it("has room for the machines that come later", () => {
    const { machines, db } = stores();
    db.exec(
      `INSERT INTO machine (id, kind, name, status, fingerprint, created_at)
       VALUES ('d1', 'daemon', 'laptop', 'pending', 'ab:cd', 1), ('s1', 'ssh', 'box', 'offline', NULL, 2)`,
    );
    // The primary first, then the rest by name.
    expect(machines.list().map((m) => [m.kind, m.status])).toEqual([
      ["primary", "online"],
      ["ssh", "offline"],
      ["daemon", "pending"],
    ]);
    expect(() =>
      db.exec(
        "INSERT INTO machine (id, kind, name, created_at) VALUES ('q', 'cloud', 'x', 0)",
      ),
    ).toThrow(/CHECK/);
  });
});

describe("projects", () => {
  it("are unique per machine and path, and the same path may live on two machines", () => {
    const { projects, machine, db } = stores();
    expect(() =>
      projects.create({
        machineId: machine.id,
        path: "/work/a",
        name: "again",
      }),
    ).toThrow(/UNIQUE/);
    db.exec(
      "INSERT INTO machine (id, kind, name, created_at) VALUES ('d1', 'daemon', 'laptop', 1)",
    );
    expect(
      projects.create({ machineId: "d1", path: "/work/a", name: "there" })
        .machineId,
    ).toBe("d1");
    expect(projects.byPath(machine.id, "/work/a")?.name).toBe("a");
    expect(projects.byPath(machine.id, "/work/none")).toBeUndefined();
  });

  it("an agent's workspace loses its owner when the agent is deleted, and keeps everything else", () => {
    const { projects, agents, machine } = stores();
    const ada = agents.create({ name: "Ada" });
    const home = projects.create({
      machineId: machine.id,
      path: "/home/ada",
      name: "Ada",
      kind: "agent_home",
      ownerAgentId: ada.id,
    });
    expect(home.ownerAgentId).toBe(ada.id);
    agents.remove(ada.id);
    expect(projects.get(home.id)).toMatchObject({
      ownerAgentId: null,
      name: "Ada",
    });
    expect(projects.update(home.id, { archived: true })?.archived).toBe(true);
  });
});

describe("the timeline", () => {
  function conversation() {
    const s = stores();
    const ada = s.agents.create({ name: "Ada" });
    const conv = s.conversations.create({
      projectId: s.project.id,
      kind: "group",
      name: "c",
      agentIds: [ada.id],
    });
    return { ...s, ada, conv };
  }

  it("numbers rows densely per conversation, and a reply keeps its place", () => {
    const { timeline, conversations, project, ada, conv } = conversation();
    const other = conversations.create({
      projectId: project.id,
      kind: "group",
      name: "o",
      agentIds: [],
    });
    const user = timeline.append({
      conversationId: conv.id,
      kind: "message",
      author: "user",
      text: "hi",
    });
    const reply = timeline.queueReply(conv.id, ada.id, user);
    const elsewhere = timeline.append({
      conversationId: other.id,
      kind: "message",
      author: "user",
      text: "hi",
    });
    const later = timeline.append({
      conversationId: conv.id,
      kind: "message",
      author: "user",
      text: "again",
    });
    expect([user.seq, reply.seq, later.seq, elsewhere.seq]).toEqual([
      1, 2, 3, 1,
    ]);
    expect(conversations.get(conv.id)?.lastSeq).toBe(3);
    expect(reply).toMatchObject({
      status: "queued",
      replyToId: user.id,
      rootMessageId: user.id,
      revision: 1,
    });

    const done = timeline.finish(reply.id, {
      status: "done",
      text: "hello",
      thinking: "hm",
    })!;
    expect(done).toMatchObject({
      seq: 2,
      revision: 2,
      text: "hello",
      thinking: "hm",
    });
    expect(() =>
      timeline.append({
        conversationId: "nope",
        kind: "message",
        author: "user",
      }),
    ).toThrow(/no such conversation/);
  });

  it("lets a reply move only the ways it may, and end once", () => {
    const { timeline, ada, conv } = conversation();
    const user = timeline.append({
      conversationId: conv.id,
      kind: "message",
      author: "user",
      text: "hi",
    });
    const reply = timeline.queueReply(conv.id, ada.id, user);
    expect(
      timeline.transition(reply.id, ["working"], "waiting_for_input"),
    ).toBeUndefined();
    expect(timeline.transition(reply.id, ["queued"], "working")?.status).toBe(
      "working",
    );
    expect(
      timeline.transition(reply.id, ["queued"], "working"),
    ).toBeUndefined();
    expect(
      timeline.finish(reply.id, { status: "stopped", text: "part" })?.status,
    ).toBe("stopped");
    // A second ending (the race of a stop and a finish) changes nothing.
    expect(
      timeline.finish(reply.id, { status: "done", text: "late" }),
    ).toBeUndefined();
    expect(timeline.get(reply.id)).toMatchObject({
      status: "stopped",
      text: "part",
    });
    expect(
      timeline.finish("nope", { status: "done", text: "" }),
    ).toBeUndefined();
  });

  it("windows and pages from the newest back", () => {
    const { timeline, conv } = conversation();
    for (let n = 1; n <= 10; n += 1)
      timeline.append({
        conversationId: conv.id,
        kind: "message",
        author: "user",
        text: `${n}`,
      });
    const newest = timeline.window(conv.id, 4);
    expect(newest.messages.map((m) => m.seq)).toEqual([7, 8, 9, 10]);
    expect(newest.hasMore).toBe(true);
    const older = timeline.page(conv.id, 7, 10);
    expect(older.messages.map((m) => m.seq)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(older.hasMore).toBe(false);
    expect(timeline.page(conv.id, 7, 6).hasMore).toBe(false);
    expect(timeline.page(conv.id, 7, 5).hasMore).toBe(true);
    expect(timeline.after(conv.id, 8).map((m) => m.seq)).toEqual([9, 10]);
  });

  function fill(
    timeline: Timeline,
    conversationId: string,
    count: number,
    heldSeqs: readonly number[] = [],
  ) {
    for (let seq = 1; seq <= count; seq += 1)
      timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `${seq}`,
        data: heldSeqs.includes(seq) ? { held: true } : undefined,
      });
  }

  it("centers an anchor: floor((limit - 1) / 2) rows before it, the rest after, oldest first", () => {
    const { timeline, conv } = conversation();
    fill(timeline, conv.id, 10);
    expect(
      timeline
        .history(conv.id, { kind: "around", seq: 6 }, 5)
        .messages.map((m) => m.seq),
    ).toEqual([4, 5, 6, 7, 8]);
    expect(
      timeline
        .history(conv.id, { kind: "around", seq: 6 }, 4)
        .messages.map((m) => m.seq),
    ).toEqual([5, 6, 7, 8]);
  });

  it("does not pad the other side when the anchor is near an end", () => {
    const { timeline, conv } = conversation();
    fill(timeline, conv.id, 10);
    const head = timeline.history(conv.id, { kind: "around", seq: 2 }, 5);
    expect(head.messages.map((m) => m.seq)).toEqual([1, 2, 3, 4]);
    expect(head).toMatchObject({ hasMore: false, hasNewer: true });
    const tail = timeline.history(conv.id, { kind: "around", seq: 9 }, 5);
    expect(tail.messages.map((m) => m.seq)).toEqual([7, 8, 9, 10]);
    expect(tail).toMatchObject({ hasMore: true, hasNewer: false });
  });

  it("takes the rows after an anchor, oldest first", () => {
    const { timeline, conv } = conversation();
    fill(timeline, conv.id, 10);
    const after = timeline.history(conv.id, { kind: "after", seq: 3 }, 4);
    expect(after.messages.map((m) => m.seq)).toEqual([4, 5, 6, 7]);
    expect(after).toMatchObject({ hasMore: true, hasNewer: true });
  });

  it("sets hasMore and hasNewer at the exact ends of the timeline, for every anchor", () => {
    const { timeline, conv } = conversation();
    fill(timeline, conv.id, 10);
    const cases: {
      anchor: HistoryAnchor;
      limit: number;
      seqs: number[];
      hasMore: boolean;
      hasNewer: boolean;
    }[] = [
      {
        anchor: { kind: "newest" },
        limit: 10,
        seqs: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
        hasMore: false,
        hasNewer: false,
      },
      {
        anchor: { kind: "newest" },
        limit: 9,
        seqs: [2, 3, 4, 5, 6, 7, 8, 9, 10],
        hasMore: true,
        hasNewer: false,
      },
      {
        anchor: { kind: "before", seq: 4 },
        limit: 3,
        seqs: [1, 2, 3],
        hasMore: false,
        hasNewer: true,
      },
      {
        anchor: { kind: "before", seq: 5 },
        limit: 3,
        seqs: [2, 3, 4],
        hasMore: true,
        hasNewer: true,
      },
      {
        anchor: { kind: "before", seq: 11 },
        limit: 10,
        seqs: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
        hasMore: false,
        hasNewer: false,
      },
      {
        anchor: { kind: "around", seq: 2 },
        limit: 3,
        seqs: [1, 2, 3],
        hasMore: false,
        hasNewer: true,
      },
      {
        anchor: { kind: "around", seq: 9 },
        limit: 3,
        seqs: [8, 9, 10],
        hasMore: true,
        hasNewer: false,
      },
      {
        anchor: { kind: "around", seq: 5 },
        limit: 1,
        seqs: [5],
        hasMore: true,
        hasNewer: true,
      },
      {
        anchor: { kind: "after", seq: 0 },
        limit: 10,
        seqs: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
        hasMore: false,
        hasNewer: false,
      },
      {
        anchor: { kind: "after", seq: 7 },
        limit: 3,
        seqs: [8, 9, 10],
        hasMore: true,
        hasNewer: false,
      },
      {
        anchor: { kind: "after", seq: 6 },
        limit: 3,
        seqs: [7, 8, 9],
        hasMore: true,
        hasNewer: true,
      },
    ];
    for (const { anchor, limit, seqs, hasMore, hasNewer } of cases) {
      const page = timeline.history(conv.id, anchor, limit);
      expect(page.messages.map((m) => m.seq)).toEqual(seqs);
      expect(page).toMatchObject({ hasMore, hasNewer });
    }
  });

  it("leaves held rows out of the page, its counts and its flags, and returns them as held", () => {
    const { timeline, conv } = conversation();
    fill(timeline, conv.id, 12, [4, 7]);
    const page = timeline.history(conv.id, { kind: "around", seq: 9 }, 5);
    expect(page.messages.map((m) => m.seq)).toEqual([6, 8, 9, 10, 11]);
    expect(page).toMatchObject({ hasMore: true, hasNewer: true });
    expect(page.held.map((m) => m.seq)).toEqual([4, 7]);
  });

  it("lets a held row at either end set neither hasMore nor hasNewer", () => {
    const { timeline, conv } = conversation();
    fill(timeline, conv.id, 4, [1, 4]);
    const newest = timeline.history(conv.id, { kind: "newest" }, 2);
    expect(newest.messages.map((m) => m.seq)).toEqual([2, 3]);
    expect(newest).toMatchObject({ hasMore: false, hasNewer: false });
    const after = timeline.history(conv.id, { kind: "after", seq: 1 }, 5);
    expect(after.messages.map((m) => m.seq)).toEqual([2, 3]);
    expect(after).toMatchObject({ hasMore: false, hasNewer: false });
  });

  it("centers on the nearest visible rows when the anchor is held, gone or out of range", () => {
    const { timeline, conv } = conversation();
    fill(timeline, conv.id, 12, [4, 7]);
    const onHeld = timeline.history(conv.id, { kind: "around", seq: 7 }, 5);
    expect(onHeld.messages.map((m) => m.seq)).toEqual([5, 6, 8, 9]);
    expect(onHeld).toMatchObject({ hasMore: true, hasNewer: true });
    const onOtherHeld = timeline.history(
      conv.id,
      { kind: "around", seq: 4 },
      3,
    );
    expect(onOtherHeld.messages.map((m) => m.seq)).toEqual([3, 5]);
    const beyond = timeline.history(conv.id, { kind: "around", seq: 99 }, 5);
    expect(beyond.messages.map((m) => m.seq)).toEqual([11, 12]);
    expect(beyond).toMatchObject({ hasMore: true, hasNewer: false });
    const beforeStart = timeline.history(
      conv.id,
      { kind: "around", seq: 0 },
      5,
    );
    expect(beforeStart.messages.map((m) => m.seq)).toEqual([1, 2]);
    expect(beforeStart).toMatchObject({ hasMore: false, hasNewer: true });
  });

  it("centers on the neighbours of a row that is gone", () => {
    const { db, timeline, conv } = conversation();
    fill(timeline, conv.id, 10);
    db.query("DELETE FROM message WHERE conversation_id = ? AND seq = ?").run(
      conv.id,
      5,
    );
    const page = timeline.history(conv.id, { kind: "around", seq: 5 }, 5);
    expect(page.messages.map((m) => m.seq)).toEqual([3, 4, 6, 7]);
    expect(page).toMatchObject({ hasMore: true, hasNewer: true });
  });

  it("an empty page without an anchor reports neither side, whether the timeline is empty or all held", () => {
    const { timeline, conv } = conversation();
    expect(timeline.history(conv.id, { kind: "newest" }, 3)).toMatchObject({
      messages: [],
      hasMore: false,
      hasNewer: false,
    });
    fill(timeline, conv.id, 3, [1, 2, 3]);
    expect(timeline.history(conv.id, { kind: "newest" }, 3)).toMatchObject({
      messages: [],
      hasMore: false,
      hasNewer: false,
    });
  });

  it("an empty page from beforeSeq reports hasNewer when a visible row is at or after the anchor", () => {
    const { timeline, conv } = conversation();
    fill(timeline, conv.id, 10);
    expect(
      timeline.history(conv.id, { kind: "before", seq: 1 }, 3),
    ).toMatchObject({
      messages: [],
      hasMore: false,
      hasNewer: true,
    });
    const empty = conversation();
    expect(
      empty.timeline.history(empty.conv.id, { kind: "before", seq: 5 }, 3),
    ).toMatchObject({ messages: [], hasMore: false, hasNewer: false });
  });

  it("an empty page from afterSeq reports hasMore when a visible row is at or before the anchor", () => {
    const { timeline, conv } = conversation();
    fill(timeline, conv.id, 10);
    expect(
      timeline.history(conv.id, { kind: "after", seq: 10 }, 3),
    ).toMatchObject({
      messages: [],
      hasMore: true,
      hasNewer: false,
    });
    const held = conversation();
    fill(held.timeline, held.conv.id, 5, [1, 2, 3, 4, 5]);
    expect(
      held.timeline.history(held.conv.id, { kind: "after", seq: 3 }, 3),
    ).toMatchObject({ messages: [], hasMore: false, hasNewer: false });
  });

  it("an empty page from beforeSeq reports hasNewer when the anchor is the only visible row", () => {
    const { timeline, conv } = conversation();
    fill(timeline, conv.id, 5, [1, 2, 3, 4]);
    expect(
      timeline.history(conv.id, { kind: "before", seq: 5 }, 3),
    ).toMatchObject({ messages: [], hasMore: false, hasNewer: true });
  });

  it("an empty page from afterSeq reports hasMore when the anchor is the only visible row", () => {
    const { timeline, conv } = conversation();
    fill(timeline, conv.id, 5, [1, 2, 3, 4]);
    expect(
      timeline.history(conv.id, { kind: "after", seq: 5 }, 3),
    ).toMatchObject({ messages: [], hasMore: true, hasNewer: false });
  });

  it("an empty page from aroundSeq reports rows on each side of the anchor", () => {
    const { timeline, conv } = conversation();
    fill(timeline, conv.id, 10, [5]);
    expect(
      timeline.history(conv.id, { kind: "around", seq: 5 }, 1),
    ).toMatchObject({
      messages: [],
      hasMore: true,
      hasNewer: true,
    });
    const tail = conversation();
    fill(tail.timeline, tail.conv.id, 10, [10]);
    expect(
      tail.timeline.history(tail.conv.id, { kind: "around", seq: 10 }, 2),
    ).toMatchObject({ messages: [], hasMore: true, hasNewer: false });
    const head = conversation();
    fill(head.timeline, head.conv.id, 5, [1]);
    expect(
      head.timeline.history(head.conv.id, { kind: "around", seq: 1 }, 1),
    ).toMatchObject({ messages: [], hasMore: false, hasNewer: true });
  });

  it("keeps page and window as they were, with held rows around", () => {
    const { timeline, conv } = conversation();
    fill(timeline, conv.id, 12, [4, 7]);
    const before = timeline.page(conv.id, 9, 4);
    expect(before.messages.map((m) => m.seq)).toEqual([3, 5, 6, 8]);
    expect(before).toMatchObject({ hasMore: true });
    expect(before.held.map((m) => m.seq)).toEqual([4, 7]);
    const newest = timeline.window(conv.id, 4);
    expect(newest.messages.map((m) => m.seq)).toEqual([9, 10, 11, 12]);
    expect(newest).toMatchObject({ hasMore: true });
    expect(newest.held.map((m) => m.seq)).toEqual([4, 7]);
  });

  it("counts mentions under a root, in one conversation", () => {
    const { timeline, conv, conversations, project, ada } = conversation();
    const other = conversations.create({
      projectId: project.id,
      kind: "group",
      name: "o",
      agentIds: [],
    });
    const mention = (conversationId: string, root: string) =>
      timeline.append({
        conversationId,
        kind: "mention",
        author: "agent",
        agentId: ada.id,
        rootMessageId: root,
      });
    mention(conv.id, "r1");
    mention(conv.id, "r1");
    mention(conv.id, "r2");
    mention(other.id, "r1");
    timeline.append({
      conversationId: conv.id,
      kind: "message",
      author: "agent",
      rootMessageId: "r1",
    });
    expect(timeline.countMentions(conv.id, "r1")).toBe(2);
    expect(timeline.countMentions(conv.id, "r2")).toBe(1);
    expect(timeline.countMentions(conv.id, "none")).toBe(0);
  });

  it("digests what a list shows: unread agent rows that ended, and the last thing said", () => {
    const { timeline, conv, ada } = conversation();
    expect(timeline.digest(conv.id, 0)).toEqual({
      unread: 0,
      preview: "",
      lastMessageAt: null,
    });
    const user = timeline.append({
      conversationId: conv.id,
      kind: "message",
      author: "user",
      text: "hello  there\nfriend",
    });
    const reply = timeline.queueReply(conv.id, ada.id, user);
    // Nothing to read yet: the reply is only a place.
    expect(timeline.digest(conv.id, 0).unread).toBe(0);
    timeline.finish(reply.id, { status: "done", text: "  a long\nanswer " });
    timeline.system(conv.id, "Bob is now the steward.", { event: "steward" });
    const digest = timeline.digest(conv.id, 0);
    // The system row is neither unread nor the preview; whitespace is one line's worth.
    expect(digest).toMatchObject({ unread: 1, preview: "a long answer" });
    expect(digest.lastMessageAt).toBeGreaterThan(0);
    expect(timeline.digest(conv.id, 2).unread).toBe(0);
  });

  it("says where each agent stands, and the busier state wins", () => {
    const { timeline, agents, conv, conversations } = conversation();
    const bob = agents.create({ name: "Bob" });
    conversations.addParticipant(conv.id, bob.id);
    const user = timeline.append({
      conversationId: conv.id,
      kind: "message",
      author: "user",
      text: "hi",
    });
    const a = timeline.queueReply(conv.id, "ada", user);
    const b1 = timeline.queueReply(conv.id, bob.id, user);
    const b2 = timeline.queueReply(conv.id, bob.id, user);
    timeline.transition(b1.id, ["queued"], "working");
    expect(timeline.memberActivity(conv.id).get(bob.id)).toEqual({
      status: "working",
      activeReplyId: b1.id,
    });
    timeline.transition(b2.id, ["queued"], "working");
    timeline.transition(b2.id, ["working"], "waiting_for_input");
    expect(timeline.memberActivity(conv.id).get("ada")).toEqual({
      status: "queued",
    });
    expect(timeline.memberActivity(conv.id).get(bob.id)).toEqual({
      status: "waiting_for_input",
    });
    expect(timeline.agentStatuses().get(bob.id)).toBe("waiting_for_input");
    // Waiting its turn is not working.
    expect(timeline.agentStatuses().has("ada")).toBe(false);
    timeline.transition(a.id, ["queued"], "working");
    timeline.transition(a.id, ["working"], "stopping");
    expect(timeline.agentStatuses().get("ada")).toBe("working");
    expect(timeline.memberActivity(conv.id).get("ada")).toEqual({
      status: "stopping",
    });
    timeline.finish(b1.id, { status: "done", text: "finished" });
    expect(timeline.memberActivity(conv.id).get(bob.id)).toEqual({
      status: "waiting_for_input",
      activeReplyId: b2.id,
    });
    timeline.finish(b2.id, { status: "done", text: "finished" });
    expect(timeline.memberActivity(conv.id).has(bob.id)).toBe(false);
  });

  it("a reply outlives its agent, which leaves the conversation", () => {
    const { timeline, agents, conversations, ada, conv } = conversation();
    const user = timeline.append({
      conversationId: conv.id,
      kind: "message",
      author: "user",
      text: "hi",
    });
    const reply = timeline.queueReply(conv.id, ada.id, user);
    agents.remove(ada.id);
    expect(timeline.get(reply.id)?.agentId).toBe(ada.id);
    expect(conversations.participants(conv.id)).toEqual([]);
  });
});

describe("conversations", () => {
  it("keep their members in the order they came, and take each once", () => {
    const { conversations, agents, project } = stores();
    const [a, b, c] = ["A", "B", "C"].map((name) => agents.create({ name }));
    const conv = conversations.create({
      projectId: project.id,
      kind: "group",
      name: "c",
      agentIds: [c!.id, a!.id],
    });
    expect(conversations.addParticipant(conv.id, b!.id)).toBe(true);
    expect(conversations.addParticipant(conv.id, b!.id)).toBe(false);
    expect(conversations.participants(conv.id).map((p) => p.agentId)).toEqual([
      c!.id,
      a!.id,
      b!.id,
    ]);
    expect(conversations.removeParticipant(conv.id, a!.id)).toBe(true);
    expect(conversations.removeParticipant(conv.id, a!.id)).toBe(false);
  });

  it("move a member's mark only forward", () => {
    const { conversations, agents, project } = stores();
    const a = agents.create({ name: "A" });
    const conv = conversations.create({
      projectId: project.id,
      kind: "group",
      name: "c",
      agentIds: [a.id],
    });
    conversations.setSeen(conv.id, a.id, 5);
    conversations.setSeen(conv.id, a.id, 3);
    expect(conversations.participant(conv.id, a.id)?.lastSeq).toBe(5);
    conversations.setSession(conv.id, a.id, "eta-1", project.machineId);
    expect(conversations.participant(conv.id, a.id)).toMatchObject({
      sessionId: "eta-1",
      machineId: project.machineId,
      lastSeq: 5,
    });
  });

  it("clear their own steward when the steward is deleted", () => {
    const { conversations, agents, project } = stores();
    const a = agents.create({ name: "A" });
    const conv = conversations.create({
      projectId: project.id,
      kind: "group",
      name: "c",
      agentIds: [],
    });
    expect(conversations.setSteward(conv.id, a.id)?.stewardId).toBe(a.id);
    agents.remove(a.id);
    expect(conversations.get(conv.id)?.stewardId).toBeNull();
  });
});
