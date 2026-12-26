import type { AuthorItem, FrameStyle, TranscriptItem } from "../contract";
import type { DrawContext, DrawnItem } from "./context";
import type { RenderMessageKey } from "./messages";
import { agentColour } from "./agent-colour";
import { frameStyle } from "./frame-style";
import { concat, NO_LINES, prefixed, slice, wrapped } from "./lines";
import { providerError } from "./provider-error";

type OutcomeItem = Extract<TranscriptItem, { kind: "outcome" }>;
type NoticeItem = Extract<TranscriptItem, { kind: "notice" }>;

const ERROR_LINES = 3;

export function drawAuthor(
  item: AuthorItem,
  context: DrawContext,
): DrawnItem & { frame: FrameStyle } {
  const { styles, theme, width } = context;
  const colour = agentColour(item.agentId, item.members, theme.agents);
  return {
    lines: wrapped(`● ${item.name}`, width, (line) =>
      styles.bold(styles.accent(line)),
    ),
    source: item.name,
    foldable: false,
    frame: frameStyle(item.name, colour, styles),
  };
}

const FAILURE_REASONS: Readonly<Record<string, RenderMessageKey>> = {
  restart: "failedRestart",
  run_failed: "failedRunFailed",
  unavailable: "failedUnavailable",
  gone: "failedGone",
};

const STOP_REASONS: Readonly<Record<string, RenderMessageKey>> = {
  stop_unanswered: "stoppedUnanswered",
  stop_unreachable: "stoppedUnreachable",
  link_lost: "stoppedLinkLost",
  restart: "stoppedRestart",
};

export function drawOutcome(
  item: OutcomeItem,
  context: DrawContext,
): DrawnItem {
  const { styles, t, width, expanded } = context;
  const paint = item.outcome === "stopped" ? styles.warning : styles.error;
  const summary = providerError(item.text);
  const words = outcomeWords(
    summary === undefined ? item : { ...item, text: summary },
    t,
  );
  const hint = item.retry === true ? t("retryHint") : undefined;
  const whole = wrapped(words, width, paint);
  const hidden = expanded ? 0 : whole.plain.length - ERROR_LINES;
  const original =
    expanded && summary !== undefined
      ? wrapped(item.text, width, styles.muted)
      : NO_LINES;
  const body =
    hidden > 0
      ? concat(
          slice(whole, 0, ERROR_LINES),
          wrapped(
            hidden === 1 ? t("moreLine") : t("moreLines", { count: hidden }),
            width,
            styles.muted,
          ),
        )
      : whole;
  const lines =
    hint === undefined
      ? concat(body, original)
      : hidden > 0 || original.plain.length > 0
        ? concat(body, original, wrapped(hint, width, paint))
        : wrapped(`${words} · ${hint}`, width, paint);
  const full = outcomeWords(item, t);
  return {
    lines,
    source: hint === undefined ? full : `${full} · ${hint}`,
    foldable: summary !== undefined || whole.plain.length > ERROR_LINES,
  };
}

function outcomeWords(item: OutcomeItem, t: DrawContext["t"]): string {
  if (item.outcome === "stopped") {
    const code = item.code ?? "";
    const reason = Object.hasOwn(STOP_REASONS, code)
      ? STOP_REASONS[code]
      : undefined;
    return reason === undefined
      ? t("stopped")
      : `${t("stopped")} · ${t(reason, { error: item.text })}`;
  }
  if (item.outcome === "run-error")
    return `✗ ${item.text === "" ? t("runError") : item.text}`;
  const code = item.code ?? "";
  const known = Object.hasOwn(FAILURE_REASONS, code)
    ? FAILURE_REASONS[code]
    : undefined;
  const reason = t(known ?? "failedUnknown");
  const detail = code === "restart" || item.text === "" ? "" : `: ${item.text}`;
  return `✗ ${reason}${detail}`;
}

export function drawNotice(item: NoticeItem, context: DrawContext): DrawnItem {
  const { styles } = context;
  const paint = item.tone === "warning" ? styles.warning : styles.muted;
  return {
    lines: prefixed(paint("·"), context.width, (width) =>
      wrapped(item.text, width, paint),
    ),
    source: item.text,
    foldable: false,
  };
}
