/**
 * Tests for built-in 0-token ESM watch trigger provider (`WatchTriggerProvider`):
 * - Catalog discovery & schema validation (slug, source, mode, accountId, intervalMs, vars cap)
 * - Static syntax & import allowlist (`"eta:watch"` only) + read-only dry-run gate before saving/enabling
 * - `repeat` vs `once` modes, persisted `vars <= 16 KiB`, custom `eventId`, error backoff & recovery
 * - Full E2E concrete scenario: scanning `in_review` tasks inactive > 2 days with GitHub PR URLs
 *   via `board.listTasks` on `"eta:watch"`, asserting 0 Captain runs on 0-match ticks and exact
 *   pre-filtered `staleTasks` payload injection into Captain's prompt when matched.
 */
import type {
  RoutineArgs,
  RoutineSections,
  RoutineSummary,
  RunView,
  TriggerCatalogItem,
  TriggerProviderStatus,
} from "@eta/client-contracts";
import type { HostOptions } from "../src/host";
import type { IncomingTriggerEvent } from "../src/routines/triggers";
import type { WatchBoardAdapter } from "../src/tasks/watch-realm";
import type { WatchProbe } from "../src/tasks/watch-tree";
import type { Request as ModelRequest } from "./support/models";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../src/db";
import {
  TRIGGER_EVENTS_CLOSE,
  TRIGGER_EVENTS_OPEN,
} from "../src/routines/prompts";
import { WatchTriggerProvider } from "../src/routines/watch-triggers";
import { SettingStore } from "../src/settings/store";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const isRun = (request: ModelRequest): boolean =>
  (request.transcript[0] ?? "").includes("<routine-run>");
const step = (request: ModelRequest): number =>
  request.transcript.filter((line) => line.startsWith("assistant:")).length;
const report = (title: string, body: string) => call("report", { title, body });

function makeMemorySettings(): SettingStore {
  const db = openDatabase(":memory:");
  db.exec(
    "CREATE TABLE setting (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)",
  );
  return new SettingStore(db);
}

const okProbe: WatchProbe = async (spec) =>
  spec.adapter === "http"
    ? {
        adapter: "http",
        ok: true,
        truncated: false,
        elapsedMs: 1,
        data: {
          url: spec.url,
          status: 200,
          contentType: "text/plain",
          body: "ok",
        },
      }
    : {
        adapter: "github_pr",
        via: "api",
        ok: true,
        truncated: false,
        elapsedMs: 1,
        data: null,
      };

const emptyBoard: WatchBoardAdapter = {
  listTasks: () => [],
  getTask: () => null,
};

