/**
 * Usage: every generation a session makes is counted with the agent and conversation it was made
 * for, the sums are reads of those rows, and nothing older than thirty days is kept.
 */
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type {
  AgentUsage,
  UsageQueryResult,
  UsageSections,
  UsageSubscriptionsResult,
} from "@eta/client-contracts";
import type { UsageEntry } from "../src/usage/store";
import type { World } from "./support/world";
import { USAGE_WINDOWS } from "@eta/client-contracts";
import { describe, expect, it } from "xmas:test";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { UsageStore } from "../src/usage/store";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

/** A settled answer with a bill: the tokens, the cost, and who answered. */
function billed(
  message: AssistantMessage,
  bill: {
    input?: number;
    output?: number;
    cacheRead?: number;
    cacheWrite?: number;
    reasoning?: number;
    cost?: number;
    provider?: string;
    model?: string;
  } = {},
): AssistantMessage {
  const input = bill.input ?? 0;
  const output = bill.output ?? 0;
  const cacheRead = bill.cacheRead ?? 0;
  const cacheWrite = bill.cacheWrite ?? 0;
  return {
    ...message,
    provider: bill.provider ?? "acme",
    model: bill.model ?? "m1",
    usage: {
      input,
      output,
      cacheRead,
      cacheWrite,
      ...(bill.reasoning === undefined ? {} : { reasoning: bill.reasoning }),
      totalTokens: input + output + cacheRead + cacheWrite,
      cost: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        total: bill.cost ?? 0,
      },
    },
  };
}

async function ada(w: World, name = "Ada") {
  const agent = await w.agent(name);
  const project = await w.project();
  const group = await w.group(project.id, [agent.id]);
  await w.watch(group.id);
  return { agent, project, group };
}

/** What a client that subscribes to `usage` holds. */
const sections = (w: World): Partial<UsageSections> => ({
  agents: w.client.section<AgentUsage[]>("usage", "agents"),
  models: w.client.section<UsageSections["models"]>("usage", "models"),
  days: w.client.section<UsageSections["days"]>("usage", "days"),
});

const rows = (w: World) =>
  w.host.db.query("SELECT * FROM usage ORDER BY id").all() as Record<
    string,
    unknown
  >[];

const today = () => new Date().toISOString().slice(0, 10);

describe("the usage target", () => {
  it("is on the pipe, empty at first", async () => {
    const w = await world();
    const hello = await w.client.hello();
    expect(hello.mounted.map((plugin) => plugin.name)).toContain("usage");
    w.client.subscribe("usage");
    await until(() => sections(w).agents !== undefined);
    expect(sections(w)).toEqual({ agents: [], models: [], days: [] });
  });
});

