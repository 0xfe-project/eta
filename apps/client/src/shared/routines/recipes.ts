import type {
  RoutineFields,
  RoutineSchedule,
  RoutineScriptExecution,
  RoutineTrigger,
} from "@eta/client-contracts";
import { formatLocale } from "../../i18n";

export type StarterRecipeId =
  | "hybrid-pr-close"
  | "guard-ci-triage"
  | "pure-code-migration-guard"
  | "weekly-changelog-digest";

type StarterRecipeMode = "hybrid" | "code-guard-agent" | "pure-code";

export interface LocalizedPair {
  en: string;
  zh: string;
}

export interface StarterRecipe {
  id: StarterRecipeId;
  mode: StarterRecipeMode;
  icon: "workflow" | "captain" | "terminal";
  hue: "violet" | "warning" | "darkSlate" | "teal";
  title: LocalizedPair;
  description: LocalizedPair;
  brief: LocalizedPair;
  schedule: RoutineSchedule;
  trigger: RoutineTrigger | null;
  execution: RoutineScriptExecution;
}

export const STARTER_RECIPES: readonly StarterRecipe[] = [
  {
    id: "hybrid-pr-close",
    mode: "hybrid",
    icon: "workflow",
    hue: "violet",
    title: {
      en: "Close tasks with merged PRs hourly",
      zh: "每小时关闭 PR 已合并的任务",
    },
    description: {
      en: "Scan in_review tasks, verify PR merge status with Captain, mark merged tasks done, and report.",
      zh: "扫描 in_review 任务，核对合并状态后自动关闭并汇报。",
    },
    brief: {
      en: "Review in_review tasks across the board, verify merged PRs before marking them done, and report closures.",
      zh: "扫描看板上的 in_review 任务，逐条核对 PR 已合并到默认分支后标为 done 并汇报。",
    },
    schedule: { kind: "hourly", every: 1 },
    trigger: null,
    execution: {
      mode: "script",
      writes: ["tasks.update", "conversations.post"],
      budgets: { maxAiCalls: 3, maxWrites: 20, maxDurationMs: 300_000 },
      script: `import { routine } from "eta:routine";
import { ai } from "eta:ai";

export async function run() {
  const tasks = await routine.step("Scan board in_review tasks", async (step) => {
    const list = await routine.tasks.list({ status: "in_review" });
    step.setTitle(\`Scan board in_review tasks (\${list.length})\`);
    step.log(\`$ tasks.list --status in_review => \${list.length}\`);
    return list;
  });

  const audit = await ai.agent("Captain", {
    title: "Captain · Verify merged PRs & close tasks",
    when: tasks.length > 0,
    skipReason: "No in_review tasks waiting on PR merge",
    prompt: "Verify each task's linked PR via github_pr; update only tasks merged into the default branch to done and summarize.",
    input: tasks.map((t) => ({ id: t.id, number: t.number, title: t.title, description: t.description })),
    schema: { closedCount: "number", summary: "string" },
  });

  await routine.step("Summarize merged task closures", { when: tasks.length > 0 }, (step) => {
    const count = audit?.output?.closedCount ?? 0;
    step.log(\`$ summary --closed \${count}\`);
    return { scanned: tasks.length, closed: count };
  });

  if (!audit) return routine.noNews();
  return routine.report(
    \`Merged PR audit (\${tasks.length} scanned)\`,
    audit.output?.summary || audit.text || "Completed merged PR audit.",
  );
}
`,
    },
  },
  {
    id: "guard-ci-triage",
    mode: "code-guard-agent",
    icon: "captain",
    hue: "warning",
    title: {
      en: "Auto-triage failed PR CI checks",
      zh: "PR CI 失败自动分诊",
    },
    description: {
      en: "Probe open PR & task checks in JS; wake Captain only when a red failure is detected.",
      zh: "JS 探测失败检查，仅在命中红单时唤醒 Agent 排查。",
    },
    brief: {
      en: "Check open PR checks every 15 minutes and wake Captain only when a CI check fails.",
      zh: "每 15 分钟用 JS 探测 open PR 的 CI 状态，仅在命中新红单时唤醒 Agent 排查日志。",
    },
    schedule: { kind: "cron", cron: "*/15 * * * *" },
    trigger: null,
    execution: {
      mode: "script",
      writes: ["tasks.comment"],
      budgets: { maxAiCalls: 2, maxWrites: 10, maxDurationMs: 300_000 },
      script: `import { routine } from "eta:routine";
import { ai } from "eta:ai";

const PR_URL_RE = /https?:\\/\\/github\\.com\\/[\\w.-]+\\/[\\w.-]+\\/pull\\/\\d+/gi;

export async function run() {
  const failed = await routine.step("Probe open PR & task checks", async (step) => {
    const reviewTasks = await routine.tasks.list({ status: "in_review" });
    const hits = [];
    for (const task of reviewTasks) {
      const urls = String(task.description ?? "").match(PR_URL_RE) ?? [];
      for (const url of urls.slice(0, 3)) {
        try {
          const status = await routine.github.prStatus(url);
          if ((status?.summary?.fail ?? 0) > 0) {
            hits.push({ taskNumber: task.number, url, fail: status.summary.fail });
          }
        } catch {
          step.log(\`$ skip unreachable PR \${url}\`);
        }
      }
    }
    step.setTitle(\`Probe open PR & task checks (\${hits.length} failed)\`);
    return { checked: reviewTasks.length, failed: hits };
  });

  const diagnosis = await ai.agent("Captain", {
    title: "Captain · Diagnose failed CI logs",
    when: failed.failed.length > 0,
    skipReason: "All checks green · skipped agent wake",
    prompt: "Inspect the failing PR checks and leave concise root-cause notes on the corresponding tasks.",
    input: failed.failed,
  });

  if (!diagnosis) return routine.noNews();
  return routine.report(
    \`CI triage (\${failed.failed.length} failing)\`,
    diagnosis.text || "Completed CI triage.",
  );
}
`,
    },
  },
  {
    id: "pure-code-migration-guard",
    mode: "pure-code",
    icon: "terminal",
    hue: "darkSlate",
    title: {
      en: "Nightly frozen migration guard",
      zh: "夜间 Migration 冻结守卫",
    },
    description: {
      en: "Pure script check for frozen migration or schema anomalies; exits silently with 0 tokens when clean.",
      zh: "纯脚本校验迁移文件，无异常静默退出。",
    },
    brief: {
      en: "Run a zero-token nightly check for frozen migration edits and stay silent when clean.",
      zh: "每天 02:00 执行纯脚本冻结迁移检查，无异常静默退出。",
    },
    schedule: { kind: "daily", time: "02:00" },
    trigger: null,
    execution: {
      mode: "script",
      writes: [],
      budgets: { maxAiCalls: 0, maxWrites: 0, maxDurationMs: 60_000 },
      script: `import { routine } from "eta:routine";

export async function run() {
  const result = await routine.step("scripts/check-migrations-frozen.sh", async (step) => {
    const tasks = await routine.tasks.list();
    const flagged = tasks.filter((task) => {
      const text = \`\${task.title ?? ""} \${task.description ?? ""}\`.toLowerCase();
      return task.status !== "done" && text.includes("migration") && text.includes("frozen");
    });
    step.log(\`$ check-migrations-frozen --scanned \${tasks.length}\`);
    return { exitCode: flagged.length > 0 ? 1 : 0, status: flagged.length > 0 ? "alert" : "no_news", flagged: flagged.map((t) => ({ number: t.number, title: t.title })) };
  });

  if (result.exitCode === 0) return routine.noNews();
  return routine.report(
    \`Frozen migration alert (\${result.flagged.length})\`,
    result.flagged.map((item) => \`- #\${item.number}: \${item.title}\`).join("\\n"),
  );
}
`,
    },
  },
  {
    id: "weekly-changelog-digest",
    mode: "hybrid",
    icon: "workflow",
    hue: "teal",
    title: {
      en: "Weekly changelog & release summary",
      zh: "每周 Changelog 汇总",
    },
    description: {
      en: "Collect tasks shipped this week every Friday and draft a structured release brief.",
      zh: "周五自动整理本周合入的 PR 并生成发版简报。",
    },
    brief: {
      en: "Collect completed tasks from the past 7 days every Friday and publish a concise release brief.",
      zh: "每周五整理过去 7 天完成的任务，生成结构化的发版简报。",
    },
    schedule: { kind: "weekly", days: [5], time: "17:00" },
    trigger: null,
    execution: {
      mode: "script",
      writes: ["artifacts.publish"],
      budgets: { maxAiCalls: 2, maxWrites: 2, maxDurationMs: 300_000 },
      script: `import { routine } from "eta:routine";
import { ai } from "eta:ai";

const WEEK_MS = 7 * 86_400_000;

export async function run() {
  const shipped = await routine.step("Collect tasks shipped this week", async (step) => {
    const done = await routine.tasks.list({ status: "done" });
    const since = (routine.ctx?.now ?? Date.now()) - WEEK_MS;
    const recent = done.filter((task) => Number(task.updatedAt ?? task.createdAt ?? 0) >= since);
    step.setTitle(\`Collect tasks shipped this week (\${recent.length})\`);
    step.log(\`$ tasks.list --status done --since 7d => \${recent.length}\`);
    return recent;
  });

  const digest = await ai.agent("Captain", {
    title: "Captain · Compile weekly changelog",
    when: shipped.length > 0,
    skipReason: "No newly completed tasks in the last 7 days",
    prompt: "Group the completed tasks into concise release notes covering features, fixes, and follow-ups.",
    input: shipped.map((t) => ({ number: t.number, title: t.title })),
  });

  if (!digest) return routine.noNews();
  return routine.report(
    \`Weekly changelog (\${shipped.length} shipped)\`,
    digest.text || "Weekly changelog ready.",
  );
}
`,
    },
  },
];

/** Pick the localized string for a Starter Recipe pair. */
export function recipeText(
  pair: LocalizedPair,
  locale = formatLocale(),
): string {
  return locale.startsWith("zh") ? pair.zh : pair.en;
}

/** Materialize a Starter Recipe into localized `RoutineFields` ready for `RuleConfigView` or `routines.create`. */
export function resolveStarterRecipe(
  recipe: StarterRecipe,
  timezone = new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  locale = formatLocale(),
): RoutineFields & { execution: RoutineScriptExecution } {
  const execution: RoutineScriptExecution = {
    mode: "script",
    script: recipe.execution.script,
    writes: [...(recipe.execution.writes ?? [])],
    ...(recipe.execution.budgets
      ? { budgets: { ...recipe.execution.budgets } }
      : {}),
  };
  return {
    name: recipeText(recipe.title, locale),
    brief: recipeText(recipe.brief, locale),
    conversationId: null,
    schedule:
      recipe.schedule.kind === "weekly"
        ? { ...recipe.schedule, days: [...recipe.schedule.days] }
        : { ...recipe.schedule },
    trigger: recipe.trigger ? { ...recipe.trigger } : null,
    execution,
    timezone,
  };
}
