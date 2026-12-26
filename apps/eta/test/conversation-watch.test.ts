/**
 * Conversation & Captain watches (#1079 Phase 2): non-blocking `wait_for`, `list_watches`,
 * `cancel_watch`, targeted single-agent wakes, invisible system trigger rows, and 4-layer
 * automatic GC (hard TTL + silent timeout/failure, cascade cancel without DELETE, atomic
 * `dedupeKey` replacement + caps, and 1-line active-watch briefing hint).
 */
import type { ConversationWatchView, MessageView } from "@eta/client-contracts";
import type { Server } from "node:http";
import type { Request } from "./support/models";
import type { World } from "./support/world";
import { createServer } from "node:http";
import { isHiddenFromQueue, isWatchWake } from "@eta/client-contracts";
import { afterEach, describe, expect, it } from "vitest";
import { taskKey } from "../src/session-owner";
import {
  CAPTAIN_WATCH_DEFAULT_TIMEOUT_MS,
  CAPTAIN_WATCH_MAX_ACTIVE,
  CAPTAIN_WATCH_MAX_TIMEOUT_MS,
  GROUP_WATCH_DEFAULT_TIMEOUT_MS,
  GROUP_WATCH_MAX_ACTIVE,
  GROUP_WATCH_MAX_TIMEOUT_MS,
} from "../src/watches/conversation";
import { until } from "./support/client";
import { testHost } from "./support/host";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

// ---- Outside world HTTP server ----------------------------------------------------------------

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise((resolve) => server.close(resolve))),
  );
});

