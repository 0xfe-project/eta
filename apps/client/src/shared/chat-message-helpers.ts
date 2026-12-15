import type { MessageView } from "@eta/client-contracts";
import { uiText } from "../i18n";
import { problemHasDetail, problemReason } from "../services/problem-text";
import { llmProblemText } from "./llm-problem";

/** Failures of the host or member environment that affect every waiting reply at once. */
const environmentFailures = new Set(["restart", "unavailable"]);

/** Mapping from host failure codes to localized message keys. */
const failureReasons: Record<string, Parameters<typeof uiText>[0]> = {
  restart: "replyRestart",
  run_failed: "runGenericFailure",
  unavailable: "replyUnavailable",
  gone: "replyGone",
};

/**
 * Failed replies whose next reply from the same member failed in the same
 * environment-wide way: those display "same reason as below" instead of repeating it.
 */
export function sameFailureAsNext(rows: readonly MessageView[]): Set<string> {
  const replies = rows.filter(
    (message) => message.author === "agent" && message.kind === "message",
  );
  const ids = new Set<string>();
  replies.forEach((message, index) => {
    const next = replies[index + 1];
    const code = String(message.data?.code ?? "");
    if (
      message.status === "failed" &&
      environmentFailures.has(code) &&
      next?.agentId === message.agentId &&
      next.status === "failed" &&
      next.data?.code === code
    ) {
      ids.add(message.id);
    }
  });
  return ids;
}

/**
 * Formats a failed reply into a concise localized summary plus optional expandable raw diagnostics
 * so technical codes, HTTP statuses, or stacks are hidden behind a toggle by default.
 */
export function failedReplyDetails(
  message: MessageView,
  sameAsNext: boolean,
): { summary: string; rawDetail?: string } {
  if (sameAsNext) {
    return { summary: uiText("replySameFailure") };
  }
  const code = String(message.data?.code ?? "");
  const reasonKey = failureReasons[code] ?? "replyFailed";
  const problem = message.data?.problem as
    | {
        code?: unknown;
        message?: unknown;
        params?: { provider?: string };
      }
    | undefined;
  const gatewayProblem =
    problem && typeof problem.code === "string"
      ? llmProblemText({
          code: problem.code,
          message: typeof problem.message === "string" ? problem.message : "",
          params: problem.params,
        })
      : "";
  const detail =
    code === "restart" || !message.text ? "" : problemReason(message.text);
  const summaryParts = [uiText(reasonKey), gatewayProblem || detail].filter(
    Boolean,
  );
  const summary = summaryParts.join(" ");
  const raw = code === "restart" ? "" : (message.text ?? "").trim();
  const hasExtraRaw = Boolean(raw) && (problemHasDetail(raw) || raw !== detail);
  return hasExtraRaw ? { summary, rawDetail: raw } : { summary };
}

/**
 * Resolves the originating user message that triggered a failed or completed assistant reply
 * so Retry re-sends the exact prompt text and target mention cleanly.
 */
export function findRetryPromptSource(
  rows: readonly MessageView[],
  reply: MessageView,
): MessageView | undefined {
  const replyIndex = rows.findIndex((entry) => entry.id === reply.id);
  const direct = rows.find(
    (entry) =>
      entry.author === "user" &&
      (entry.id === reply.replyToId || entry.id === reply.rootMessageId),
  );
  if (direct) return direct;
  return rows
    .slice(0, replyIndex >= 0 ? replyIndex : rows.length)
    .findLast((entry) => entry.author === "user");
}
