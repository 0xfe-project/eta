import { signal, Storage } from "nsh";
import { activeReply } from "./member-status";

// design-value: ~11 lines of 22px desktop prose preview on 4px grid
export const COLLAPSED_REPLY_DESKTOP_MAX_HEIGHT = 240;
// design-value: ~10 lines of 20-21px phone prose preview on 4px grid
export const COLLAPSED_REPLY_PHONE_MAX_HEIGHT = 208;

const LONG_REPLY_DESKTOP_MIN_LINES = 18;
const LONG_REPLY_PHONE_MIN_LINES = 16;
const DESKTOP_COLS_PER_LINE = 68;
const PHONE_COLS_PER_LINE = 38;
const KEEP_REPLY_COLLAPSE_CHOICES = 500;
const COLLAPSED_REPLY_VIEWPORT_TOP_MARGIN = 56;

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const DIRECTIVE_RE = /^ {0,3}:{3,}/;
const HEADING_RE = /^ {0,3}#{1,6}\s/;
const INLINE_LINK_RE = /!?\[([^\]]*)\]\([^)]*\)/g;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

function isWideCodePoint(code: number): boolean {
  return (
    code >= 0x2e80 &&
    (code <= 0x9fff ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xff60))
  );
}

function displayColumns(line: string): number {
  let cols = 0;
  for (const ch of line) {
    const code = ch.codePointAt(0) ?? 0;
    cols += isWideCodePoint(code) ? 2 : 1;
  }
  return cols;
}

/**
 * Estimates rendered visual line count for an Agent's final Markdown reply
 * deterministically without measuring DOM layout during list virtualization.
 */
export function estimateReplyVisualLines(text: string, phone: boolean): number {
  const normalized = text.replace(/\r\n?/g, "\n").trimEnd();
  if (!normalized.trim()) return 0;

  const colsPerLine = phone ? PHONE_COLS_PER_LINE : DESKTOP_COLS_PER_LINE;
  const lines = normalized.split("\n");
  let total = 0;
  let fence: string | undefined;
  let inBlankRun = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (!inBlankRun) {
        total += 0.5;
        inBlankRun = true;
      }
      continue;
    }
    inBlankRun = false;

    const fenceMatch = FENCE_RE.exec(rawLine)?.[1];
    if (fence) {
      if (
        fenceMatch &&
        fenceMatch[0] === fence[0] &&
        fenceMatch.length >= fence.length &&
        !trimmed.slice(fenceMatch.length).trim()
      ) {
        fence = undefined;
      }
      total +=
        fenceMatch && !fence
          ? 0.5
          : Math.max(1, Math.ceil(displayColumns(rawLine) / colsPerLine));
      continue;
    }

    if (fenceMatch) {
      fence = fenceMatch;
      total += 0.5;
      continue;
    }

    if (DIRECTIVE_RE.test(rawLine)) {
      total += 0.5;
      continue;
    }

    const visibleLine = rawLine.replace(INLINE_LINK_RE, "$1");
    const wrapped = Math.max(
      1,
      Math.ceil(displayColumns(visibleLine) / colsPerLine),
    );
    total += wrapped;

    if (HEADING_RE.test(rawLine)) {
      total += 0.4;
    }
  }

  return total;
}

/**
 * True only for finished (or stopped) Agent replies long enough to warrant
 * an expand/collapse control. Actively streaming/working and failed replies never collapse.
 */
export function isCollapsibleAgentReply(params: {
  text: string;
  status: string;
  phone: boolean;
}): boolean {
  if (activeReply(params.status) || params.status === "failed") return false;
  if (!params.text.trim()) return false;
  const minLines = params.phone
    ? LONG_REPLY_PHONE_MIN_LINES
    : LONG_REPLY_DESKTOP_MIN_LINES;
  return estimateReplyVisualLines(params.text, params.phone) >= minLines;
}

