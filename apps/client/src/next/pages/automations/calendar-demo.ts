import type {
  RoutineSummary,
  RoutineTriggerView,
  RunListing,
} from "@eta/client-contracts";
import { nextRunAfter } from "@eta/client-contracts";
import { UrlScheme } from "nsh";

/** Preview-only ids. These rows are drawn locally and never sent to the host. */
export const DEMO_ROUTINE_PREFIX = "demo-cal-";

export function isDemoRoutine(id: string): boolean {
  return id.startsWith(DEMO_ROUTINE_PREFIX);
}

/** Samples exist only on the local preview. A query string cannot turn them on anywhere else. */
export function demoDefaultForUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname;
  return (
    (host === "127.0.0.1" || host === "localhost" || host === "[::1]") &&
    parsed.port === "18790"
  );
}

/** On only while this page is the 18790 preview. Production addresses stay off. */
export function previewDemoDefault(): boolean {
  const urls: string[] = [];
  try {
    const current = UrlScheme.url();
    if (current) urls.push(current);
  } catch {
    // A test host may have no page address.
  }
  try {
    const href = globalThis.location?.href;
    if (href) urls.push(href);
  } catch {
    // The web runtime does not expose the browser location here.
  }
  return urls.some((url) => demoDefaultForUrl(url));
}

const viewerZone = () => {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

const nextAt = (
  schedule: RoutineSummary["schedule"],
  timezone: string,
  now: number,
): number | null => {
  if (!schedule) return null;
  try {
    return nextRunAfter(schedule, timezone, now) ?? null;
  } catch {
    return null;
  }
};

function run(
  routineId: string,
  status: RunListing["status"],
  now: number,
): RunListing {
  return {
    id: `${routineId}-run`,
    routineId,
    startedBy: "schedule",
    status,
    startedAt: now - 60_000,
    finishedAt: status === "running" ? null : now - 30_000,
    title: null,
    sessionId: null,
  };
}

function trigger(
  fields: Pick<
    RoutineTriggerView,
    "provider" | "source" | "trigger" | "mode"
  > & {
    pollingIntervalMinutes?: number | null;
  },
): RoutineTriggerView {
  return {
    provider: fields.provider,
    source: fields.source,
    trigger: fields.trigger,
    accountId: null,
    config: {},
    instanceId: "demo",
    mode: fields.mode,
    pollingIntervalMinutes: fields.pollingIntervalMinutes ?? null,
    fallbackReason: null,
    status: "active",
    lastError: null,
    lastEventAt: null,
  };
}

interface Seed {
  id: string;
  name: string;
  schedule: RoutineSummary["schedule"];
  trigger?: RoutineTriggerView | null;
  timezone?: string;
  enabled?: boolean;
  unseenFailures?: number;
  run?: RunListing["status"];
}

function finish(seed: Seed, now: number, zone: string): RoutineSummary {
  const enabled = seed.enabled !== false;
  const timezone = seed.timezone ?? zone;
  const id = DEMO_ROUTINE_PREFIX + seed.id;
  return {
    id,
    name: seed.name,
    schedule: seed.schedule,
    trigger: seed.trigger ?? null,
    timezone,
    enabled,
    nextRunAt: enabled ? nextAt(seed.schedule, timezone, now) : null,
    revising: false,
    unseenReports: 0,
    unseenFailures: seed.unseenFailures ?? 0,
    createdAt: now,
    updatedAt: now,
    runs: seed.run ? [run(id, seed.run, now)] : [],
  };
}

/** Enough rows to show every calendar state on the current week, without scheduling a real run. */
export function buildDemoRoutines(now: number): RoutineSummary[] {
  const zone = viewerZone();
  const seeds: Seed[] = [
    { id: "morning", name: "晨报", schedule: { kind: "daily", time: "08:30" } },
    {
      id: "stand-a",
      name: "站会 · 甲",
      schedule: { kind: "daily", time: "09:00" },
    },
    {
      id: "stand-b",
      name: "站会 · 乙",
      schedule: { kind: "daily", time: "09:00" },
    },
    {
      id: "stand-c",
      name: "站会 · 丙",
      schedule: { kind: "daily", time: "09:00" },
    },
    {
      id: "stand-d",
      name: "站会 · 丁",
      schedule: { kind: "daily", time: "09:00" },
    },
    {
      id: "failed",
      name: "失败的巡检",
      schedule: { kind: "daily", time: "10:00" },
      unseenFailures: 1,
      run: "failed",
    },
    {
      id: "paused",
      name: "暂停的周报",
      schedule: { kind: "weekly", days: [3], time: "11:00" },
      enabled: false,
    },
    {
      id: "noon",
      name: "午间汇总",
      schedule: { kind: "daily", time: "12:00" },
    },
    {
      id: "running",
      name: "正在构建",
      schedule: { kind: "daily", time: "14:00" },
      run: "running",
    },
    {
      id: "tuesday",
      name: "周二发布",
      schedule: { kind: "weekly", days: [2], time: "16:00" },
    },
    {
      id: "friday",
      name: "周五回顾",
      schedule: { kind: "weekly", days: [5], time: "17:30" },
    },
    {
      id: "tokyo",
      name: "东京早报",
      schedule: { kind: "daily", time: "09:00" },
      timezone: "Asia/Tokyo",
    },
    {
      id: "night",
      name: "晚间备份",
      schedule: { kind: "daily", time: "21:15" },
    },
    {
      id: "hourly",
      name: "每小时心跳",
      schedule: { kind: "hourly", every: 1 },
    },
    {
      id: "two-hour",
      name: "每两小时同步",
      schedule: { kind: "hourly", every: 2 },
    },
    {
      id: "minute",
      name: "每分钟探测",
      schedule: { kind: "cron", cron: "* * * * *" },
    },
    {
      id: "five",
      name: "一天五次",
      schedule: { kind: "cron", cron: "0 8,10,12,14,16 * * *" },
    },
    {
      id: "broken",
      name: "坏掉的表达式",
      schedule: { kind: "cron", cron: "not a cron" },
    },
    {
      id: "github",
      name: "GitHub 合并",
      schedule: null,
      trigger: trigger({
        provider: "github",
        source: "github",
        trigger: "pull_request",
        mode: "webhook",
      }),
    },
    {
      id: "webhook",
      name: "入站 Webhook",
      schedule: null,
      trigger: trigger({
        provider: "webhook",
        source: "webhook",
        trigger: "inbound",
        mode: "webhook",
      }),
    },
    {
      id: "poll",
      name: "轮询收件箱",
      schedule: null,
      trigger: trigger({
        provider: "github",
        source: "github",
        trigger: "issues",
        mode: "poll",
        pollingIntervalMinutes: 15,
      }),
    },
  ];
  return seeds.map((seed) => finish(seed, now, zone));
}

/** Pause or resume a preview row. Pausing clears `nextRunAt`, the same way the host does. */
export function withDemoEnabled(
  routine: RoutineSummary,
  enabled: boolean,
  now: number,
): RoutineSummary {
  return {
    ...routine,
    enabled,
    nextRunAt: enabled ? nextAt(routine.schedule, routine.timezone, now) : null,
  };
}