describe("watch triggers unit: catalog, validation, dry-run, repeat/once, and backoff", () => {
  it("lists catalog entry and rejects invalid config, syntax, forbidden imports, and failing dry-runs", async () => {
    const provider = new WatchTriggerProvider({
      settings: makeMemorySettings(),
      board: emptyBoard,
      probe: okProbe,
      timer: false,
      warn: () => {},
    });

    expect(provider.status()).toEqual({ provider: "watch", status: "ready" });
    const all = await provider.listTriggers();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      provider: "watch",
      source: "esm",
      trigger: "WATCH_CONDITION_MET",
      modes: [],
    });
    expect(await provider.listTriggers({ source: "github" })).toEqual([]);
    expect(await provider.listTriggers({ query: "interval" })).toHaveLength(1);

    const badCases: Array<{
      trigger: Parameters<WatchTriggerProvider["validate"]>[0]["trigger"];
      pattern: RegExp;
    }> = [
      {
        trigger: {
          provider: "watch",
          source: "esm",
          trigger: "WRONG_SLUG",
          config: { script: "export default () => ({ trigger: false });" },
        },
        pattern: /Unsupported watch trigger/,
      },
      {
        trigger: {
          provider: "watch",
          source: "github",
          trigger: "WATCH_CONDITION_MET",
          config: { script: "export default () => ({ trigger: false });" },
        },
        pattern: /Unsupported source/,
      },
      {
        trigger: {
          provider: "watch",
          source: "esm",
          trigger: "WATCH_CONDITION_MET",
          mode: "webhook",
          config: { script: "export default () => ({ trigger: false });" },
        },
        pattern: /webhook/i,
      },
      {
        trigger: {
          provider: "watch",
          source: "esm",
          trigger: "WATCH_CONDITION_MET",
          accountId: "acc_1",
          config: { script: "export default () => ({ trigger: false });" },
        },
        pattern: /connected accounts/,
      },
      {
        trigger: {
          provider: "watch",
          source: "esm",
          trigger: "WATCH_CONDITION_MET",
          config: {
            script: "export default () => ({ trigger: false });",
            extraKey: true,
          },
        },
        pattern: /Unknown config field/,
      },
      {
        trigger: {
          provider: "watch",
          source: "esm",
          trigger: "WATCH_CONDITION_MET",
          config: {
            script: "export default () => ({ trigger: false });",
            intervalMs: 5_000,
          },
        },
        pattern: /intervalMs/,
      },
      {
        trigger: {
          provider: "watch",
          source: "esm",
          trigger: "WATCH_CONDITION_MET",
          config: {
            script: "export default () => ({ trigger: false });",
            mode: "forever",
          },
        },
        pattern: /config\.mode/,
      },
      {
        trigger: {
          provider: "watch",
          source: "esm",
          trigger: "WATCH_CONDITION_MET",
          config: {
            script: "export default () => ({ trigger: false });",
            vars: { big: "x".repeat(17 * 1024) },
          },
        },
        pattern: /16384|bytes/,
      },
      {
        trigger: {
          provider: "watch",
          source: "esm",
          trigger: "WATCH_CONDITION_MET",
          config: { script: "export default ( { return { trigger: false };" },
        },
        pattern: /syntax error/i,
      },
      {
        trigger: {
          provider: "watch",
          source: "esm",
          trigger: "WATCH_CONDITION_MET",
          config: {
            script:
              'import fs from "node:fs"; export default () => ({ trigger: false, vars: { x: Boolean(fs) } });',
          },
        },
        pattern: /forbidden import "node:fs"/,
      },
      {
        trigger: {
          provider: "watch",
          source: "esm",
          trigger: "WATCH_CONDITION_MET",
          config: {
            script:
              'export default async () => { await import("node:fs"); return { trigger: false }; };',
          },
        },
        pattern: /not mounted/,
      },
      {
        trigger: {
          provider: "watch",
          source: "esm",
          trigger: "WATCH_CONDITION_MET",
          config: {
            script:
              'export default async () => { throw new Error("dry-run exploded"); };',
          },
        },
        pattern: /dry-run exploded/,
      },
      {
        trigger: {
          provider: "watch",
          source: "esm",
          trigger: "WATCH_CONDITION_MET",
          config: {
            script: 'export default async () => ({ trigger: "yes" });',
          },
        },
        pattern: /trigger must be a boolean/,
      },
    ];

    for (const item of badCases) {
      await expect(
        provider.validate({ trigger: item.trigger, enabled: true }),
      ).rejects.toThrow(item.pattern);
    }
  });

  it("runs validate() read-only, persists vars across ticks, supports repeat/once, and handles error backoff", async () => {
    const settings = makeMemorySettings();
    let now = 1_700_000_000_000;
    let shouldMatch = false;
    let shouldFail = false;

    const board: WatchBoardAdapter = {
      listTasks: () => {
        if (shouldFail) throw new Error("board offline");
        return shouldMatch
          ? [
              {
                id: "t1",
                number: 1,
                title: "Stale PR task",
                status: "in_review",
                createdAt: now - 5 * 86_400_000,
                updatedAt: now - 3 * 86_400_000,
                description: "https://github.com/0xfe-project/eta/pull/42",
                lastSummary: null,
                prUrls: ["https://github.com/0xfe-project/eta/pull/42"],
                text: "Stale PR task\n\nhttps://github.com/0xfe-project/eta/pull/42",
                archived: false,
                archivedAt: null,
                assigneeAgentId: null,
                conversationId: null,
                parentId: null,
              },
            ]
          : [];
      },
      getTask: () => null,
    };

    const provider = new WatchTriggerProvider({
      settings,
      board,
      probe: okProbe,
      now: () => now,
      timer: false,
      backoffBaseMs: 120_000,
      backoffMaxMs: 600_000,
      warn: () => {},
    });

    const script = `
      import { board } from "eta:watch";
      export default async function check({ vars, dryRun }) {
        const ticks = (vars.ticks ?? 0) + 1;
        const tasks = await board.listTasks({ status: "in_review" });
        if (tasks.length === 0) {
          return { trigger: false, vars: { ticks, dryRun } };
        }
        return {
          trigger: true,
          payload: { count: tasks.length, tasks },
          vars: { ticks, matched: true },
          eventId: "custom-match-" + ticks,
        };
      }
    `;

    const events: IncomingTriggerEvent[] = [];
    const errors: Array<{ routineId: string; error: string }> = [];
    const recovered: string[] = [];
    const checked: Array<{ routineId: string; at: number }> = [];
    let enabled = true;
    const triggerSpec = {
      provider: "watch",
      source: "esm",
      trigger: "WATCH_CONDITION_MET",
      config: {
        script,
        intervalMs: 30_000,
        mode: "repeat",
        vars: { ticks: 0 },
      },
    };

    provider.start({
      bindings: () => [
        {
          routineId: "r1",
          enabled,
          instanceId: "watch:r1",
          trigger: triggerSpec,
        },
      ],
      onEvent: (event) => events.push(event),
      onBindingsChanged: () => {},
      onTriggerError: (routineId, error) => errors.push({ routineId, error }),
      onTriggerRecovered: (routineId) => recovered.push(routineId),
      onTriggerChecked: (routineId, at) => checked.push({ routineId, at }),
    });

    // Dry-run validate() does not persist vars or emit events.
    shouldMatch = true;
    await provider.validate({ trigger: triggerSpec, enabled: true });
    expect(events).toHaveLength(0);
    expect(settings.get("watch.trigger.r1")).toBeUndefined();

    // Provision seeds state cleanly.
    shouldMatch = false;
    const provisioned = await provider.provision({
      routineId: "r1",
      trigger: triggerSpec,
      enabled: true,
      existingInstanceId: null,
      prevalidated: true,
    });
    expect(provisioned).toMatchObject({
      instanceId: "watch:r1",
      active: true,
      lastCheckedAt: now,
    });

    // Tick 1: 0 matches -> 0 events, vars.ticks increments to 1.
    now += 30_000;
    await provider.tick();
    expect(events).toHaveLength(0);
    expect(settings.get("watch.trigger.r1")).toMatchObject({
      vars: { ticks: 1, dryRun: false },
      firedCount: 0,
    });

    // Tick 2: error -> backoff applied, vars NOT clobbered.
    shouldFail = true;
    now += 30_000;
    await provider.tick();
    expect(events).toHaveLength(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.error).toContain("board offline");
    expect(provider.pollState("r1")?.nextPollAt).toBe(now + 120_000);
    expect(settings.get("watch.trigger.r1")).toMatchObject({
      vars: { ticks: 1, dryRun: false },
    });

    // Tick 3: recovery + match -> emits event with custom eventId and payload.
    shouldFail = false;
    shouldMatch = true;
    now += 120_000;
    await provider.tick();
    expect(recovered).toContain("r1");
    expect(events).toHaveLength(1);
    expect(events[0]!).toMatchObject({
      provider: "watch",
      routineId: "r1",
      source: "esm",
      triggerSlug: "WATCH_CONDITION_MET",
      eventId: "custom-match-2",
      payload: { count: 1 },
    });
    expect(checked.length).toBeGreaterThanOrEqual(3);

    // Switch to `once` mode: fires once then disarms, even after restart, until re-enabled.
    const onceTrigger = {
      provider: "watch",
      source: "esm",
      trigger: "WATCH_CONDITION_MET",
      config: {
        script:
          "export default async () => ({ trigger: true, payload: { once: true } });",
        intervalMs: 30_000,
        mode: "once",
      },
    };
    await provider.provision({
      routineId: "r1",
      trigger: onceTrigger,
      enabled: true,
      existingInstanceId: "watch:r1",
      prevalidated: true,
    });

    const events2: IncomingTriggerEvent[] = [];
    const providerOnce = new WatchTriggerProvider({
      settings,
      board,
      probe: okProbe,
      now: () => now,
      timer: false,
      warn: () => {},
    });
    providerOnce.start({
      bindings: () => [
        {
          routineId: "r1",
          enabled,
          instanceId: "watch:r1",
          trigger: onceTrigger,
        },
      ],
      onEvent: (event) => events2.push(event),
      onBindingsChanged: () => {},
    });

    now += 30_000;
    await providerOnce.tick();
    expect(events2).toHaveLength(1);
    expect(providerOnce.pollState("r1")).toBeUndefined();

    // Subsequent ticks and provider restart stay disarmed.
    now += 60_000;
    await providerOnce.tick();
    expect(events2).toHaveLength(1);
    await providerOnce.stop();

    const providerRestarted = new WatchTriggerProvider({
      settings,
      board,
      probe: okProbe,
      now: () => now,
      timer: false,
      warn: () => {},
    });
    providerRestarted.start({
      bindings: () => [
        {
          routineId: "r1",
          enabled,
          instanceId: "watch:r1",
          trigger: onceTrigger,
        },
      ],
      onEvent: (event) => events2.push(event),
      onBindingsChanged: () => {},
    });
    now += 60_000;
    await providerRestarted.tick();
    expect(events2).toHaveLength(1);

    // Disable -> re-enable re-arms `once`.
    enabled = false;
    await providerRestarted.setEnabled("watch:r1", false);
    enabled = true;
    await providerRestarted.setEnabled("watch:r1", true);
    now += 30_000;
    await providerRestarted.tick();
    expect(events2).toHaveLength(2);

    // Delete cleans up SettingStore.
    expect(settings.get("watch.trigger.r1")).toBeDefined();
    await providerRestarted.deleteInstance("watch:r1");
    expect(settings.get("watch.trigger.r1")).toBeUndefined();
    await providerRestarted.stop();
  });
});