describe("generations made for an agent", () => {
  it("are recorded with its agent, conversation and session, and summed", async () => {
    const { models } = scriptedModels((request) =>
      request.lastRole === "toolResult"
        ? billed(say("done"), {
            input: 200,
            output: 30,
            cacheRead: 100,
            cost: 0.02,
          })
        : billed(call("conversation_info", {}), {
            input: 100,
            output: 20,
            cacheWrite: 5,
            reasoning: 7,
            cost: 0.0125,
          }),
    );
    const w = await world({ models });
    const { agent, group } = await ada(w);
    w.client.subscribe("usage");
    const sent = await w.send(group.id, "hello");
    await w.settled(group.id, sent.replies[0]!.id);

    // Two generations: the one that asked for a tool, and the one that answered.
    expect(rows(w)).toMatchObject([
      {
        agent_id: agent.id,
        conversation_id: group.id,
        provider: "acme",
        model: "m1",
        input: 100,
        output: 20,
        cache_write: 5,
        reasoning: 7,
        total: 125,
        cost: 0.0125,
        status: "ok",
        error: null,
      },
      { input: 200, output: 30, cache_read: 100, total: 330, status: "ok" },
    ]);
    const sessionId = rows(w)[0]!.session_id;
    expect(rows(w)[1]!.session_id).toBe(sessionId);

    const totals = {
      requests: 2,
      failed: 0,
      input: 300,
      output: 50,
      cacheRead: 100,
      cacheWrite: 5,
      reasoning: 7,
      total: 455,
      cost: 0.0325,
    };
    // The sums follow the rows by a paced push: wait for the last generation to be in them.
    await until(() => sections(w).days?.[0]?.requests === 2);
    const [usage] = sections(w).agents!;
    expect(usage).toMatchObject({ agentId: agent.id });
    for (const window of USAGE_WINDOWS)
      expect(usage!.windows[window]).toEqual(totals);
    expect(usage!.models).toEqual([
      { provider: "acme", model: "m1", ...totals },
    ]);
    expect(sections(w).models).toEqual(usage!.models);
    expect(sections(w).days).toEqual([{ day: today(), ...totals }]);
  });

  it("are told apart by agent and by model", async () => {
    const { models } = scriptedModels((request) =>
      request.agent === "Ada"
        ? billed(say("a"), { input: 10, output: 1, cost: 0.1 })
        : billed(say("b"), {
            input: 40,
            output: 4,
            cost: 0.4,
            provider: "other",
            model: "m2",
          }),
    );
    const w = await world({ models });
    const one = await ada(w, "Ada");
    const bob = await w.agent("Bob");
    const two = await w.group(one.project.id, [bob.id]);
    await w.watch(two.id);
    w.client.subscribe("usage");
    const first = await w.send(one.group.id, "hi");
    const second = await w.send(two.id, "hi", { mentions: [bob.id] });
    await w.settled(one.group.id, first.replies[0]!.id);
    await w.settled(two.id, second.replies[0]!.id);
    await until(() => sections(w).agents?.length === 2);

    const byAgent = Object.fromEntries(
      sections(w).agents!.map((agent) => [agent.agentId, agent]),
    );
    expect(byAgent[one.agent.id]!.windows["30d"]).toMatchObject({
      requests: 1,
      total: 11,
      cost: 0.1,
    });
    expect(byAgent[bob.id]!.models).toMatchObject([
      { provider: "other", model: "m2", total: 44 },
    ]);
    // The busiest first; the models, all agents together, the same way.
    expect(sections(w).agents!.map((agent) => agent.agentId)).toEqual([
      bob.id,
      one.agent.id,
    ]);
    expect(
      sections(w).models!.map((model) => `${model.provider}:${model.model}`),
    ).toEqual(["other:m2", "acme:m1"]);
    expect(sections(w).days).toMatchObject([
      { requests: 2, total: 55, cost: 0.5 },
    ]);
  });

  it("are still counted after the agent's session was closed and opened again", async () => {
    const { models } = scriptedModels(() => billed(say("ok"), { input: 5 }));
    const w = await world({ models });
    const { agent, group } = await ada(w);
    const first = await w.send(group.id, "one");
    await w.settled(group.id, first.replies[0]!.id);
    // New instructions make the next wake close the session and open it again.
    await w.client.call("agents", "update", {
      agentId: agent.id,
      instructions: "Be brief.",
    });
    const second = await w.send(group.id, "two");
    await w.settled(group.id, second.replies[0]!.id);
    expect(rows(w).map((row) => [row.agent_id, row.input])).toEqual([
      [agent.id, 5],
      [agent.id, 5],
    ]);
  });

  it("count a provider's error, with its words, as a failed request", async () => {
    const { models } = scriptedModels(() => ({
      ...billed(say(""), { provider: "acme", model: "m1" }),
      stopReason: "error",
      errorMessage: "invalid api key",
    }));
    const w = await world({ models });
    const { agent, group } = await ada(w);
    w.client.subscribe("usage");
    const sent = await w.send(group.id, "hello");
    const failed = await w.settled(group.id, sent.replies[0]!.id);
    expect(failed.status).toBe("failed");

    expect(rows(w)).toMatchObject([
      { status: "error", error: "invalid api key", total: 0 },
    ]);
    await until(() => sections(w).agents?.length === 1);
    expect(sections(w).agents![0]).toMatchObject({ agentId: agent.id });
    expect(sections(w).agents![0]!.windows["5h"]).toMatchObject({
      requests: 1,
      failed: 1,
    });
  });

  it("count a generation that was stopped as a request, not as a failure", async () => {
    // What a provider reports when the run's signal fired mid-generation: the tokens already
    // spent are on the bill.
    const { models } = scriptedModels(() => ({
      ...billed(say("half an ans"), { input: 50, output: 3 }),
      stopReason: "aborted",
    }));
    const w = await world({ models });
    const { group } = await ada(w);
    w.client.subscribe("usage");
    const sent = await w.send(group.id, "think forever");
    await w.settled(group.id, sent.replies[0]!.id);
    expect(rows(w)).toMatchObject([
      { status: "aborted", error: null, input: 50, output: 3 },
    ]);
    await until(() => sections(w).agents?.length === 1);
    expect(sections(w).agents![0]!.windows["5h"]).toMatchObject({
      requests: 1,
      failed: 0,
      total: 53,
    });
  });
});

