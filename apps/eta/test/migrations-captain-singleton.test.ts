/**
 * Migration 0086 (`captain-singleton-and-requests`): enforces the singleton global Captain
 * invariant across existing databases without losing any historical messages, tasks, artifacts,
 * attachments, or assignments, and creates the `coordination_request` return-ticket ledger.
 */
import { Buffer } from "node:buffer";
import { mkdirSync } from "node:fs";
import { hostname } from "node:os";
import { describe, expect, it } from "vitest";
import { agentHome, AgentStore } from "../src/agents/store";
import { ChannelStore } from "../src/channels/store";
import { ConversationStore } from "../src/conversations/store";
import { Timeline } from "../src/conversations/timeline";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";
import { MachineStore } from "../src/machines/store";
import { ProjectStore } from "../src/projects/store";
import { tempDir } from "./support/host";
import { say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const MIGRATION = "0086-captain-singleton-and-requests";

async function seedPre0086() {
  const dataDir = await tempDir();
  const db = openDatabase(databasePath(dataDir));
  applyMigrations(
    db,
    loadMigrations().filter((migration) => migration.id < MIGRATION),
  );

  const machines = new MachineStore(db);
  const primary = machines.ensurePrimary({
    name: hostname(),
    home: dataDir,
    os: process.platform,
  });
  const agents = new AgentStore(db);
  const projects = new ProjectStore(db);
  const conversations = new ConversationStore(db);
  const timeline = new Timeline(db);
  const channels = new ChannelStore(db, Buffer.alloc(32, 7));

  const withHome = (name: string, systemRole?: "captain") => {
    const agent = agents.create({
      name,
      model: "fake:fake-model",
      systemRole: systemRole ?? null,
    });
    mkdirSync(agentHome(dataDir, agent.id), { recursive: true });
    const home = projects.create({
      machineId: primary.id,
      path: agentHome(dataDir, agent.id),
      name,
      kind: "agent_home",
      ownerAgentId: agent.id,
    });
    return { agent, home };
  };

  const captain = withHome("Captain", "captain");
  const ada = withHome("Ada");
  const bob = withHome("Bob");

  // Shared project for groups.
  const projectDir = `${dataDir}/repo`;
  mkdirSync(projectDir, { recursive: true });
  const project = projects.create({
    machineId: primary.id,
    path: projectDir,
    name: "Repo",
  });

  // (f) Captain's singleton global conversation.
  const captainGlobal = conversations.create({
    projectId: captain.home.id,
    kind: "captain",
    name: "Captain",
    agentIds: [captain.agent.id],
    stewardId: captain.agent.id,
  });
  const globalSessionId = conversations.participant(
    captainGlobal.id,
    captain.agent.id,
  )!.sessionId;

  // (a) Multi-member group with split-brain Captain participant + session_id.
  const splitGroup = conversations.create({
    projectId: project.id,
    kind: "group",
    name: "Split Brain",
    agentIds: [ada.agent.id, bob.agent.id, captain.agent.id],
    stewardId: ada.agent.id,
  });
  const splitCaptainSession = conversations.participant(
    splitGroup.id,
    captain.agent.id,
  )!.sessionId;

  // (b) Multi-member group where Captain held steward_id.
  const stewardGroup = conversations.create({
    projectId: project.id,
    kind: "group",
    name: "Captain Steward",
    agentIds: [captain.agent.id, bob.agent.id, ada.agent.id],
    stewardId: captain.agent.id,
  });

  // (c) Captain-only group bound to an IM channel with historical rows.
  const soloGroup = conversations.create({
    projectId: captain.home.id,
    kind: "group",
    name: "Telegram · Solo",
    agentIds: [captain.agent.id],
    stewardId: captain.agent.id,
  });
  const soloChannel = channels.create({
    platform: "telegram",
    name: "Solo Bot",
    token: "123456:ABCDEF",
    allowedSenders: ["42"],
    senderNames: {},
    target: { kind: "group", id: soloGroup.id },
    language: "en",
    mirror: false,
    guilds: false,
    enabled: false,
  });
  timeline.append({
    id: "solo-msg-1",
    conversationId: soloGroup.id,
    kind: "message",
    author: "user",
    agentId: null,
    text: "historic solo message",
    mentions: [],
    rootMessageId: "solo-msg-1",
    data: {},
  });
  db.query(
    `INSERT INTO task (id, title, conversation_id, created_at, updated_at)
     VALUES ('solo-task', 'historic solo task', ?, 1, 1)`,
  ).run(soloGroup.id);
  db.query(
    `INSERT INTO artifact (id, title, conversation_id, created_at, updated_at)
     VALUES ('solo-art', 'historic solo artifact', ?, 1, 1)`,
  ).run(soloGroup.id);
  db.query(
    `INSERT INTO attachment (id, conversation_id, message_id, name, content_type, size, created_at)
     VALUES ('solo-att', ?, 'solo-msg-1', 'memo.txt', 'text/plain', 4, 1)`,
  ).run(soloGroup.id);

  // (d) In-flight Captain replies, pending group interaction, and active group watch
  // alongside non-Captain rows and a task-owned interaction/watch that must stay untouched.
  for (const [id, status] of [
    ["cap-queued", "queued"],
    ["cap-working", "working"],
    ["cap-waiting", "waiting_for_input"],
    ["cap-stopping", "stopping"],
  ] as const) {
    timeline.append({
      id,
      conversationId: splitGroup.id,
      kind: "message",
      author: "agent",
      agentId: captain.agent.id,
      text: `captain ${status}`,
      status,
      mentions: [],
      rootMessageId: id,
      data: {},
    });
  }
  timeline.append({
    id: "ada-working",
    conversationId: splitGroup.id,
    kind: "message",
    author: "agent",
    agentId: ada.agent.id,
    text: "ada working",
    status: "working",
    mentions: [],
    rootMessageId: "ada-working",
    data: {},
  });

  // (e) Historical Captain-authored and Captain-agent messages plus captain_assignment.
  timeline.append({
    id: "hist-captain-msg",
    conversationId: splitGroup.id,
    kind: "message",
    author: "captain",
    agentId: captain.agent.id,
    text: "historical captain directive",
    status: "done",
    mentions: [ada.agent.id],
    rootMessageId: "hist-captain-msg",
    data: {},
  });
  timeline.append({
    id: "hist-captain-reply",
    conversationId: splitGroup.id,
    kind: "message",
    author: "agent",
    agentId: captain.agent.id,
    text: "historical captain reply",
    status: "done",
    mentions: [],
    rootMessageId: "hist-captain-reply",
    data: {},
  });
  db.query(
    `INSERT INTO captain_assignment (id, conversation_id, message_id, root_message_id, captain_agent_id, round, status, created_at, updated_at)
     VALUES ('hist-asg', ?, 'hist-captain-msg', 'hist-captain-msg', ?, 1, 'completed', 1, 1)`,
  ).run(splitGroup.id, captain.agent.id);

  // Interactions: Captain group (expire), Ada group (keep), Captain task (keep).
  db.query(
    `INSERT INTO interaction (id, session_id, question_id, agent_id, conversation_id, task_id, prompt, options, multi, status, revision, created_at, updated_at)
     VALUES
       ('int-cap-group', ?, 'q1', ?, ?, NULL, 'cap group?', '[]', 0, 'pending', 1, 1, 1),
       ('int-ada-group', 's-ada', 'q2', ?, ?, NULL, 'ada group?', '[]', 0, 'pending', 1, 1, 1),
       ('int-cap-task', 's-task', 'q3', ?, ?, 'solo-task', 'cap task?', '[]', 0, 'pending', 1, 1, 1)`,
  ).run(
    splitCaptainSession ?? "s-cap-split",
    captain.agent.id,
    splitGroup.id,
    ada.agent.id,
    splitGroup.id,
    captain.agent.id,
    splitGroup.id,
  );

  // Watches: Captain group (cancel + finished_at), Ada group (keep), Captain task (keep).
  db.query(
    `INSERT INTO task_watch (id, owner_kind, owner_id, task_id, agent_id, mode, status, summary, spec_json, current_state, next_check_at, expires_at, created_at, updated_at, finished_at)
     VALUES
       ('w-cap-group', 'conversation', ?, NULL, ?, 'event', 'active', 'cap watch', '{}', 'watching', 1, 9999999999999, 1, 1, NULL),
       ('w-ada-group', 'conversation', ?, NULL, ?, 'event', 'active', 'ada watch', '{}', 'watching', 1, 9999999999999, 1, 1, NULL),
       ('w-cap-task', 'task', 'solo-task', 'solo-task', ?, 'event', 'active', 'task watch', '{}', 'watching', 1, 9999999999999, 1, 1, NULL)`,
  ).run(
    splitGroup.id,
    captain.agent.id,
    splitGroup.id,
    ada.agent.id,
    captain.agent.id,
  );

  db.close();
  return {
    dataDir,
    captainId: captain.agent.id,
    adaId: ada.agent.id,
    bobId: bob.agent.id,
    captainGlobalId: captainGlobal.id,
    globalSessionId,
    splitGroupId: splitGroup.id,
    stewardGroupId: stewardGroup.id,
    soloGroupId: soloGroup.id,
    soloChannelId: soloChannel.id,
  };
}

describe("0086-captain-singleton-and-requests migration", () => {
  it("evicts Captain from groups, rebinds solo channels, settles in-flight work, and preserves history across host boot", async () => {
    const seeded = await seedPre0086();

    // First verify raw migration state before host boot settles orphaned non-Captain replies/watches.
    const migratedDb = openDatabase(databasePath(seeded.dataDir));
    applyMigrations(migratedDb, loadMigrations());
    expect(
      migratedDb
        .query<{ id: string; status: string }, []>(
          "SELECT id, status FROM message WHERE id IN ('cap-queued', 'cap-working', 'cap-waiting', 'cap-stopping', 'ada-working') ORDER BY id",
        )
        .all(),
    ).toEqual([
      { id: "ada-working", status: "working" },
      { id: "cap-queued", status: "stopped" },
      { id: "cap-stopping", status: "stopped" },
      { id: "cap-waiting", status: "stopped" },
      { id: "cap-working", status: "stopped" },
    ]);
    expect(
      migratedDb
        .query<{ id: string; status: string }, []>(
          "SELECT id, status FROM interaction ORDER BY id",
        )
        .all(),
    ).toEqual([
      { id: "int-ada-group", status: "pending" },
      { id: "int-cap-group", status: "expired" },
      { id: "int-cap-task", status: "pending" },
    ]);
    const rawWatches = migratedDb
      .query<{ id: string; status: string; finished_at: number | null }, []>(
        "SELECT id, status, finished_at FROM task_watch ORDER BY id",
      )
      .all();
    expect(rawWatches[0]).toEqual({
      id: "w-ada-group",
      status: "active",
      finished_at: null,
    });
    expect(rawWatches[1]!.id).toBe("w-cap-group");
    expect(rawWatches[1]!.status).toBe("cancelled");
    expect(rawWatches[1]!.finished_at).not.toBeNull();
    expect(rawWatches[2]).toEqual({
      id: "w-cap-task",
      status: "active",
      finished_at: null,
    });
    migratedDb.close();

    const { models } = scriptedModels((req) => say(`${req.agent} ok`));
    const w = await world({
      dataDir: seeded.dataDir,
      captain: true,
      tasks: { runs: false },
      models,
    });
    const db = w.host.db;

    // (a) No Captain participant remains in any group conversation.
    const captainInGroups = db
      .query<{ n: number }, [string]>(
        `SELECT COUNT(*) AS n
           FROM participant p
           JOIN conversation c ON c.id = p.conversation_id
          WHERE c.kind = 'group' AND p.agent_id = ?`,
      )
      .get(seeded.captainId)!.n;
    expect(captainInGroups).toBe(0);

    // (b) Steward reassigned to earliest remaining non-Captain member (Bob).
    const stewardRow = db
      .query<{ steward_id: string | null }, [string]>(
        "SELECT steward_id FROM conversation WHERE id = ?",
      )
      .get(seeded.stewardGroupId)!;
    expect(stewardRow.steward_id).toBe(seeded.bobId);

    // (c) Solo group channel rebound to captain, group archived, historical rows intact.
    const channelRow = db
      .query<{ target_kind: string; target_group_id: string | null }, [string]>(
        "SELECT target_kind, target_group_id FROM channel WHERE id = ?",
      )
      .get(seeded.soloChannelId)!;
    expect(channelRow).toEqual({
      target_kind: "captain",
      target_group_id: null,
    });
    const soloRow = db
      .query<{ archived: number; steward_id: string | null }, [string]>(
        "SELECT archived, steward_id FROM conversation WHERE id = ?",
      )
      .get(seeded.soloGroupId)!;
    expect(soloRow).toEqual({ archived: 1, steward_id: null });
    expect(
      db
        .query<{ n: number }, [string]>(
          "SELECT COUNT(*) AS n FROM message WHERE conversation_id = ?",
        )
        .get(seeded.soloGroupId)!.n,
    ).toBe(1);
    expect(
      db
        .query<{ n: number }, []>(
          "SELECT COUNT(*) AS n FROM task WHERE id = 'solo-task'",
        )
        .get()!.n,
    ).toBe(1);
    expect(
      db
        .query<{ n: number }, []>(
          "SELECT COUNT(*) AS n FROM artifact WHERE id = 'solo-art'",
        )
        .get()!.n,
    ).toBe(1);
    expect(
      db
        .query<{ n: number }, []>(
          "SELECT COUNT(*) AS n FROM attachment WHERE id = 'solo-att'",
        )
        .get()!.n,
    ).toBe(1);

    // (d) In-flight Captain replies stay settled after host boot (host boot settles orphaned ada-working to failed).
    const statuses = db
      .query<{ id: string; status: string }, []>(
        "SELECT id, status FROM message WHERE id IN ('cap-queued', 'cap-working', 'cap-waiting', 'cap-stopping') ORDER BY id",
      )
      .all();
    expect(statuses).toEqual([
      { id: "cap-queued", status: "stopped" },
      { id: "cap-stopping", status: "stopped" },
      { id: "cap-waiting", status: "stopped" },
      { id: "cap-working", status: "stopped" },
    ]);

    // Pending Captain group interaction remains expired (host boot expires all unparked pending interactions).
    expect(
      db
        .query<{ status: string }, []>(
          "SELECT status FROM interaction WHERE id = 'int-cap-group'",
        )
        .get()!.status,
    ).toBe("expired");

    // Active Captain group watch remains cancelled with non-null finished_at post-boot.
    const capGroupWatch = db
      .query<{ status: string; finished_at: number | null }, []>(
        "SELECT status, finished_at FROM task_watch WHERE id = 'w-cap-group'",
      )
      .get()!;
    expect(capGroupWatch.status).toBe("cancelled");
    expect(capGroupWatch.finished_at).not.toBeNull();

    // (e) Historical Captain messages and assignments intact.
    expect(
      db
        .query<{ id: string; text: string }, []>(
          "SELECT id, text FROM message WHERE id IN ('hist-captain-msg', 'hist-captain-reply') ORDER BY id",
        )
        .all(),
    ).toEqual([
      { id: "hist-captain-msg", text: "historical captain directive" },
      { id: "hist-captain-reply", text: "historical captain reply" },
    ]);
    expect(
      db
        .query<{ id: string; request_id: string | null }, []>(
          "SELECT id, request_id FROM captain_assignment WHERE id = 'hist-asg'",
        )
        .get(),
    ).toEqual({ id: "hist-asg", request_id: null });

    // (f) Captain's singleton kind = 'captain' conversation & session_id preserved untouched.
    const globalPart = db
      .query<{ session_id: string }, [string, string]>(
        "SELECT session_id FROM participant WHERE conversation_id = ? AND agent_id = ?",
      )
      .get(seeded.captainGlobalId, seeded.captainId)!;
    expect(globalPart.session_id).toBe(seeded.globalSessionId);

    // New coordination_request table exists with dual-mode columns and works cleanly.
    expect(
      db
        .query<{ n: number }, []>(
          "SELECT COUNT(*) AS n FROM coordination_request",
        )
        .get()!.n,
    ).toBe(0);
    const reqCols = db
      .query<{ name: string }, []>("PRAGMA table_info(coordination_request)")
      .all()
      .map((c) => c.name);
    expect(reqCols).toEqual(
      expect.arrayContaining([
        "mode",
        "to_conversation_id",
        "to_agent_id",
        "resolved_by_agent_id",
      ]),
    );
    expect(
      db
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'captain_request'",
        )
        .get(),
    ).toBeNull();
  });
});