describe("watch triggers end-to-end: TriggerHub + TaskBoard + Captain + restart recovery", () => {
  let closeHost: (() => Promise<void>) | undefined;

  afterEach(async () => {
    if (closeHost !== undefined) {
      await closeHost();
      closeHost = undefined;
    }
  });

  async function startWorld(
    dataDir: string,
    respond: Parameters<typeof scriptedModels>[0],
    clockRef: { value: number },
    extra: Partial<HostOptions> = {},
  ) {
    const { models } = scriptedModels(respond);
    const w = await world({
      dataDir,
      models,
      tasks: { runs: false },
      ...extra,
      routines: {
        now: () => clockRef.value,
        timer: false,
        coalesceMs: 10,
        ...extra.routines,
      },
      watch: {
        now: () => clockRef.value,
        timer: false,
        ...extra.watch,
      },
    });
    w.client.subscribe("routines");
    const act = async <A extends keyof RoutineArgs, R = unknown>(
      action: A,
      args: RoutineArgs[A],
    ): Promise<R> => (await w.client.call("routines", action, args)) as R;

    const watch = async (id: string) => {
      w.client.subscribe(`routines.${id}`);
      await until(
        () => w.client.section(`routines.${id}`, "info") !== undefined,
      );
    };
    const sections = (id: string) => ({
      runs: () => w.client.section<RunView[]>(`routines.${id}`, "runs") ?? [],
      info: () =>
        w.client.section<RoutineSections["info"]>(`routines.${id}`, "info")!,
    });

    return {
      w,
      act,
      watch,
      sections,
      close: async () => {
        await w.client.close();
        await w.host.close();
      },
    };
  }

  it("blocks invalid scripts before saving, costs 0 tokens on 0-match ticks, injects matched stale PR tasks into Captain, and persists vars across restart", async () => {
    const dataDir = await tempDir("eta-watch-trigger-e2e-");
    const clock = { value: Date.parse("2026-12-17T08:00:00Z") };

    const runPrompts1: string[] = [];
    const t1 = await startWorld(
      dataDir,
      (request) => {
        if (!isRun(request)) return say("ok");
        if (step(request) === 0) {
          runPrompts1.push(request.last);
          return report("Stale Review PRs", "Notified stale PR tasks.");
        }
        return say("Done.");
      },
      clock,
    );
    closeHost = t1.close;

    // 1. Pre-save validation rejects syntax errors, forbidden imports, and dry-run failures without creating rows.
    await expect(
      t1.act("create", {
        name: "Bad syntax",
        brief: "Check board.",
        schedule: null,
        trigger: {
          provider: "watch",
          source: "esm",
          trigger: "WATCH_CONDITION_MET",
          config: { script: "export default ( {" },
        },
        timezone: "UTC",
      }),
    ).rejects.toThrow(/syntax/i);

    await expect(
      t1.act("create", {
        name: "Forbidden import",
        brief: "Check board.",
        schedule: null,
        trigger: {
          provider: "watch",
          source: "esm",
          trigger: "WATCH_CONDITION_MET",
          config: {
            script:
              'import fs from "node:fs"; export default () => ({ trigger: false, vars: { f: Boolean(fs) } });',
          },
        },
        timezone: "UTC",
      }),
    ).rejects.toThrow(/forbidden import/);

    await expect(
      t1.act("create", {
        name: "Broken dry-run",
        brief: "Check board.",
        schedule: null,
        trigger: {
          provider: "watch",
          source: "esm",
          trigger: "WATCH_CONDITION_MET",
          config: {
            script:
              'export default () => { throw new Error("probe crashed"); };',
          },
        },
        timezone: "UTC",
      }),
    ).rejects.toThrow(/probe crashed/);

    expect(t1.w.host.product.routines.store.list()).toHaveLength(0);

    // 2. Seed non-matching tasks: fresh in_review with PR, stale in_review without PR, stale done with PR, stale archived in_review with PR.
    const board = t1.w.host.product.board;
    const ada = await t1.w.agent("Ada");
    const project = await t1.w.project();
    const group = await t1.w.group(project.id, [ada.id], "review-alerts");

    const tFresh = board.create(
      {
        title: "Fresh PR task",
        description: "https://github.com/0xfe-project/eta/pull/101",
        status: "in_review",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );
    const tNoPr = board.create(
      {
        title: "Stale task without PR",
        description: "No pull request URL anywhere.",
        status: "in_review",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );
    const tDone = board.create(
      {
        title: "Stale done task with PR",
        description: "https://github.com/0xfe-project/eta/pull/102",
        status: "done",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );
    const tArchived = board.create(
      {
        title: "Archived stale PR task",
        description: "https://github.com/0xfe-project/eta/pull/103",
        status: "in_review",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );
    board.archive(tArchived.id, { kind: "user", agentId: null });

    const threeDaysAgo = clock.value - 3 * 86_400_000;
    t1.w.host.db
      .query("UPDATE task SET updated_at = ? WHERE id IN (?, ?, ?)")
      .run(threeDaysAgo, tNoPr.id, tDone.id, tArchived.id);
    t1.w.host.db
      .query("UPDATE task SET updated_at = ? WHERE id = ?")
      .run(clock.value - 3_600_000, tFresh.id);

    // 3. Create routine watching stale in_review tasks with GitHub PR URLs.
    const watchScript = `
      import { board } from "eta:watch";
      export default async function check({ now, vars }) {
        const notified = Array.isArray(vars.notified) ? vars.notified : [];
        const seen = new Set(notified);
        const tasks = await board.listTasks({ status: "in_review" });
        const staleTasks = tasks
          .filter(
            (t) =>
              !seen.has(t.id) &&
              now - t.updatedAt > 2 * 86_400_000 &&
              t.prUrls.length > 0 &&
              /github\\.com\\/[^\\s]+\\/pull\\/\\d+/.test(t.text),
          )
          .map((t) => ({
            id: t.id,
            number: t.number,
            title: t.title,
            updatedAt: t.updatedAt,
            prUrls: t.prUrls,
            lastSummary: t.lastSummary,
          }));
        if (staleTasks.length === 0) {
          return { trigger: false, vars: { notified } };
        }
        return {
          trigger: true,
          payload: { staleTasks },
          vars: { notified: [...notified, ...staleTasks.map((t) => t.id)] },
        };
      }
    `;

    const { routine: created } = await t1.act<
      "create",
      { routine: RoutineSummary }
    >("create", {
      name: "Stale Review PR Watcher",
      brief: "Follow up on stale in_review tasks with PR URLs.",
      schedule: null,
      trigger: {
        provider: "watch",
        source: "esm",
        trigger: "WATCH_CONDITION_MET",
        config: {
          script: watchScript,
          intervalMs: 60_000,
          mode: "repeat",
          vars: { notified: [] },
        },
      },
      timezone: "UTC",
    });
    await t1.watch(created.id);
    expect(t1.sections(created.id).info().trigger).toMatchObject({
      provider: "watch",
      source: "esm",
      trigger: "WATCH_CONDITION_MET",
      status: "active",
      lastCheckedAt: clock.value,
      lastEventAt: null,
    });
    expect(runPrompts1).toHaveLength(0);

    // 3b. Updating with an invalid script fails before mutating SQLite and preserves the existing trigger.
    await expect(
      t1.act("update", {
        routineId: created.id,
        trigger: {
          provider: "watch",
          source: "esm",
          trigger: "WATCH_CONDITION_MET",
          config: {
            script:
              'import fs from "node:fs"; export default () => ({ trigger: false, vars: { f: Boolean(fs) } });',
          },
        },
      }),
    ).rejects.toThrow(/forbidden import/);
    expect(t1.sections(created.id).info().trigger?.config.script).toBe(
      watchScript,
    );

    const provider1 = t1.w.host.product.routines.triggers.provider(
      "watch",
    ) as WatchTriggerProvider;

    // 4. Tick with 0 matching tasks -> 0 Captain runs (0 tokens).
    clock.value += 60_000;
    await provider1.tick();
    await until(
      () =>
        t1.sections(created.id).info().trigger?.lastCheckedAt === clock.value,
    );
    expect(runPrompts1).toHaveLength(0);
    expect(t1.sections(created.id).runs()).toHaveLength(0);

    // 5. Add a matching stale in_review task with a PR URL in its comment/lastSummary -> triggers Captain with exact payload.
    const tMatch = board.create(
      {
        title: "Stale PR awaiting merge",
        description: "Waiting for maintainer review.",
        status: "in_review",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );
    board.comment(
      tMatch.id,
      "PR ready at https://github.com/0xfe-project/eta/pull/1536",
      { kind: "agent", agentId: ada.id },
      { deliver: false },
    );
    t1.w.host.db
      .query("UPDATE task SET updated_at = ? WHERE id = ?")
      .run(clock.value - 3 * 86_400_000, tMatch.id);

    clock.value += 60_000;
    await provider1.tick();
    await until(() => t1.sections(created.id).runs()[0]?.status === "sent");

    expect(runPrompts1).toHaveLength(1);
    const prompt = runPrompts1[0]!;
    expect(prompt).toContain(TRIGGER_EVENTS_OPEN);
    expect(prompt).toContain(TRIGGER_EVENTS_CLOSE);
    expect(prompt).toContain("staleTasks");
    expect(prompt).toContain(tMatch.id);
    expect(prompt).toContain("Stale PR awaiting merge");
    expect(prompt).toContain("https://github.com/0xfe-project/eta/pull/1536");
    expect(prompt).not.toContain(tFresh.id);
    expect(prompt).not.toContain(tNoPr.id);
    expect(prompt).not.toContain(tDone.id);
    expect(prompt).not.toContain(tArchived.id);

    // Also add a `once` routine before restart to test `once` persistence across restart.
    const { routine: onceRoutine } = await t1.act<
      "create",
      { routine: RoutineSummary }
    >("create", {
      name: "One-shot blocked alert",
      brief: "Alert once when a task becomes blocked.",
      schedule: null,
      trigger: {
        provider: "watch",
        source: "esm",
        trigger: "WATCH_CONDITION_MET",
        config: {
          script: `
            import { board } from "eta:watch";
            export default async function check() {
              const blocked = await board.listTasks({ status: "blocked" });
              if (blocked.length === 0) return { trigger: false };
              return { trigger: true, payload: { blocked: blocked.map((t) => t.id) } };
            }
          `,
          intervalMs: 60_000,
          mode: "once",
        },
      },
      timezone: "UTC",
    });
    await t1.watch(onceRoutine.id);
    const tBlocked = board.create(
      {
        title: "Blocked once",
        status: "blocked",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );
    clock.value += 60_000;
    await provider1.tick();
    await until(() => t1.sections(onceRoutine.id).runs()[0]?.status === "sent");
    expect(runPrompts1).toHaveLength(2);
    expect(runPrompts1[1]).toContain(tBlocked.id);

    // 6. Restart host on same dataDir -> persisted vars prevent duplicate trigger, and `once` stays disarmed.
    await t1.close();
    closeHost = undefined;

    const runPrompts2: string[] = [];
    const t2 = await startWorld(
      dataDir,
      (request) => {
        if (!isRun(request)) return say("ok");
        if (step(request) === 0) {
          runPrompts2.push(request.last);
          return report("Post-restart check", "Handled.");
        }
        return say("Done.");
      },
      clock,
    );
    closeHost = t2.close;
    await t2.watch(created.id);
    await t2.watch(onceRoutine.id);

    const provider2 = t2.w.host.product.routines.triggers.provider(
      "watch",
    ) as WatchTriggerProvider;
    clock.value += 60_000;
    await provider2.tick();
    await until(
      () =>
        t2.sections(created.id).info().trigger?.lastCheckedAt === clock.value,
    );
    expect(runPrompts2).toHaveLength(0);

    // Verify catalog RPC lists `watch`.
    const catalog = await t2.act<
      "triggers",
      { triggers: TriggerCatalogItem[]; providers: TriggerProviderStatus[] }
    >("triggers", { provider: "watch" });
    expect(catalog.triggers.map((i) => i.trigger)).toEqual([
      "WATCH_CONDITION_MET",
    ]);
    expect(catalog.providers).toEqual([{ provider: "watch", status: "ready" }]);

    // 7. Delete cleans up SettingStore state.
    const settingsStore = new SettingStore(t2.w.host.db);
    expect(settingsStore.get(`watch.trigger.${created.id}`)).toBeDefined();
    await t2.act("delete", { routineId: created.id });
    expect(settingsStore.get(`watch.trigger.${created.id}`)).toBeUndefined();
    await t2.act("delete", { routineId: onceRoutine.id });
    expect(
      settingsStore.get(`watch.trigger.${onceRoutine.id}`),
    ).toBeUndefined();
  });
});