/** Maximum height (px) for a collapsed completed Agent reply body. */
export function collapsedReplyMaxHeight(phone: boolean): number {
  return phone
    ? COLLAPSED_REPLY_PHONE_MAX_HEIGHT
    : COLLAPSED_REPLY_DESKTOP_MAX_HEIGHT;
}

/**
 * Builds a bottom fade gradient from pure 0-alpha of the exact background hex
 * to opaque so light canvases never fade through muddy gray/transparent black.
 */
export function canvasFadeGradient(backgroundHex: string): string {
  if (HEX_COLOR_RE.test(backgroundHex)) {
    return `linear-gradient(to bottom, ${backgroundHex}00, ${backgroundHex} 92%)`;
  }
  return `linear-gradient(to bottom, transparent, ${backgroundHex} 92%)`;
}

// Both skins share this device preference. When off, long-reply collapsing is disabled in chat.
const autoCollapseKey = "eta.messages.autoCollapseLongReplies";
const autoCollapse = signal<boolean | undefined>(undefined);
void Storage.getItem(autoCollapseKey)
  .then((stored) => {
    // Don't overwrite a choice made while the stored value was loading.
    if (autoCollapse() === undefined) autoCollapse.set(stored === "true");
  })
  .catch(() => {});

const createFlag = () => signal<boolean | undefined>(undefined);
const replyChoices = new Map<string, ReturnType<typeof createFlag>>();

export function autoCollapseLongReplies(): boolean {
  return autoCollapse() ?? false;
}

export function setAutoCollapseLongReplies(enabled: boolean): void {
  autoCollapse.set(enabled);
  if (!enabled) replyChoices.clear();
  void Storage.setItem(autoCollapseKey, String(enabled)).catch(() => {});
}

function entryFor(messageId: string): ReturnType<typeof createFlag> {
  let state = replyChoices.get(messageId);
  if (!state) {
    state = createFlag();
    replyChoices.set(messageId, state);
    if (replyChoices.size > KEEP_REPLY_COLLAPSE_CHOICES) {
      const oldest = replyChoices.keys().next().value;
      if (oldest !== undefined) replyChoices.delete(oldest);
    }
  }
  return state;
}

/** Untouched replies start collapsed while the feature is enabled, and always stay expanded when off. */
export function replyExpanded(messageId: string): boolean {
  if (!autoCollapseLongReplies()) return true;
  return entryFor(messageId)() ?? false;
}

/** Sets expand/collapse state for a single reply id without notifying sibling rows. */
export function setReplyExpanded(messageId: string, expanded: boolean): void {
  const existing = replyChoices.get(messageId);
  if (existing) {
    replyChoices.delete(messageId);
    replyChoices.set(messageId, existing);
    existing.set(expanded);
    return;
  }
  const state = entryFor(messageId);
  state.set(expanded);
}

/** Toggles expand/collapse state for a reply id and returns the new expanded state. */
export function toggleReplyExpanded(messageId: string): boolean {
  const next = !replyExpanded(messageId);
  setReplyExpanded(messageId, next);
  return next;
}

/** Clears all per-message expand/collapse state (used by tests). */
export function resetReplyCollapses(): void {
  replyChoices.clear();
}

/**
 * On web, when collapsing a long reply whose top scrolled above the viewport header,
 * nudge the collapsed reply back into view after layout shrinks.
 */
export function keepCollapsedReplyInView(node: unknown): void {
  if (!node || typeof node !== "object") return;
  const el = node as {
    getBoundingClientRect?: () => { top: number };
    scrollIntoView?: (options?: { block?: "nearest" | "start" }) => void;
  };
  if (
    typeof el.getBoundingClientRect !== "function" ||
    typeof el.scrollIntoView !== "function"
  ) {
    return;
  }
  setTimeout(() => {
    try {
      const rect = el.getBoundingClientRect?.();
      if (rect && rect.top < COLLAPSED_REPLY_VIEWPORT_TOP_MARGIN) {
        el.scrollIntoView?.({ block: "nearest" });
      }
    } catch {
      // Ignore detached nodes during unmount or list recycling.
    }
  }, 0);
}