describe("requests that are not a turn's one answer", () => {
  it("count every attempt of a turn that was retried, each with its outcome", async () => {
    const { models } = scriptedModels((request) =>
      request.index === 0
        ? {
            ...billed(say(""), { input: 7 }),
            stopReason: "error",
            errorMessage: "503 service unavailable, overloaded",
          }
        : billed(say("there"), { input: 9, output: 1 }),
    );
    const w = await world({ models });
    const { agent, group } = await ada(w);
    const sent = await w.send(group.id, "hello");
    const done = await w.settled(group.id, sent.replies[0]!.id);
    expect(done.status).toBe("done");
    expect(rows(w)).toMatchObject([
      { agent_id: agent.id, status: "error", error: expect.any(String) },
      { agent_id: agent.id, status: "ok", input: 9, output: 1 },
    ]);
  });
});

describe("generations made for no agent", () => {
  it("are counted under no agent and no conversation", async () => {
    const w = await world();
    w.client.subscribe("usage");
    const created = (await w.client.call("sessions", "create", {})) as {
      session: string;
    };
    await w.client.call("sessions", "prompt", {
      session: created.session,
      text: "hello",
    });
    await until(() => rows(w).length === 1);
    expect(rows(w)[0]).toMatchObject({
      session_id: created.session,
      agent_id: null,
      conversation_id: null,
      provider: "fake",
      model: "fake-model",
      status: "ok",
    });
    await until(() => sections(w).agents?.length === 1);
    expect(sections(w).agents![0]!.agentId).toBeNull();
  });
});

describe("retention", () => {
  const DAY = 24 * 3_600_000;

  it("drops what is older than thirty days when the host starts, and keeps the rest", async () => {
    const dataDir = await tempDir();
    const first = await world({ dataDir });
    const entry = (age: number) =>
      first.host.db
        .query(
          `INSERT INTO usage (at, session_id, provider, model, total, status)
           VALUES (?, 's', 'p', 'm', 1, 'ok')`,
        )
        .run(Date.now() - age);
    entry(31 * DAY);
    entry(29 * DAY);
    entry(0);
    const copy = await tempDir();
    first.host.db.exec(`VACUUM INTO '${copy}/eta.sqlite'`);

    const restarted = await world({ dataDir: copy });
    const kept = restarted.host.db
      .query<{ at: number }, []>("SELECT at FROM usage ORDER BY at")
      .all()
      .map((row) => Date.now() - row.at);
    expect(kept).toHaveLength(2);
    expect(kept[0]).toBeGreaterThan(28 * DAY);
    expect(kept[1]).toBeLessThan(DAY);
  });
});