async function outsideWorld(body = "PENDING") {
  const state = { body, hits: 0 };
  const server = createServer((_request, response) => {
    state.hits++;
    response.writeHead(200, { "content-type": "text/plain" });
    response.end(state.body);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}/status`,
    state,
    set: (next: string) => {
      state.body = next;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

const deployMachine = (
  url: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
  mode: "declarative",
  probe: { adapter: "http", url },
  initial: "pending",
  states: {
    pending: {
      label: "Deploy queued",
      intervalMs: 15_000,
      on: [
        { when: { contains: [{ path: "data.body" }, "READY"] }, to: "ready" },
      ],
    },
    ready: { label: "Deploy ready", wake: true },
  },
  handoff: "HANDOFF: confirm deploy health to the user.",
  ...extra,
});

// ---- Helpers ----------------------------------------------------------------------------------

const watchesForOwner = (w: World, conversationId: string, agentId?: string) =>
  w.host.product.watches.store.listForOwner("conversation", conversationId, {
    ...(agentId === undefined ? {} : { agentId }),
    includeEnded: true,
    limit: 50,
  });

const watchCountInDb = (w: World, conversationId: string): number =>
  w.host.db
    .query<{ n: number }, [string]>(
      "SELECT COUNT(*) AS n FROM task_watch WHERE owner_kind = 'conversation' AND owner_id = ?",
    )
    .get(conversationId)?.n ?? 0;

type DbMessageRow = Pick<
  MessageView,
  "id" | "author" | "kind" | "agentId" | "status" | "text" | "data"
>;

const allMessagesInDb = (w: World, conversationId: string): DbMessageRow[] =>
  w.host.db
    .query<
      {
        id: string;
        author: string;
        kind: string;
        agent_id: string | null;
        status: string;
        text: string;
        data: string;
      },
      [string]
    >(
      "SELECT id, author, kind, agent_id, status, text, data FROM message WHERE conversation_id = ? ORDER BY seq",
    )
    .all(conversationId)
    .map((row) => ({
      id: row.id,
      author: row.author as MessageView["author"],
      kind: row.kind as MessageView["kind"],
      agentId: row.agent_id,
      status: row.status as MessageView["status"],
      text: row.text,
      data: JSON.parse(row.data) as Record<string, unknown>,
    }));

const triggerText = (request: Request): string =>
  request.last.split(/says:\n/).at(-1) ?? request.last;

async function checkDueNow(w: World, ownerId?: string): Promise<void> {
  if (ownerId === undefined) {
    w.host.db.run(
      "UPDATE task_watch SET next_check_at = 0 WHERE status = 'active'",
    );
  } else {
    w.host.db.run(
      "UPDATE task_watch SET next_check_at = 0 WHERE status = 'active' AND owner_id = ?",
      [ownerId],
    );
  }
  await w.host.product.watches.scheduler.tick();
}

async function expireNow(w: World, watchId?: string): Promise<void> {
  if (watchId === undefined) {
    w.host.db.run(
      "UPDATE task_watch SET expires_at = 0 WHERE status = 'active'",
    );
  } else {
    w.host.db.run("UPDATE task_watch SET expires_at = 0 WHERE id = ?", [
      watchId,
    ]);
  }
  await w.host.product.watches.scheduler.tick();
}

async function settledReplies(
  w: World,
  sent: { replies: { id: string }[] },
  conversationId: string,
): Promise<MessageView[]> {
  return Promise.all(
    sent.replies.map((reply) => w.settled(conversationId, reply.id)),
  );
}

// ---- Tests ------------------------------------------------------------------------------------

describe("conversation & captain non-blocking watches", () => {
  it("works non-blocking in Captain direct chat: returns immediately, chat continues, and wakes Captain silently", async () => {
    const outside = await outsideWorld("PENDING");
    const toolResults: string[] = [];
    const captainWakePrompts: string[] = [];

    const { models } = scriptedModels((request) => {
      if (request.agent !== "Captain") return say("ok");
      if (request.lastRole === "toolResult") {
        toolResults.push(request.last);
        return say("Watching that deploy for you while we keep chatting.");
      }
      if (request.last.includes("Your non-blocking external wait")) {
        captainWakePrompts.push(request.last);
        return say("Deploy reached ready state!");
      }
      if (request.last.includes("watch the deploy")) {
        return call("wait_for", {
          summary: "staging deploy status",
          dedupeKey: "deploy:staging",
          watch: deployMachine(outside.url),
        });
      }
      return say("Still available for anything else.");
    });

    const w = await world({ models, captain: true, tasks: { runs: false } });
    const { conversationId } = (await w.client.call(
      "captain",
      "direct",
      {},
    )) as { conversationId: string };
    await w.watch(conversationId);

    // 1. User asks Captain to watch deploy -> wait_for returns immediately.
    const first = await w.send(conversationId, "Please watch the deploy.");
    const [firstReply] = await settledReplies(w, first, conversationId);
    expect(firstReply!.text).toContain("Watching that deploy");
    expect(toolResults[0]).toContain('Watching "staging deploy status"');
    expect(toolResults[0]).toContain("non-blocking");

    const active = watchesForOwner(w, conversationId);
    expect(active).toHaveLength(1);
    expect(active[0]!.ownerKind).toBe("conversation");
    expect(active[0]!.status).toBe("active");
    expect(active[0]!.notifyOnTimeout).toBe(false);

    // 2. While watch is active, conversation continues normally.
    const mid = await w.send(
      conversationId,
      "What is the status on other work?",
    );
    const [midReply] = await settledReplies(w, mid, conversationId);
    expect(midReply!.text).toBe("Still available for anything else.");
    expect(watchesForOwner(w, conversationId)[0]!.status).toBe("active");

    // 3. Outside HTTP flips to READY -> Captain wakes with handoff + lastResult.
    outside.set("READY");
    await checkDueNow(w);

    await until(() =>
      allMessagesInDb(w, conversationId).some(
        (m) =>
          m.author === "agent" &&
          m.text.includes("Deploy reached ready state!"),
      ),
    );
    expect(captainWakePrompts).toHaveLength(1);
    expect(captainWakePrompts[0]).toContain("HANDOFF: confirm deploy health");
    expect(captainWakePrompts[0]).toContain("READY");
    expect(watchesForOwner(w, conversationId)[0]!.status).toBe("woken");

    // Internal watch_wake trigger row exists in DB and is hidden from users.
    const wakeRow = allMessagesInDb(w, conversationId).find(
      (m) => m.data.event === "watch_wake",
    );
    expect(wakeRow).toBeDefined();
    expect(wakeRow!.author).toBe("system");
    expect(isWatchWake(wakeRow!)).toBe(true);
    expect(isHiddenFromQueue(wakeRow!)).toBe(true);
  });

  it("wakes ONLY the owning agent in a multi-agent group and hides watch_wake from teammates", async () => {
    const outside = await outsideWorld("PENDING");
    const adaWakes: string[] = [];
    const bobPrompts: string[] = [];

    const { models } = scriptedModels((request) => {
      if (request.agent === "Ada") {
        if (request.lastRole === "toolResult") {
          return say("I'm watching the CI build.");
        }
        if (request.last.includes("Your non-blocking external wait")) {
          adaWakes.push(request.last);
          return say("CI finished green.");
        }
        if (request.last.includes("Watch CI")) {
          return call("wait_for", {
            summary: "CI run #42",
            watch: deployMachine(outside.url, {
              handoff: "ADA_PRIVATE_HANDOFF: verify CI build artifacts.",
            }),
          });
        }
        return say("Ada ack.");
      }
      if (request.agent === "Bob") {
        bobPrompts.push(request.last);
        return say("Bob ack.");
      }
      return say("ok");
    });

    const w = await world({ models, captain: false, tasks: { runs: false } });
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const project = await w.project();
    const group = await w.group(
      project.id,
      [ada.id, bob.id],
      "deploy-team",
      ada.id,
    );
    await w.watch(group.id);

    // Ada creates a non-blocking watch.
    const set = await w.send(group.id, "Watch CI please.", {
      mentions: [ada.id],
    });
    await settledReplies(w, set, group.id);
    expect(bobPrompts).toHaveLength(0);

    // Conversation continues for Bob while Ada's watch is active.
    const mid = await w.send(group.id, "@Bob quick check", {
      mentions: [bob.id],
    });
    await settledReplies(w, mid, group.id);
    expect(bobPrompts).toHaveLength(1);

    // Watch fires -> ONLY Ada is woken.
    outside.set("READY");
    await checkDueNow(w);

    await until(() =>
      allMessagesInDb(w, group.id).some(
        (m) => m.author === "agent" && m.text.includes("CI finished green."),
      ),
    );
    expect(adaWakes).toHaveLength(1);
    expect(adaWakes[0]).toContain("ADA_PRIVATE_HANDOFF");

    const agentReplies = allMessagesInDb(w, group.id).filter(
      (m) => m.author === "agent" && m.agentId === bob.id,
    );
    expect(agentReplies).toHaveLength(1); // Only the "@Bob quick check" reply, NOT the watch wake!

    // Next time Bob is woken normally, his briefing must NOT leak Ada's hidden watch_wake row or handoff.
    const after = await w.send(group.id, "@Bob status update?", {
      mentions: [bob.id],
    });
    await settledReplies(w, after, group.id);
    expect(bobPrompts).toHaveLength(2);
    expect(bobPrompts[1]).not.toContain("ADA_PRIVATE_HANDOFF");
    expect(bobPrompts[1]).not.toContain("Your non-blocking external wait");
    // Wait: Bob should see Ada's public reply ("CI finished green."), just not the hidden system wake trigger.
    expect(bobPrompts[1]).toContain("CI finished green.");
  });

  it("silently expires timed-out watches by default, wakes on notifyOnTimeout: true, and trips silently on failures", async () => {
    const outside = await outsideWorld("PENDING");
    const agentWakes: string[] = [];

    const { models } = scriptedModels((request) => {
      if (request.agent !== "Ada") return say("ok");
      if (request.lastRole === "toolResult") return say("Wait registered.");
      if (request.last.includes("Your non-blocking external wait")) {
        agentWakes.push(request.last);
        return say("Wait timed out as requested.");
      }
      if (request.last.includes("silent timeout")) {
        return call("wait_for", {
          summary: "silent expiry watch",
          watch: deployMachine(outside.url),
        });
      }
      if (request.last.includes("notify timeout")) {
        return call("wait_for", {
          summary: "opt-in expiry watch",
          notifyOnTimeout: true,
          watch: deployMachine(outside.url),
        });
      }
      if (request.last.includes("failing probe")) {
        return call("wait_for", {
          summary: "flaky endpoint",
          watch: deployMachine(outside.url, { maxProbeFailures: 2 }),
        });
      }
      return say("ok");
    });

    const w = await world({ models, captain: false, tasks: { runs: false } });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "gc-layer1");
    await w.watch(group.id);

    // 1. Default silent timeout (notifyOnTimeout = false).
    const s1 = await w.send(group.id, "silent timeout");
    await settledReplies(w, s1, group.id);
    const w1 = watchesForOwner(w, group.id)[0]!;
    expect(w1.notifyOnTimeout).toBe(false);
    const countBeforeExpiry = allMessagesInDb(w, group.id).length;

    await expireNow(w, w1.id);
    expect(watchesForOwner(w, group.id)[0]!.status).toBe("timed_out");
    expect(agentWakes).toHaveLength(0);
    expect(allMessagesInDb(w, group.id).length).toBe(countBeforeExpiry);

    // 2. Opt-in timeout notification (notifyOnTimeout = true).
    const s2 = await w.send(group.id, "notify timeout");
    await settledReplies(w, s2, group.id);
    const w2 = watchesForOwner(w, group.id).find((x) => x.status === "active")!;
    expect(w2.notifyOnTimeout).toBe(true);

    await expireNow(w, w2.id);
    await until(() =>
      allMessagesInDb(w, group.id).some((m) =>
        m.text.includes("Wait timed out as requested."),
      ),
    );
    expect(agentWakes).toHaveLength(1);
    expect(agentWakes[0]).toContain("ran out of time");
    expect(
      watchesForOwner(w, group.id).find((x) => x.id === w2.id)!.status,
    ).toBe("timed_out");

    // 3. Silent circuit breaker on consecutive probe failures.
    const s3 = await w.send(group.id, "failing probe");
    await settledReplies(w, s3, group.id);
    const w3 = watchesForOwner(w, group.id).find((x) => x.status === "active")!;

    await outside.close();
    const wakesBeforeFail = agentWakes.length;
    const msgsBeforeFail = allMessagesInDb(w, group.id).length;

    await checkDueNow(w);
    expect(
      watchesForOwner(w, group.id).find((x) => x.id === w3.id)!.status,
    ).toBe("active");
    await checkDueNow(w);
    const w3After = watchesForOwner(w, group.id).find((x) => x.id === w3.id)!;
    expect(w3After.status).toBe("failed");
    expect(w3After.consecutiveFailures).toBe(2);
    expect(agentWakes.length).toBe(wakesBeforeFail);
    expect(allMessagesInDb(w, group.id).length).toBe(msgsBeforeFail);
  });

  it("enforces hard TTL defaults/caps in groups (2h/24h) and Captain (6h/72h surviving scheduler tick)", async () => {
    const outside = await outsideWorld("PENDING");
    const toolResults: { who: string; text: string }[] = [];

    const { models } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") {
        toolResults.push({ who: request.agent ?? "", text: request.last });
        return say("Tool finished.");
      }
      if (request.last.includes("group-default")) {
        return call("wait_for", {
          summary: "g default",
          watch: deployMachine(outside.url),
        });
      }
      if (request.last.includes("group-over-max")) {
        return call("wait_for", {
          summary: "g too long",
          watch: deployMachine(outside.url, {
            timeoutMs: GROUP_WATCH_MAX_TIMEOUT_MS + 1,
          }),
        });
      }
      if (request.last.includes("captain-default")) {
        return call("wait_for", {
          summary: "c default",
          watch: deployMachine(outside.url),
        });
      }
      if (request.last.includes("captain-72h")) {
        return call("wait_for", {
          summary: "c 72h",
          watch: deployMachine(outside.url, {
            timeoutMs: CAPTAIN_WATCH_MAX_TIMEOUT_MS,
          }),
        });
      }
      if (request.last.includes("captain-over-max")) {
        return call("wait_for", {
          summary: "c too long",
          watch: deployMachine(outside.url, {
            timeoutMs: CAPTAIN_WATCH_MAX_TIMEOUT_MS + 1,
          }),
        });
      }
      return say("ok");
    });

    const w = await world({ models, captain: true, tasks: { runs: false } });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "ttl-group");
    const { conversationId: captainId } = (await w.client.call(
      "captain",
      "direct",
      {},
    )) as { conversationId: string };
    await w.watch(group.id);
    await w.watch(captainId);

    // Group default (2h) and group max + 1 rejection.
    await settledReplies(w, await w.send(group.id, "group-default"), group.id);
    const gWatch = watchesForOwner(w, group.id)[0]!;
    expect(gWatch.expiresAt - gWatch.createdAt).toBe(
      GROUP_WATCH_DEFAULT_TIMEOUT_MS,
    );

    await settledReplies(w, await w.send(group.id, "group-over-max"), group.id);
    expect(toolResults.at(-1)!.text).toContain(
      "The watch was not kept. Fix it and call wait_for again:",
    );
    expect(watchesForOwner(w, group.id)).toHaveLength(1);

    // Captain default (6h), Captain 72h allowed & survives scheduler.tick(), Captain >72h rejected.
    await settledReplies(
      w,
      await w.send(captainId, "captain-default"),
      captainId,
    );
    await settledReplies(w, await w.send(captainId, "captain-72h"), captainId);
    const captainWatches = watchesForOwner(w, captainId);
    expect(captainWatches).toHaveLength(2);
    const cDefault = captainWatches.find((x) => x.summary === "c default")!;
    const c72 = captainWatches.find((x) => x.summary === "c 72h")!;
    expect(cDefault.expiresAt - cDefault.createdAt).toBe(
      CAPTAIN_WATCH_DEFAULT_TIMEOUT_MS,
    );
    expect(c72.expiresAt - c72.createdAt).toBe(CAPTAIN_WATCH_MAX_TIMEOUT_MS);

    // Verify Captain 72h watch is re-parsed cleanly by WatchScheduler.tick() without tripping 24h cap!
    await checkDueNow(w);
    const c72AfterTick = watchesForOwner(w, captainId).find(
      (x) => x.id === c72.id,
    )!;
    expect(c72AfterTick.status).toBe("active");
    expect(c72AfterTick.lastError).toBeNull();

    // Over the widest cap there is (72 h) is refused by the advertised schema itself, before the
    // watch is checked: the schema is never more permissive than the validator.
    await settledReplies(
      w,
      await w.send(captainId, "captain-over-max"),
      captainId,
    );
    expect(toolResults.at(-1)!.text).toContain(
      "invalid arguments for wait_for",
    );
    expect(watchesForOwner(w, captainId)).toHaveLength(2);
  });

  it("atomically replaces matching dedupeKey watches and enforces per-conversation caps", async () => {
    const outside = await outsideWorld("PENDING");
    const toolResults: string[] = [];

    const { models } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") {
        toolResults.push(request.last);
        return say("Done.");
      }
      const match = /\bwatch=([^\s=]+)=(\S+)/.exec(triggerText(request));
      if (match) {
        const [, key, summary] = match;
        return call("wait_for", {
          summary: summary!,
          dedupeKey: key === "none" ? undefined : key!,
          watch: deployMachine(outside.url),
        });
      }
      return say("ok");
    });

    const w = await world({ models, captain: true, tasks: { runs: false } });
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id, bob.id], "caps-group");
    const { conversationId: captainId } = (await w.client.call(
      "captain",
      "direct",
      {},
    )) as { conversationId: string };
    await w.watch(group.id);
    await w.watch(captainId);

    // Fill group to GROUP_WATCH_MAX_ACTIVE (5) with distinct dedupeKeys (including Bob sharing k1 with Ada).
    await settledReplies(
      w,
      await w.send(group.id, "watch=pr:1=ada-pr1-first", {
        mentions: [ada.id],
      }),
      group.id,
    );
    // Same agent + same dedupeKey replaces previous watch atomically.
    await settledReplies(
      w,
      await w.send(group.id, "watch=pr:1=ada-pr1-second", {
        mentions: [ada.id],
      }),
      group.id,
    );
    expect(toolResults.at(-1)).toContain("Replaced previous active watch");

    const adaWatches = watchesForOwner(w, group.id, ada.id);
    expect(adaWatches.filter((x) => x.status === "cancelled")).toHaveLength(1);
    expect(adaWatches.filter((x) => x.status === "active")).toHaveLength(1);
    expect(adaWatches.find((x) => x.status === "active")!.summary).toBe(
      "ada-pr1-second",
    );

    // Different agent (Bob) with the SAME dedupeKey coexists in the same group.
    await settledReplies(
      w,
      await w.send(group.id, "watch=pr:1=bob-pr1", { mentions: [bob.id] }),
      group.id,
    );
    expect(
      watchesForOwner(w, group.id).filter((x) => x.status === "active"),
    ).toHaveLength(2);

    // Add 3 more distinct watches to hit GROUP_WATCH_MAX_ACTIVE = 5.
    for (let i = 2; i <= 4; i++) {
      await settledReplies(
        w,
        await w.send(group.id, `watch=k${i}=slot-${i}`, { mentions: [ada.id] }),
        group.id,
      );
    }
    expect(
      w.host.product.watches.store.activeForOwner("conversation", group.id),
    ).toHaveLength(GROUP_WATCH_MAX_ACTIVE);

    // 6th distinct watch hits limit_exceeded WITHOUT cancelling existing active watches.
    await settledReplies(
      w,
      await w.send(group.id, "watch=k99=overflow", { mentions: [ada.id] }),
      group.id,
    );
    expect(toolResults.at(-1)).toContain(
      `maximum ${GROUP_WATCH_MAX_ACTIVE} active watches`,
    );
    expect(
      w.host.product.watches.store.activeForOwner("conversation", group.id),
    ).toHaveLength(GROUP_WATCH_MAX_ACTIVE);

    // Replacing an existing dedupeKey while AT the cap STILL succeeds!
    await settledReplies(
      w,
      await w.send(group.id, "watch=pr:1=ada-pr1-third", {
        mentions: [ada.id],
      }),
      group.id,
    );
    expect(toolResults.at(-1)).toContain("Replaced previous active watch");
    expect(
      w.host.product.watches.store.activeForOwner("conversation", group.id),
    ).toHaveLength(GROUP_WATCH_MAX_ACTIVE);

    // Captain cap = CAPTAIN_WATCH_MAX_ACTIVE (10).
    for (let i = 1; i <= CAPTAIN_WATCH_MAX_ACTIVE; i++) {
      await settledReplies(
        w,
        await w.send(captainId, `watch=cap-${i}=cap-${i}`),
        captainId,
      );
    }
    expect(
      w.host.product.watches.store.activeForOwner("conversation", captainId),
    ).toHaveLength(CAPTAIN_WATCH_MAX_ACTIVE);

    await settledReplies(
      w,
      await w.send(captainId, "watch=cap-over=overflow"),
      captainId,
    );
    expect(toolResults.at(-1)).toContain(
      `maximum ${CAPTAIN_WATCH_MAX_ACTIVE} active watches`,
    );
  });

  it("cascade-cancels watches on archive, member removal, agent deletion, and hard conversation delete without deleting SQLite rows", async () => {
    const outside = await outsideWorld("PENDING");

    const { models } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") return say("Started.");
      const start = /\bstart:(\S+)/.exec(triggerText(request));
      if (start) {
        return call("wait_for", {
          summary: start[1]!,
          watch: deployMachine(outside.url),
        });
      }
      return say("ok");
    });

    const w = await world({ models, captain: false, tasks: { runs: false } });
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const project = await w.project();

    // Group 1: member removal then archive.
    const g1 = await w.group(project.id, [ada.id, bob.id], "g1", ada.id);
    await w.watch(g1.id);
    await settledReplies(
      w,
      await w.send(g1.id, "start:ada-g1", { mentions: [ada.id] }),
      g1.id,
    );
    await settledReplies(
      w,
      await w.send(g1.id, "start:bob-g1", { mentions: [bob.id] }),
      g1.id,
    );
    expect(watchCountInDb(w, g1.id)).toBe(2);

    // Removing Ada cancels ONLY Ada's watch; Bob stays active; DB still has 2 rows.
    await w.client.call("conversations", "remove", {
      conversationId: g1.id,
      agentId: ada.id,
    });
    expect(watchCountInDb(w, g1.id)).toBe(2);
    expect(watchesForOwner(w, g1.id, ada.id)[0]!.status).toBe("cancelled");
    expect(watchesForOwner(w, g1.id, bob.id)[0]!.status).toBe("active");

    // Archiving g1 cancels Bob's watch too; DB still keeps all rows (no physical DELETE).
    await w.client.call("conversations", "update", {
      conversationId: g1.id,
      archived: true,
    });
    expect(watchCountInDb(w, g1.id)).toBe(2);
    expect(watchesForOwner(w, g1.id, bob.id)[0]!.status).toBe("cancelled");

    // Group 2 & Group 3 for agent deletion.
    const g2 = await w.group(project.id, [ada.id, bob.id], "g2", ada.id);
    const g3 = await w.group(project.id, [ada.id, bob.id], "g3", ada.id);
    await w.watch(g2.id);
    await w.watch(g3.id);
    await settledReplies(
      w,
      await w.send(g2.id, "start:ada-g2", { mentions: [ada.id] }),
      g2.id,
    );
    await settledReplies(
      w,
      await w.send(g3.id, "start:bob-g3", { mentions: [bob.id] }),
      g3.id,
    );
    await w.client.call("agents", "delete", { agentId: ada.id });
    expect(watchesForOwner(w, g2.id, ada.id)[0]!.status).toBe("cancelled");
    expect(watchCountInDb(w, g2.id)).toBe(1);
    expect(watchesForOwner(w, g3.id, bob.id)[0]!.status).toBe("active");

    // Group 4: hard-deleted conversation row caught by scheduler isAlive guard WITHOUT probing HTTP.
    const g4 = await w.group(project.id, [bob.id], "g4", bob.id);
    await w.watch(g4.id);
    await settledReplies(
      w,
      await w.send(g4.id, "start:bob-g4", { mentions: [bob.id] }),
      g4.id,
    );
    const hitsBefore = outside.state.hits;
    w.host.db.run("DELETE FROM conversation WHERE id = ?", [g4.id]);
    await checkDueNow(w, g4.id);
    expect(outside.state.hits).toBe(hitsBefore);
    expect(watchesForOwner(w, g4.id, bob.id)[0]!.status).toBe("cancelled");
    expect(watchCountInDb(w, g4.id)).toBe(1);
  });

  it("injects 1-line active-watch hint only for owning agent and supports list_watches / cancel_watch / ownership check", async () => {
    const outside = await outsideWorld("PENDING");
    const promptsByAgent: { agent: string; last: string }[] = [];
    const toolResults: { agent: string; text: string }[] = [];

    let adaWatchToSteal = "";
    let adaWatchById = "";

    const { models } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") {
        toolResults.push({ agent: request.agent ?? "", text: request.last });
        return say("Tool ok.");
      }
      if (request.agent) {
        promptsByAgent.push({ agent: request.agent, last: request.last });
      }
      if (request.agent === "Ada") {
        if (request.last.includes("watch:first")) {
          return call("wait_for", {
            summary: "deploy alpha",
            dedupeKey: "deploy:alpha",
            watch: deployMachine(outside.url),
          });
        }
        if (request.last.includes("watch:second")) {
          return call("wait_for", {
            summary: "deploy beta",
            dedupeKey: "deploy:beta",
            watch: deployMachine(outside.url),
          });
        }
        if (request.last.includes("watch:third")) {
          return call("wait_for", {
            summary: "deploy gamma",
            dedupeKey: "deploy:gamma",
            watch: deployMachine(outside.url),
          });
        }
        if (request.last.includes("list active")) {
          return call("list_watches", {});
        }
        if (request.last.includes("list all")) {
          return call("list_watches", { includeEnded: true });
        }
        if (request.last.includes("stop watching beta")) {
          return call("cancel_watch", { dedupeKey: "deploy:beta" });
        }
        if (request.last.includes("stop watching gamma by id")) {
          return call("cancel_watch", { watchId: adaWatchById });
        }
        if (request.last.includes("stop watching all")) {
          return call("cancel_watch", { all: true });
        }
      }
      if (request.agent === "Bob") {
        if (request.last.includes("steal cancel")) {
          return call("cancel_watch", { watchId: adaWatchToSteal });
        }
      }
      return say("Noted.");
    });

    const w = await world({ models, captain: false, tasks: { runs: false } });
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const project = await w.project();
    const group = await w.group(
      project.id,
      [ada.id, bob.id],
      "hint-room",
      ada.id,
    );
    await w.watch(group.id);

    await settledReplies(
      w,
      await w.send(group.id, "watch:first", { mentions: [ada.id] }),
      group.id,
    );
    await settledReplies(
      w,
      await w.send(group.id, "watch:second", { mentions: [ada.id] }),
      group.id,
    );
    await settledReplies(
      w,
      await w.send(group.id, "watch:third", { mentions: [ada.id] }),
      group.id,
    );
    const activeAda = watchesForOwner(w, group.id, ada.id);
    expect(activeAda).toHaveLength(3);
    adaWatchToSteal = activeAda[0]!.id;
    adaWatchById = activeAda.find((x) => x.dedupeKey === "deploy:gamma")!.id;

    // Ada's next turn receives a compact 1-line active-watch hint; Bob's does NOT.
    await settledReplies(
      w,
      await w.send(group.id, "@Ada list active", { mentions: [ada.id] }),
      group.id,
    );
    const adaHintPrompt = promptsByAgent
      .filter((p) => p.agent === "Ada")
      .at(-1)!.last;
    const hintLines = adaHintPrompt
      .split("\n")
      .filter((line) => line.startsWith("[active watches (3):"));
    expect(hintLines).toHaveLength(1);
    expect(hintLines[0]).toContain("use cancel_watch or list_watches]");
    expect(hintLines[0]).toContain("deploy alpha");
    expect(toolResults.at(-1)!.text).toContain("deploy alpha");
    expect(toolResults.at(-1)!.text).toContain("deploy beta");
    expect(toolResults.at(-1)!.text).toContain("deploy gamma");

    // Cross-agent ownership: Bob cannot see Ada's hint or cancel Ada's watch.
    await settledReplies(
      w,
      await w.send(group.id, "@Bob steal cancel", { mentions: [bob.id] }),
      group.id,
    );
    const bobPrompt = promptsByAgent
      .filter((p) => p.agent === "Bob")
      .at(-1)!.last;
    expect(bobPrompt).not.toContain("[active watches");
    expect(toolResults.at(-1)!.text).toContain(
      "you can only cancel your own watches",
    );
    expect(
      w.host.product.watches.store.activeForOwner(
        "conversation",
        group.id,
        ada.id,
      ),
    ).toHaveLength(3);

    // Plain-chat cancel by dedupeKey and by watchId, then list_watches (active vs includeEnded).
    await settledReplies(
      w,
      await w.send(group.id, "@Ada stop watching beta", { mentions: [ada.id] }),
      group.id,
    );
    expect(toolResults.at(-1)!.text).toContain("Cancelled 1 watch(es)");

    await settledReplies(
      w,
      await w.send(group.id, "@Ada stop watching gamma by id", {
        mentions: [ada.id],
      }),
      group.id,
    );
    expect(toolResults.at(-1)!.text).toContain("Cancelled 1 watch(es)");

    await settledReplies(
      w,
      await w.send(group.id, "@Ada list active", { mentions: [ada.id] }),
      group.id,
    );
    expect(toolResults.at(-1)!.text).toContain("deploy alpha");
    expect(toolResults.at(-1)!.text).not.toContain("deploy beta");
    expect(toolResults.at(-1)!.text).not.toContain("deploy gamma");

    await settledReplies(
      w,
      await w.send(group.id, "@Ada list all", { mentions: [ada.id] }),
      group.id,
    );
    expect(toolResults.at(-1)!.text).toContain("deploy alpha");
    expect(toolResults.at(-1)!.text).toContain("[cancelled]");

    // Stop remaining watches via all: true -> subsequent turn omits the hint completely.
    await settledReplies(
      w,
      await w.send(group.id, "@Ada stop watching all", { mentions: [ada.id] }),
      group.id,
    );
    await settledReplies(
      w,
      await w.send(group.id, "@Ada ping", { mentions: [ada.id] }),
      group.id,
    );
    const adaAfterCancel = promptsByAgent
      .filter((p) => p.agent === "Ada")
      .at(-1)!.last;
    expect(adaAfterCancel).not.toContain("[active watches");
  });

  it("supports task_status event watches in conversations and rejects subtasks_done", async () => {
    let targetTaskNumber = 0;
    const adaWakes: string[] = [];
    const bobPrompts: string[] = [];
    const toolResults: string[] = [];

    const { models } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") {
        toolResults.push(request.last);
        return say("Ack.");
      }
      if (request.agent === "Ada") {
        if (request.last.includes("Your non-blocking external wait")) {
          adaWakes.push(request.last);
          return say("Observed target task completion!");
        }
        if (request.last.includes("watch task")) {
          return call("wait_for", {
            summary: "wait for task done",
            watch: {
              mode: "event",
              condition: {
                kind: "task_status",
                task: `#${targetTaskNumber}`,
                status: "done",
              },
              handoff: "Summarize task completion.",
            },
          });
        }
        if (request.last.includes("watch subtasks")) {
          return call("wait_for", {
            summary: "bad subtasks watch",
            watch: {
              mode: "event",
              condition: { kind: "subtasks_done" },
            },
          });
        }
        return say("ok");
      }
      if (request.agent === "Bob") {
        bobPrompts.push(request.last);
        return say("ok");
      }
      return say("ok");
    });

    const w = await world({ models, captain: false, tasks: { runs: false } });
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id, bob.id], "events", ada.id);
    await w.watch(group.id);

    const task = w.host.product.board.create(
      {
        title: "Build release",
        description: "Do build release",
        status: "backlog",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );
    targetTaskNumber = task.number;

    // 1. subtasks_done is rejected for conversation owners.
    await settledReplies(
      w,
      await w.send(group.id, "watch subtasks", { mentions: [ada.id] }),
      group.id,
    );
    expect(toolResults.at(-1)).toContain(
      "only available inside a task session",
    );

    // 2. task_status watch wakes ONLY Ada when the task becomes done.
    await settledReplies(
      w,
      await w.send(group.id, "watch task", { mentions: [ada.id] }),
      group.id,
    );
    expect(
      watchesForOwner(w, group.id, ada.id).filter((x) => x.status === "active"),
    ).toHaveLength(1);

    await w.client.call("tasks", "update", {
      taskId: task.id,
      status: "done",
    });

    await until(() =>
      allMessagesInDb(w, group.id).some(
        (m) =>
          m.author === "agent" &&
          m.text.includes("Observed target task completion!"),
      ),
    );
    expect(adaWakes).toHaveLength(1);
    expect(adaWakes[0]).toContain(`#${task.number} is done`);
    expect(adaWakes[0]).toContain("Summarize task completion.");
    expect(bobPrompts).toHaveLength(0);
    expect(watchesForOwner(w, group.id, ada.id)[0]!.status).toBe("woken");
  });

  it("supports mode='timer' via delaySeconds and wakeAt (epoch ms & ISO), wakes cleanly as woken, and enforces TTL caps", async () => {
    const toolResults: string[] = [];
    const wakePrompts: string[] = [];
    const { models } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") {
        toolResults.push(request.last);
        return say("Timer tool finished.");
      }
      if (request.last.includes("Your non-blocking external wait")) {
        wakePrompts.push(request.last);
        return say("Timer wake handled!");
      }
      const text = triggerText(request);
      if (text === "timer-delay") {
        return call("wait_for", {
          summary: "Check staging in 20m",
          watch: {
            mode: "timer",
            delaySeconds: 1200,
            handoff: "HANDOFF: check staging logs.",
          },
        });
      }
      if (text === "timer-kind-only") {
        return call("wait_for", {
          summary: "Check canary at ISO",
          watch: {
            kind: "timer",
            wakeAt: new Date(Date.now() + 10 * 60_000).toISOString(),
            handoff: "Check canary.",
          },
        });
      }
      if (text === "timer-group-too-long") {
        return call("wait_for", {
          summary: "Too long for group",
          watch: {
            mode: "timer",
            delaySeconds: GROUP_WATCH_MAX_TIMEOUT_MS / 1000 + 60,
          },
        });
      }
      if (text === "timer-both") {
        return call("wait_for", {
          summary: "Both fields",
          watch: {
            mode: "timer",
            delaySeconds: 60,
            wakeAt: Date.now() + 60_000,
          },
        });
      }
      if (text === "timer-past") {
        return call("wait_for", {
          summary: "In the past",
          watch: {
            mode: "timer",
            wakeAt: Date.now() - 10_000,
          },
        });
      }
      if (text === "timer-captain-48h") {
        return call("wait_for", {
          summary: "Captain 48h reminder",
          watch: {
            mode: "timer",
            delaySeconds: 48 * 3600,
          },
        });
      }
      if (text === "timer-captain-too-long") {
        return call("wait_for", {
          summary: "Captain 80h reminder",
          watch: {
            mode: "timer",
            delaySeconds: CAPTAIN_WATCH_MAX_TIMEOUT_MS / 1000 + 60,
          },
        });
      }
      return say("ok");
    });

    const w = await world({ models, captain: true, tasks: { runs: false } });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "timers", ada.id);
    await w.watch(group.id);

    // Idle group starts with watches: []
    expect(
      w.client.section<ConversationWatchView[]>(
        `conversations.${group.id}`,
        "watches",
      ),
    ).toEqual([]);

    // Reject >24h in group, both delaySeconds+wakeAt, and past wakeAt
    await settledReplies(
      w,
      await w.send(group.id, "timer-group-too-long"),
      group.id,
    );
    expect(toolResults.at(-1)).toContain("exceeds maximum of 24 hours");
    // Both at once is refused by the advertised schema itself ("exactly one of delaySeconds or
    // wakeAt" is in its description), before the watch is checked.
    await settledReplies(w, await w.send(group.id, "timer-both"), group.id);
    expect(toolResults.at(-1)).toContain("invalid arguments for wait_for");
    await settledReplies(w, await w.send(group.id, "timer-past"), group.id);
    expect(toolResults.at(-1)).toContain("must be in the future");
    expect(watchesForOwner(w, group.id)).toHaveLength(0);

    // Valid delaySeconds timer persists with nextCheckAt === expiresAt and pushes live wire state
    await settledReplies(w, await w.send(group.id, "timer-delay"), group.id);
    expect(toolResults.at(-1)).toContain("timer due at");
    await until(
      () =>
        (
          w.client.section<ConversationWatchView[]>(
            `conversations.${group.id}`,
            "watches",
          ) ?? []
        ).length === 1,
    );
    const liveTimer = w.client.section<ConversationWatchView[]>(
      `conversations.${group.id}`,
      "watches",
    )![0]!;
    expect(liveTimer.mode).toBe("timer");
    expect(liveTimer.agentId).toBe(ada.id);
    expect(liveTimer.summary).toBe("Check staging in 20m");
    expect(liveTimer.currentState).toBe("waiting");
    expect(liveTimer.intervalMs).toBeNull();
    expect(liveTimer.consecutiveFailures).toBe(0);
    expect(liveTimer.lastError).toBeNull();
    expect(liveTimer.lastCheckedAt).toBeNull();
    expect(liveTimer.deadlineAt).toBe(liveTimer.nextCheckAt);

    // Valid ISO wakeAt via kind: "timer" alone (mode normalized automatically)
    await settledReplies(
      w,
      await w.send(group.id, "timer-kind-only"),
      group.id,
    );
    await until(
      () =>
        (
          w.client.section<ConversationWatchView[]>(
            `conversations.${group.id}`,
            "watches",
          ) ?? []
        ).length === 2,
    );

    // When due, scheduler wakes timer as "woken" (NOT silent "timed_out") even with notifyOnTimeout: false
    await expireNow(w, liveTimer.id);
    await until(() =>
      allMessagesInDb(w, group.id).some(
        (m) => m.author === "agent" && m.text.includes("Timer wake handled!"),
      ),
    );
    const ended = w.host.product.watches.store.get(liveTimer.id)!;
    expect(ended.status).toBe("woken");
    expect(ended.currentState).toBe("fired");
    expect(wakePrompts[0]).toContain("your timer reached");
    expect(wakePrompts[0]).toContain("HANDOFF: check staging logs.");
    await until(
      () =>
        (
          w.client.section<ConversationWatchView[]>(
            `conversations.${group.id}`,
            "watches",
          ) ?? []
        ).length === 1,
    );
    await checkDueNow(w, group.id);
    await until(
      () =>
        (
          w.client.section<ConversationWatchView[]>(
            `conversations.${group.id}`,
            "watches",
          ) ?? []
        ).length === 0,
    );

    // Captain allows 48h (<=72h) and rejects >72h
    const { conversationId: captainId } = (await w.client.call(
      "captain",
      "direct",
      {},
    )) as { conversationId: string };
    await w.watch(captainId);
    await settledReplies(
      w,
      await w.send(captainId, "timer-captain-48h"),
      captainId,
    );
    expect(toolResults.at(-1)).toContain("timer due at");
    expect(watchesForOwner(w, captainId)).toHaveLength(1);
    await settledReplies(
      w,
      await w.send(captainId, "timer-captain-too-long"),
      captainId,
    );
    // Over 72 h is refused by the advertised schema itself, before the watch is checked.
    expect(toolResults.at(-1)).toContain("invalid arguments for wait_for");
    expect(watchesForOwner(w, captainId)).toHaveLength(1);
  });

  it("pushes live watches on watchStore.onChange (ignoring task watches) and supports conversations.cancelWatch RPC", async () => {
    const wakes: string[] = [];
    const { models } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") return say("Timer armed.");
      if (request.last.includes("Your non-blocking external wait")) {
        wakes.push(request.last);
        return say("Woke unexpectedly.");
      }
      if (triggerText(request) === "arm") {
        return call("wait_for", {
          summary: "Check deploy later",
          watch: { mode: "timer", delaySeconds: 3600 },
        });
      }
      return say("ok");
    });

    const w = await world({ models, captain: false, tasks: { runs: false } });
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const project = await w.project();
    const g1 = await w.group(project.id, [ada.id, bob.id], "g1", ada.id);
    const g2 = await w.group(project.id, [ada.id], "g2", ada.id);
    await w.watch(g1.id);
    await w.watch(g2.id);

    // Bob creates a watch in g1
    await settledReplies(
      w,
      await w.send(g1.id, "arm", { mentions: [bob.id] }),
      g1.id,
    );
    await until(
      () =>
        (
          w.client.section<ConversationWatchView[]>(
            `conversations.${g1.id}`,
            "watches",
          ) ?? []
        ).length === 1,
    );
    const g1Watch = w.client.section<ConversationWatchView[]>(
      `conversations.${g1.id}`,
      "watches",
    )![0]!;

    // g2 stays []
    expect(
      w.client.section<ConversationWatchView[]>(
        `conversations.${g2.id}`,
        "watches",
      ),
    ).toEqual([]);

    // Task watch changes must NOT leak into conversation watches or push g1/g2
    const task = w.host.product.board.create(
      {
        title: "Unrelated task",
        description: "desc",
        status: "in_progress",
        conversationId: g1.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );
    const g1FramesBefore = w.client.frames.filter(
      (f) => f.type === "state" && f.target === `conversations.${g1.id}`,
    ).length;
    w.host.product.watches.store.create({
      ownerKind: "task",
      ownerId: task.id,
      taskId: task.id,
      mode: "timer",
      summary: "Task timer",
      spec: {
        mode: "timer",
        kind: "timer",
        wakeAt: Date.now() + 60_000,
        delayMs: 60_000,
        handoff: "",
      },
      initialState: "waiting",
      nextCheckAt: Date.now() + 60_000,
      expiresAt: Date.now() + 60_000,
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    const g1FramesAfter = w.client.frames.filter(
      (f) => f.type === "state" && f.target === `conversations.${g1.id}`,
    ).length;
    expect(g1FramesAfter).toBe(g1FramesBefore);

    // Cross-conversation cancelWatch is rejected
    await expect(
      w.client.call("conversations", "cancelWatch", {
        conversationId: g2.id,
        watchId: g1Watch.id,
      }),
    ).rejects.toThrow(/no such watch/i);

    // Valid user cancelWatch RPC cancels Bob's watch with last_error='cancelled_by_user'
    const res = (await w.client.call("conversations", "cancelWatch", {
      conversationId: g1.id,
      watchId: g1Watch.id,
    })) as { conversationId: string; watchId: string; cancelled: boolean };
    expect(res).toEqual({
      conversationId: g1.id,
      watchId: g1Watch.id,
      cancelled: true,
    });

    const row = w.host.product.watches.store.get(g1Watch.id)!;
    expect(row.status).toBe("cancelled");
    expect(row.lastError).toBe("cancelled_by_user");
    expect(wakes).toHaveLength(0);

    // Wire pushes empty watches[] back immediately
    await until(
      () =>
        (
          w.client.section<ConversationWatchView[]>(
            `conversations.${g1.id}`,
            "watches",
          ) ?? []
        ).length === 0,
    );

    // Idempotent repeat cancel returns cancelled: false
    const repeat = (await w.client.call("conversations", "cancelWatch", {
      conversationId: g1.id,
      watchId: g1Watch.id,
    })) as { conversationId: string; watchId: string; cancelled: boolean };
    expect(repeat).toEqual({
      conversationId: g1.id,
      watchId: g1Watch.id,
      cancelled: false,
    });
  });

  it("binds conversation watches to the originating agent reply turnMessageId and updates on dedupe replacement", async () => {
    let phase: "idle" | "arm-three" | "replace-one" = "idle";
    let armed = 0;
    let replacedCount = 0;
    const { models } = scriptedModels((request) => {
      if (request.lastRole !== "toolResult") {
        const trigger = triggerText(request);
        if (trigger === "arm-three") {
          phase = "arm-three";
          armed = 1;
          return call("wait_for", {
            summary: "Background trigger 1",
            dedupeKey: "bg:1",
            watch: { mode: "timer", delaySeconds: 600 },
          });
        }
        if (trigger === "replace-one") {
          phase = "replace-one";
          replacedCount++;
          return call("wait_for", {
            summary: `Background trigger 1 replaced #${replacedCount}`,
            dedupeKey: "bg:1",
            watch: { mode: "timer", delaySeconds: 900 },
          });
        }
        phase = "idle";
        return say("ok");
      }
      if (phase === "arm-three") {
        if (armed === 1) {
          armed = 2;
          return call("wait_for", {
            summary: "Background trigger 2",
            dedupeKey: "bg:2",
            watch: { mode: "timer", delaySeconds: 1200 },
          });
        }
        if (armed === 2) {
          armed = 3;
          return call("wait_for", {
            summary: "Background trigger 3",
            dedupeKey: "bg:3",
            watch: { mode: "timer", delaySeconds: 1800 },
          });
        }
        phase = "idle";
        return say("Three triggers armed.");
      }
      if (phase === "replace-one") {
        phase = "idle";
        return say("Replaced trigger 1.");
      }
      return say("ok");
    });

    const w = await world({ models, captain: false, tasks: { runs: false } });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "g-turn", ada.id);
    await w.watch(group.id);

    const replies1 = await settledReplies(
      w,
      await w.send(group.id, "arm-three", { mentions: [ada.id] }),
      group.id,
    );
    const firstReply = replies1.find((m) => m.agentId === ada.id)!;
    expect(firstReply).toBeDefined();

    await until(
      () =>
        (
          w.client.section<ConversationWatchView[]>(
            `conversations.${group.id}`,
            "watches",
          ) ?? []
        ).length === 3,
    );

    const firstWatches = w.client.section<ConversationWatchView[]>(
      `conversations.${group.id}`,
      "watches",
    )!;
    expect(firstWatches.map((item) => item.summary)).toEqual([
      "Background trigger 1",
      "Background trigger 2",
      "Background trigger 3",
    ]);
    for (const item of firstWatches) {
      expect(item.turnMessageId).toBe(firstReply.id);
      expect(w.host.product.watches.store.get(item.id)?.turnMessageId).toBe(
        firstReply.id,
      );
    }

    // Replacing bg:1 in a later turn rebinds the new watch to the second reply's ID
    // while keeping bg:2 and bg:3 attached to the first reply.
    const replies2 = await settledReplies(
      w,
      await w.send(group.id, "replace-one", { mentions: [ada.id] }),
      group.id,
    );
    const secondReply = replies2.find((m) => m.agentId === ada.id)!;
    expect(secondReply).toBeDefined();
    expect(secondReply.id).not.toBe(firstReply.id);

    await until(() =>
      (
        w.client.section<ConversationWatchView[]>(
          `conversations.${group.id}`,
          "watches",
        ) ?? []
      ).some((item) => item.summary === "Background trigger 1 replaced #1"),
    );

    const updated = w.client.section<ConversationWatchView[]>(
      `conversations.${group.id}`,
      "watches",
    )!;
    expect(updated).toHaveLength(3);
    const replaced = updated.find(
      (item) => item.summary === "Background trigger 1 replaced #1",
    )!;
    expect(replaced.turnMessageId).toBe(secondReply.id);
    const kept = updated.filter((item) => item.id !== replaced.id);
    expect(kept).toHaveLength(2);
    for (const item of kept) {
      expect(item.turnMessageId).toBe(firstReply.id);
    }

    // Declarative conversation watch exposes currentState, intervalMs, consecutiveFailures, and lastError.
    const decl = w.host.product.watches.store.create({
      ownerKind: "conversation",
      ownerId: group.id,
      agentId: ada.id,
      turnMessageId: secondReply.id,
      mode: "declarative",
      summary: "Staging health",
      spec: {
        mode: "declarative",
        probe: { adapter: "http", url: "https://staging.example.test/health" },
        initial: "down",
        states: {
          down: { label: "Health probe", intervalMs: 30_000, on: [] },
          up: { label: "Healthy", wake: true },
        },
        handoff: "",
        timeoutMs: 3_600_000,
        onTimeout: "wake",
        maxProbeFailures: 5,
      },
      initialState: "down",
      phaseLabel: "Health probe",
      nextCheckAt: Date.now() + 120_000,
      expiresAt: Date.now() + 3_600_000,
    });
    w.host.product.watches.store.checkpoint(decl.id, {
      consecutiveFailures: 2,
      lastError: "HTTP 502 Bad Gateway",
    });
    await until(() =>
      (
        w.client.section<ConversationWatchView[]>(
          `conversations.${group.id}`,
          "watches",
        ) ?? []
      ).some((item) => item.id === decl.id && item.consecutiveFailures === 2),
    );
    const declView = w.client
      .section<ConversationWatchView[]>(`conversations.${group.id}`, "watches")!
      .find((item) => item.id === decl.id)!;
    expect(declView).toMatchObject({
      currentState: "down",
      phaseLabel: "Health probe",
      intervalMs: 30_000,
      consecutiveFailures: 2,
      lastError: "HTTP 502 Bad Gateway",
    });
  });

  it("offers wait_for (not wait_external) with three primitives and draft_routine boundary in conversations, while keeping wait_external on tasks", async () => {
    const w = await world({ captain: true, tasks: { runs: false } });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "tool-surface", ada.id);
    const { identity } = (await w.client.call("captain", "ensure", {})) as {
      identity: { agentId: string };
    };
    const { conversationId: captainId } = (await w.client.call(
      "captain",
      "direct",
      {},
    )) as { conversationId: string };
    const task = w.host.product.board.create(
      {
        title: "Keep task wait_external",
        description: "Verify task session tool surface stays unchanged.",
        status: "in_progress",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );

    const toolsFor = (meta: {
      id: string;
      agentId: string;
      conversationId: string;
    }) =>
      w.host.product.sessionHooks.sessionTools({
        meta: { createdAt: 0, cwd: project.path, ...meta },
        session: undefined as never,
      });

    for (const [id, agentId, conversationId] of [
      ["s-group", ada.id, group.id],
      ["s-captain", identity.agentId, captainId],
    ] as const) {
      const tools = toolsFor({ id, agentId, conversationId });
      const names = tools.map((tool) => tool.name);
      expect(names).toContain("wait_for");
      expect(names).toContain("list_watches");
      expect(names).toContain("cancel_watch");
      expect(names).not.toContain("wait_external");
      const waitFor = tools.find((tool) => tool.name === "wait_for")!;
      expect(waitFor.description).toContain("timer");
      expect(waitFor.description).toContain("delaySeconds");
      expect(waitFor.description).toContain("wakeAt");
      expect(waitFor.description).toContain("declarative");
      expect(waitFor.description).toContain("esm");
      expect(waitFor.description).toContain("event");
      expect(waitFor.description).toContain("draft_routine");
      expect(waitFor.description).toContain("one-shot");
      expect(waitFor.description).toContain("recurring");
    }

    const taskTools = toolsFor({
      id: "s-task",
      agentId: ada.id,
      conversationId: taskKey(task.id),
    });
    const taskNames = taskTools.map((tool) => tool.name);
    expect(taskNames).toContain("wait_external");
    expect(taskNames).not.toContain("wait_for");
  });

  it("strips stale wait_external pin from persisted conversation journals on reopen without configured_tools_unavailable", async () => {
    const { models } = scriptedModels(() => say("ok"));
    const w = await world({ models, captain: true, tasks: { runs: false } });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "pin-repair", ada.id);
    await w.watch(group.id);
    await settledReplies(w, await w.send(group.id, "hello"), group.id);

    const participant = w.host.db
      .query<{ session_id: string }, [string, string]>(
        "SELECT session_id FROM participant WHERE conversation_id = ? AND agent_id = ?",
      )
      .get(group.id, ada.id)!;
    const sessionId = participant.session_id;
    const live = (await w.host.server.sessions.session(sessionId))!;
    const pinned = live.session.kernel.config.read("activeToolNames");
    expect(pinned).toContain("wait_for");
    expect(pinned).not.toContain("wait_external");
    live.session.kernel.config.update({
      activeToolNames: [...pinned, "wait_external"],
    });
    // Flush the stale pin through the journal before restarting on the same dataDir.
    const dataDir = w.host.dataDir;
    w.client.close();
    await w.host.close();

    const host2 = await testHost({
      dataDir,
      models,
      captain: true,
      tasks: { runs: false },
    });
    try {
      const reopened = (await host2.server.sessions.session(sessionId))!;
      const reopenedPin = reopened.session.config.activeToolNames;
      expect(reopenedPin).toContain("wait_for");
      expect(reopenedPin).not.toContain("wait_external");
      reopened.session.kernel.inject({
        role: "user",
        content: [{ type: "text", text: "after restart" }],
        timestamp: 0,
      });
      const afterRestart = await reopened.session.runner.run();
      expect(afterRestart).toMatchObject({ status: "completed" });
    } finally {
      await host2.close();
    }
  });
});
