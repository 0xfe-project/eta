import type { MessageView } from "@eta/client-contracts";
import type { uiText } from "../i18n";
import type { light } from "./theme";

export interface CaptainReviewItem {
  id: string;
  kind: string;
  body: string;
  data: Record<string, unknown>;
  detail: string;
}

export type CaptainReviewTone = "attention" | "danger" | "neutral";

export interface CaptainReviewKindMeta {
  label: Parameters<typeof uiText>[0];
  tone: CaptainReviewTone;
}

const kinds: Record<string, CaptainReviewKindMeta> = {
  assignment_settled: { label: "reviewSettled", tone: "neutral" },
  assignment_blocked: { label: "reviewBlocked", tone: "attention" },
  assignment_stalled: { label: "reviewStalled", tone: "attention" },
  assignment_inbox: { label: "reviewInbox", tone: "attention" },
  inbox_decision: { label: "reviewDecision", tone: "attention" },
  inbox_pending: { label: "reviewInboxPending", tone: "attention" },
  task_run_offline: { label: "reviewOffline", tone: "danger" },
  task_run_stuck: { label: "reviewStuck", tone: "danger" },
  task_stalled: { label: "reviewTaskStalled", tone: "attention" },
  task_in_review: { label: "reviewTaskInReview", tone: "neutral" },
  task_blocked: { label: "reviewTaskBlocked", tone: "attention" },
  wake_budget_checkpoint: {
    label: "reviewBudgetCheckpoint",
    tone: "attention",
  },
  task_failure: { label: "reviewFailure", tone: "danger" },
  task_failure_non_retryable: { label: "reviewFailureFinal", tone: "danger" },
  review_failed: { label: "reviewFailed", tone: "danger" },
  inbox_relay_waiting: { label: "reviewWaiting", tone: "attention" },
};

const marks: Record<CaptainReviewTone, keyof typeof light> = {
  danger: "red",
  attention: "warning",
  neutral: "faint",
};

/** Localized label key and severity tone for a Captain review observation kind. */
export function reviewKindMeta(kind: string): CaptainReviewKindMeta {
  return kinds[kind] ?? { label: "reviewOther", tone: "neutral" };
}

/** Palette token key for a Captain review severity tone dot. */
export function reviewToneColor(tone: CaptainReviewTone): keyof typeof light {
  return marks[tone];
}

/** The observations of a Captain review row: structured, or parsed from older text. */
export function reviewItemsOf(
  message: Pick<MessageView, "author" | "data" | "text">,
): CaptainReviewItem[] {
  if (message.author !== "system") return [];
  const structured = message.data.captainReview;
  if (
    structured &&
    typeof structured === "object" &&
    "reviews" in structured &&
    Array.isArray(structured.reviews)
  )
    return structured.reviews.flatMap((value: unknown) => {
      if (!value || typeof value !== "object") return [];
      const source = value as Record<string, unknown>;
      if (typeof source.body !== "string") return [];
      const data =
        source.data && typeof source.data === "object"
          ? (source.data as Record<string, unknown>)
          : {};
      return [
        {
          id: typeof source.id === "string" ? source.id : source.body,
          kind: typeof source.kind === "string" ? source.kind : "",
          body: source.body,
          data,
          detail:
            typeof source.detail === "string"
              ? source.detail
              : JSON.stringify(data, null, 2),
        },
      ];
    });
  const open = message.text.indexOf("<captain-review>");
  const close = message.text.lastIndexOf("</captain-review>");
  if (open < 0 || close <= open) return [];
  const source = message.text.slice(open + "<captain-review>".length, close);
  const headers = [...source.matchAll(/^(\d+)\. \[([^\]]+)\]\s?/gm)];
  return headers.map((header, index) => {
    const start = (header.index ?? 0) + header[0].length;
    const end = headers[index + 1]?.index ?? source.length;
    const content = source.slice(start, end).trim();
    const detailAt = content.indexOf("\n{");
    const detail = detailAt < 0 ? "" : content.slice(detailAt + 1).trim();
    let data: Record<string, unknown> = {};
    try {
      const parsed: unknown = detail ? JSON.parse(detail) : {};
      if (parsed && typeof parsed === "object")
        data = parsed as Record<string, unknown>;
    } catch {
      // A truncated detail still leaves the readable body.
    }
    return {
      id: `${header[1]}:${header[2]}`,
      kind: header[2]!,
      body: detailAt < 0 ? content : content.slice(0, detailAt).trim(),
      data,
      detail,
    };
  });
}