describe("the sums", () => {
  const NOW = Date.UTC(2026, 9, 18, 12, 0, 0);
  const HOUR = 3_600_000;

  function open(clock: { now: number } = { now: NOW }) {
    const db = openDatabase(":memory:");
    applyMigrations(db, loadMigrations());
    return { db, store: new UsageStore(db, () => clock.now), clock };
  }

  const entry = (at: number, extra: Partial<UsageEntry> = {}): UsageEntry => ({
    at,
    sessionId: "s1",
    agentId: "a1",
    routineId: null,
    conversationId: "c1",
    provider: "p",
    model: "m",
    input: 10,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    total: 10,
    cost: 0.1,
    status: "ok",
    error: null,
    ...extra,
  });

  it("cut each window from now", () => {
    const { store } = open();
    store.record(entry(NOW - 1 * HOUR));
    store.record(entry(NOW - 6 * HOUR));
    store.record(entry(NOW - 25 * HOUR));
    store.record(entry(NOW - 8 * 24 * HOUR));
    store.record(entry(NOW - 31 * 24 * HOUR));
    const [agent] = store.agents();
    expect(
      USAGE_WINDOWS.map((window) => agent!.windows[window].requests),
    ).toEqual([1, 2, 3, 4]);
    expect(agent!.windows["30d"].cost).toBeCloseTo(0.4);
  });

  it("keep sessions with no agent together, and rank agents by their month", () => {
    const { store } = open();
    store.record(entry(NOW, { agentId: null, sessionId: "bare-1" }));
    store.record(entry(NOW, { agentId: null, sessionId: "bare-2", total: 5 }));
    store.record(entry(NOW, { agentId: "a1", total: 100 }));
    store.record(entry(NOW - 2 * 24 * HOUR, { agentId: "a2", total: 1000 }));
    expect(store.agents().map((agent) => agent.agentId)).toEqual([
      "a2",
      "a1",
      null,
    ]);
    // An agent with nothing lately still has its month, and zeros where it has none.
    const quiet = store.agents()[0]!;
    expect(quiet.windows["24h"]).toMatchObject({ requests: 0, total: 0 });
    expect(quiet.windows["7d"]).toMatchObject({ requests: 1, total: 1000 });
    expect(store.agents()[2]!.windows["5h"]).toMatchObject({
      requests: 2,
      total: 15,
    });
  });

  it("sum each provider over the windows, an external runtime under its own id", () => {
    const { store } = open();
    store.record(entry(NOW - 1 * HOUR, { provider: "claude", total: 40 }));
    store.record(
      entry(NOW - 2 * 24 * HOUR, {
        provider: "claude",
        agentId: null,
        routineId: "r1",
        total: 60,
      }),
    );
    store.record(
      entry(NOW - 8 * 24 * HOUR, { provider: "claude", total: 900 }),
    );
    store.record(entry(NOW - 1 * HOUR, { provider: "p", total: 5 }));
    const [claude, other] = store.providers();
    expect(claude!.provider).toBe("claude");
    // Agents and routines together; the week leaves out what is older.
    expect(claude!.windows["7d"]).toMatchObject({ requests: 2, total: 100 });
    expect(claude!.windows["30d"]).toMatchObject({ requests: 3, total: 1000 });
    expect(other!.windows["7d"]).toMatchObject({ requests: 1, total: 5 });
  });

  it("group days in UTC, oldest first, with none for a quiet day", () => {
    const { store } = open();
    store.record(entry(Date.UTC(2026, 9, 18, 23, 59, 59)));
    store.record(entry(Date.UTC(2026, 9, 17, 0, 0, 1)));
    store.record(entry(Date.UTC(2026, 9, 17, 23, 0, 0)));
    store.record(entry(Date.UTC(2026, 9, 12, 8, 0, 0)));
    expect(store.days().map((day) => [day.day, day.requests])).toEqual([
      ["2026-10-12", 1],
      ["2026-10-17", 2],
      ["2026-10-18", 1],
    ]);
  });

  it("round a sum of costs to the millionth", () => {
    const { store } = open();
    for (const cost of [0.1, 0.2]) store.record(entry(NOW, { cost }));
    expect(store.models()[0]!.cost).toBe(0.3);
  });

  it("prune what is past the retention, and do it again once a day as rows arrive", () => {
    const { db, store, clock } = open();
    store.record(entry(NOW - 29 * 24 * HOUR));
    store.record(entry(NOW - 31 * 24 * HOUR));
    // The first row's insert pruned nothing older than itself; the second arrived inside the day.
    expect(db.query("SELECT COUNT(*) AS n FROM usage").get()).toEqual({ n: 2 });
    expect(store.prune()).toBe(1);
    expect(db.query("SELECT COUNT(*) AS n FROM usage").get()).toEqual({ n: 1 });

    // Two days on, the next record sweeps by itself: both rows are past the month by then.
    store.record(entry(NOW - 29 * 24 * HOUR - 1));
    clock.now += 2 * 24 * HOUR;
    store.record(entry(clock.now));
    expect(db.query("SELECT COUNT(*) AS n FROM usage").get()).toEqual({ n: 1 });
  });

  it("sum a routine's generations apart from every agent's", () => {
    const { store } = open();
    store.record(entry(NOW, { agentId: null, routineId: "r1", total: 7 }));
    store.record(entry(NOW, { agentId: null, routineId: "r1", total: 3 }));
    store.record(entry(NOW, { agentId: null, routineId: "r2", total: 100 }));
    store.record(entry(NOW, { agentId: "a1", total: 1 }));
    expect(
      store.routines().map((r) => [r.routineId, r.windows["5h"].total]),
    ).toEqual([
      ["r2", 100],
      ["r1", 10],
    ]);
    expect(store.routines()[1]!.models).toHaveLength(1);
    expect(store.agents().map((agent) => agent.agentId)).toEqual(["a1"]);
    // The whole picture still has all of it.
    expect(store.models()[0]).toMatchObject({ requests: 4, total: 111 });
  });
});

