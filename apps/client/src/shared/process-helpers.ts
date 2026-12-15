import type {
  BackgroundTaskView,
  LogBlock,
  MessageView,
  RunBlock,
  ToolBlock,
} from "@eta/client-contracts";
import { savedSteps } from "@eta/client-contracts";
import { uiText } from "../i18n";
import { toolDescription } from "./run-timing";

/** Tools whose input, given as a string, is a shell command line. */
const SHELL_TOOLS =
  /^(?:\$|bash|sh|zsh|shell|terminal|exec|exec_command|command|command_execution|commandexecution|run_command|local_shell)$/i;

/** Resolves a tool call's display name and one-line argument detail. */
export function toolTitle(tool: ToolBlock): { name: string; detail: string } {
  if (
    tool.name === "esmrun" &&
    tool.details &&
    typeof tool.details === "object" &&
    "effects" in tool.details &&
    Array.isArray(tool.details.effects)
  ) {
    const actions = tool.details.effects.filter(
      (effect) =>
        effect &&
        typeof effect.name === "string" &&
        ["view", "search", "edit"].includes(effect.name) &&
        typeof effect.detail === "string",
    );
    if (actions.length === 1) {
      const action = actions[0]!;
      return {
        name: String(action.name),
        detail: toolDescription(action.detail),
      };
    }
  }
  return { name: tool.name, detail: toolDescription(tool.input) };
}

/** Counts tool calls by kind, most frequent first, ties broken alphabetically. */
export function toolTally(
  steps: readonly RunBlock[],
): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const step of steps) {
    if (step.type !== "tool") continue;
    const { name } = toolTitle(step);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) =>
      a.count !== b.count ? b.count - a.count : a.name < b.name ? -1 : 1,
    );
}

/** Builds a single-line tally string for `ProcessTally` with up to `kinds` named tool groups. */
export function formatProcessTally(
  countText: string,
  tally: readonly { name: string; count: number }[],
  kinds: number,
  formatToolCount: (entry: { name: string; count: number }) => string,
  formatMore: (count: number) => string,
): string {
  const named = tally.slice(0, kinds);
  const rest = tally.length - named.length;
  return [
    countText,
    ...named.map((kind) => formatToolCount(kind)),
    ...(rest > 0 && kinds > 0 ? [formatMore(rest)] : []),
  ].join(" · ");
}

/** Number of countable process steps (excludes user-steer markers). */
export function processStepCount(steps: readonly RunBlock[]): number {
  return steps.filter((step) => step.type !== "steer").length;
}

/** Steps shown in the live process window: brief mode shows only intermediate text notes. */
export function shownProcessSteps(
  steps: readonly RunBlock[],
  brief: boolean,
): RunBlock[] {
  return brief ? steps.filter((step) => step.type === "text") : [...steps];
}

/** Language hint for rendering a tool call's input as a fenced code block. */
export function toolInputLanguage(name: string, input: unknown): string {
  if (typeof input !== "string") return "json";
  return SHELL_TOOLS.test(name) ? "bash" : "";
}

/** Formats a tool call's input as readable text (JSON indented by 2, or raw string). */
export function toolInputText(input: unknown): string {
  return typeof input === "string" ? input : JSON.stringify(input, null, 2);
}

/** Whether a tool input value is non-empty and worth rendering in the detail modal. */
export function hasToolInput(input: unknown): boolean {
  if (input === undefined || input === null) return false;
  if (typeof input === "string") return input.length > 0;
  if (Array.isArray(input)) return input.length > 0;
  if (typeof input === "object") return Object.keys(input).length > 0;
  return true;
}

/** Saved process steps + final answer formatted as `LogBlock[]` when session rows are gone. */
export function savedRunLog(reply: MessageView): LogBlock[] {
  const steps = savedSteps({
    thinking: reply.thinking ?? "",
    data: reply.data ?? {},
  }).filter(
    (block): block is Exclude<typeof block, { type: "steer" }> =>
      block.type !== "steer",
  );
  return reply.status !== "failed" && reply.text
    ? [...steps, { type: "text", id: "answer", text: reply.text }]
    : steps;
}

/** Formats a finished run's duration (`13m 47s`) or a running clock (`1:04:17`). */
export function formatRunLength(ms: number, clockFace: boolean): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (clockFace)
    return h
      ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
      : `${m}:${String(s).padStart(2, "0")}`;
  if (h) return `${h}h ${m}m`;
  return m ? `${m}m ${s}s` : `${s}s`;
}

/** Localized i18n keys for background task status labels. */
export const BG_TASK_STATUS_KEYS: Record<
  BackgroundTaskView["status"],
  "running" | "backgroundPending" | "backgroundPaused"
> = {
  running: "running",
  pending: "backgroundPending",
  paused: "backgroundPaused",
};

/** Formats how long a background task has been running ("12 s", "4 min", or "1 h 12 min"). */
export function formatBackgroundElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return uiText("backgroundSeconds", { count: seconds });
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return uiText("taskMinutes", { count: minutes });
  return `${uiText("taskHours", { count: Math.floor(minutes / 60) })} ${uiText("taskMinutes", { count: minutes % 60 })}`;
}