describe("usage.query", () => {
  const NOW = Date.UTC(2026, 9, 18, 12, 0, 0);
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;

  function open(clock: { now: number } = { now: NOW }) {
    const db = openDatabase(":memory:");
    applyMigrations(db, loadMigrations());
    return { db, store: new UsageStore(db, () => clock.now), clock };
  }

  const entry = (at: number, extra: Partial<UsageEntry> = {}): UsageEntry => ({
    at,
    sessionId: "s1",
    agentId: "a1",
    routineId: null,
    conversationId: "c1",
    provider: "claude",
    model: "claude-opus-4-6",
    input: 100,
    output: 20,
    cacheRead: 50,
    cacheWrite: 10,
    reasoning: 5,
    total: 180,
    cost: 0.1,
    status: "ok",
    error: null,
    ...extra,
  });

  it("cuts all four windows, gates priorTotals to 24h and 7d, and honors boundaries", () => {
    const { store } = open();
    // Inside 5h
    store.record(
      entry(NOW - 2 * HOUR, {
        provider: "claude",
        model: "opus",
        agentId: "a1",
        total: 100,
        cost: 0.2,
      }),
    );
    // Boundary at === NOW - 24h (belongs to current 24h, NOT prior 24h)
    store.record(
      entry(NOW - 24 * HOUR, {
        provider: "codex",
        model: "gpt-5",
        agentId: "a2",
        total: 200,
        cost: 0.3,
        status: "error",
      }),
    );
    // Prior 24h (NOW - 30h, within [NOW - 48h, NOW - 24h))
    store.record(
      entry(NOW - 30 * HOUR, {
        provider: "claude",
        model: "sonnet",
        agentId: null,
        routineId: "r1",
        total: 400,
        cost: 0.5,
      }),
    );
    // Inside 7d, outside 48h (NOW - 4d)
    store.record(
      entry(NOW - 4 * DAY, {
        provider: "codex",
        model: "gpt-5",
        agentId: null,
        routineId: null,
        total: 800,
        cost: 0.7,
      }),
    );
    // Prior 7d (NOW - 10d, within [NOW - 14d, NOW - 7d))
    store.record(
      entry(NOW - 10 * DAY, {
        provider: "claude",
        model: "opus",
        agentId: "a1",
        total: 1600,
        cost: 1.1,
      }),
    );
    // Inside 30d, outside 14d (NOW - 20d)
    store.record(
      entry(NOW - 20 * DAY, {
        provider: "deepseek",
        model: "r1",
        agentId: "a3",
        total: 3200,
        cost: 1.3,
      }),
    );
    // Outside 30d retention
    store.record(
      entry(NOW - 31 * DAY, {
        provider: "deepseek",
        model: "r1",
        total: 9999,
        cost: 9.9,
      }),
    );

    const q5h = store.query({ window: "5h" });
    expect(q5h.priorTotals).toBeNull();
    expect(q5h.totals).toMatchObject({ requests: 1, total: 100, cost: 0.2 });
    expect(q5h.models.map((m) => m.model)).toEqual(["opus"]);

    const q24h = store.query({ window: "24h" });
    expect(q24h.totals).toMatchObject({
      requests: 2,
      failed: 1,
      total: 300,
      cost: 0.5,
    });
    expect(q24h.priorTotals).toMatchObject({
      requests: 1,
      failed: 0,
      total: 400,
      cost: 0.5,
    });
    expect(q24h.providers.map((p) => p.provider)).toEqual(["codex", "claude"]);

    const q7d = store.query({ window: "7d" });
    expect(q7d.totals).toMatchObject({
      requests: 4,
      failed: 1,
      total: 1500,
      cost: 1.7,
    });
    expect(q7d.priorTotals).toMatchObject({
      requests: 1,
      failed: 0,
      total: 1600,
      cost: 1.1,
    });
    expect(q7d.agents.map((a) => [a.agentId, a.total])).toEqual([
      [null, 800],
      ["a2", 200],
      ["a1", 100],
    ]);
    expect(q7d.routines.map((r) => [r.routineId, r.total])).toEqual([
      ["r1", 400],
    ]);

    const q30d = store.query({ window: "30d" });
    expect(q30d.priorTotals).toBeNull();
    expect(q30d.totals).toMatchObject({
      requests: 6,
      failed: 1,
      total: 6300,
      cost: 4.1,
    });
    // `days` returns full 30-day retention oldest first with costByProvider.
    expect(q30d.days).toHaveLength(5);
    expect(q30d.days.map((d) => d.day)).toEqual([
      "2026-09-28",
      "2026-10-08",
      "2026-10-14",
      "2026-10-17",
      "2026-10-18",
    ]);
    expect(q30d.days[4]!.costByProvider).toEqual({ claude: 0.2 });
    expect(q30d.days[3]!.costByProvider).toEqual({ claude: 0.5, codex: 0.3 });
  });

  it("filters totals, priorTotals, days, models, agents, and routines by provider while keeping providers unfiltered", () => {
    const { store } = open();
    store.record(
      entry(NOW - 2 * HOUR, {
        provider: "claude",
        model: "opus",
        agentId: "a1",
        total: 100,
        cost: 0.1,
      }),
    );
    store.record(
      entry(NOW - 3 * HOUR, {
        provider: "codex",
        model: "gpt-5",
        agentId: "a2",
        total: 500,
        cost: 0.4,
      }),
    );
    store.record(
      entry(NOW - 30 * HOUR, {
        provider: "claude",
        model: "sonnet",
        agentId: null,
        routineId: "r1",
        total: 250,
        cost: 0.2,
      }),
    );
    store.record(
      entry(NOW - 30 * HOUR, {
        provider: "codex",
        model: "gpt-5",
        agentId: "a2",
        total: 900,
        cost: 0.8,
      }),
    );

    const filtered = store.query({ window: "24h", provider: "claude" });
    expect(filtered.provider).toBe("claude");
    expect(filtered.totals).toMatchObject({
      requests: 1,
      total: 100,
      cost: 0.1,
    });
    expect(filtered.priorTotals).toMatchObject({
      requests: 1,
      total: 250,
      cost: 0.2,
    });
    expect(filtered.models).toHaveLength(1);
    expect(filtered.models[0]).toMatchObject({
      provider: "claude",
      model: "opus",
    });
    expect(filtered.agents).toHaveLength(1);
    expect(filtered.agents[0]!.agentId).toBe("a1");
    expect(filtered.routines).toEqual([]);
    // Days and costByProvider only carry the selected provider.
    expect(
      filtered.days.every((d) =>
        Object.keys(d.costByProvider).every((p) => p === "claude"),
      ),
    ).toBe(true);
    // Providers list remains unfiltered for the dropdown/switcher.
    expect(filtered.providers.map((p) => p.provider)).toEqual([
      "codex",
      "claude",
    ]);
  });

  it("returns zeroed totals and empty lists for zero-request windows and unknown providers", () => {
    const { store } = open();
    const empty24h = store.query({ window: "24h" });
    expect(empty24h.totals).toEqual({
      requests: 0,
      failed: 0,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
      total: 0,
      cost: 0,
    });
    expect(empty24h.priorTotals).toEqual(empty24h.totals);
    expect(empty24h.days).toEqual([]);
    expect(empty24h.models).toEqual([]);
    expect(empty24h.providers).toEqual([]);
    expect(empty24h.agents).toEqual([]);
    expect(empty24h.routines).toEqual([]);

    expect(store.query({ window: "5h" }).priorTotals).toBeNull();
    expect(store.query({ window: "30d" }).priorTotals).toBeNull();

    store.record(entry(NOW - 2 * HOUR, { provider: "claude" }));
    const missing = store.query({ window: "7d", provider: "unknown" });
    expect(missing.totals.requests).toBe(0);
    expect(missing.priorTotals!.requests).toBe(0);
    expect(missing.models).toEqual([]);
    expect(missing.providers.map((p) => p.provider)).toEqual(["claude"]);
  });

  it("answers usage.query over the wire and rejects invalid windows", async () => {
    const { models } = scriptedModels(() =>
      billed(say("ok"), {
        input: 120,
        output: 30,
        cacheRead: 40,
        cost: 0.015,
        provider: "acme",
        model: "m1",
      }),
    );
    const w = await world({ models });
    const hello = await w.client.hello();
    expect(hello.ops.map((op) => op.name)).toContain("usage.query");

    const { agent, group } = await ada(w);
    const sent = await w.send(group.id, "hello");
    await w.settled(group.id, sent.replies[0]!.id);

    const report = (await w.client.call("usage", "query", {
      window: "7d",
    })) as UsageQueryResult;
    expect(report.window).toBe("7d");
    expect(report.provider).toBeNull();
    expect(report.totals).toMatchObject({
      requests: 1,
      failed: 0,
      input: 120,
      output: 30,
      cacheRead: 40,
      total: 190,
      cost: 0.015,
    });
    expect(report.priorTotals).toMatchObject({ requests: 0, total: 0 });
    expect(report.models).toHaveLength(1);
    expect(report.providers).toHaveLength(1);
    expect(report.agents[0]).toMatchObject({ agentId: agent.id, total: 190 });
    expect(report.days[0]!.costByProvider).toEqual({ acme: 0.015 });

    await expect(
      w.client.call("usage", "query", { window: "1y" }),
    ).rejects.toThrow(/invalid window/);
  });
});

describe("the subscriptions of the CLIs", () => {
  it("hold up no other call while a read waits on a CLI, and come to a follower when read", async () => {
    let release = () => {};
    const answered = new Promise<void>((done) => {
      release = done;
    });
    const w = await world({
      runtimes: {
        open: () => undefined,
        catalog: {
          list: async () => [
            {
              id: "claude",
              label: "Claude Code",
              status: "available",
              models: [],
            },
          ],
          usage: async () => {
            await answered;
            return {
              kind: "available",
              account: "k1",
              rateLimited: false,
              windows: [{ id: "five_hour", label: "5h", usedRatio: 0.4 }],
            };
          },
        },
      } as never,
    });
    w.client.subscribe("usage");
    await until(() => w.client.section("usage", "agents") !== undefined);
    expect(w.client.section("usage", "subscriptions")).toBeNull();

    const read = w.client.call("usage", "subscriptions", {});
    // Sent after the read, on the same connection: answered while the CLI has not.
    const report = (await w.client.call("usage", "query", {
      window: "30d",
    })) as UsageQueryResult;
    expect(report.window).toBe("30d");

    release();
    const result = (await read) as UsageSubscriptionsResult;
    expect(result.subscriptions.map((card) => card.state)).toEqual([
      "available",
    ]);
    await until(
      () =>
        w.client.section<UsageSubscriptionsResult>("usage", "subscriptions")
          ?.subscriptions.length === 1,
    );
  });
});
