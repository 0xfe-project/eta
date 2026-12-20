/**
 * ACP permission confirmation helpers and observable non-interactive confirmation diagnostics.
 *
 * Security invariants:
 * - Only `allow_once` may grant permission; missing `allow_once` NEVER escalates to `allow_always`.
 * - Every decision binds strictly to an `optionId` from the current `session/request_permission`.
 * - Duplicate/conflicting `optionId`s or empty/unusable option lists default to not granted (`cancelled`).
 * - Only an exact single selection of `PERMISSION_ALLOW_ONCE` grants permission; freeform text,
 *   multi-selection, unrecognized values, or dismissal never grant permission.
 * - Unforwarded non-interactive confirmation blocks (when an agent requires interactive
 *   confirmation without sending a processable ACP `session/request_permission` request) never
 *   fabricate approvals, retry, or bypass hooks.
 */
import type {
  PermissionOption,
  RequestPermissionResponse,
  ToolCallUpdate,
} from "@agentclientprotocol/sdk";
import type { InboxResponse } from "@eta/client-contracts";
import type { AskPayload } from "@eta/core/session";

/** Prefix for ACP permission questions in Eta's session ask channel and Inbox. */
export const ACP_PERMISSION_QUESTION_PREFIX = "acp-permission:";

/** Trusted single-use approval action label shown in the Inbox card. */
export const PERMISSION_ALLOW_ONCE = "Allow once";

/** Trusted denial action label shown in the Inbox card. */
export const PERMISSION_DENY = "Deny";

export const CANCELLED_PERMISSION: RequestPermissionResponse = {
  outcome: { outcome: "cancelled" },
};

export interface BoundAllowOnceChoice {
  readonly label: string;
  readonly option: PermissionOption;
}

export interface BoundPermissionOptions {
  /** One or more explicitly distinguishable `allow_once` choices presented to the user. */
  readonly allowChoices: readonly BoundAllowOnceChoice[];
  /** Bound `reject_once` option when unambiguous (exactly one); undefined otherwise. */
  readonly rejectOnce: PermissionOption | undefined;
}

export type PermissionSelectionResult =
  | { readonly ok: true; readonly bound: BoundPermissionOptions }
  | { readonly ok: false; readonly reason: string };

export interface ResolvedPermissionAnswer {
  readonly response: RequestPermissionResponse;
  readonly allowed: boolean;
  readonly reason?: string;
}

const MAX_TOOL_LABEL_CHARS = 120;
const MAX_OPTION_NAME_CHARS = 80;
const MAX_INPUT_PREVIEW_CHARS = 400;
const MAX_LOCATIONS_SHOWN = 5;

/**
 * Validate and bind the options from one `session/request_permission` request.
 *
 * Never escalates to `allow_always` when `allow_once` is missing, never silently picks the first
 * option when multiple `allow_once` choices are present, and rejects duplicate `optionId`s or
 * indistinguishable multi-option labels so an ambiguous list cannot authorize an unintended action.
 */
export function selectPermissionOptions(
  options: readonly PermissionOption[] | undefined,
): PermissionSelectionResult {
  if (!Array.isArray(options) || options.length === 0) {
    return {
      ok: false,
      reason:
        "Permission not granted: the agent provided no permission options.",
    };
  }
  const seenIds = new Set<string>();
  const allowOnceOptions: PermissionOption[] = [];
  const rejectOnceOptions: PermissionOption[] = [];
  let hasAllowAlways = false;
  for (const option of options) {
    if (
      option === null ||
      typeof option !== "object" ||
      typeof option.optionId !== "string" ||
      option.optionId.length === 0
    ) {
      return {
        ok: false,
        reason:
          "Permission not granted: the agent provided an invalid permission option without a valid optionId.",
      };
    }
    if (seenIds.has(option.optionId)) {
      return {
        ok: false,
        reason: `Permission not granted: duplicate permission optionId "${option.optionId}" in request.`,
      };
    }
    seenIds.add(option.optionId);
    if (option.kind === "allow_once") {
      allowOnceOptions.push(option);
    } else if (option.kind === "reject_once") {
      rejectOnceOptions.push(option);
    } else if (option.kind === "allow_always") {
      hasAllowAlways = true;
    }
  }
  if (allowOnceOptions.length === 0) {
    return {
      ok: false,
      reason: hasAllowAlways
        ? "Permission not granted: the agent did not offer a one-time allow option (allow_once); refusing to escalate to allow_always."
        : "Permission not granted: the agent did not offer a one-time allow option (allow_once).",
    };
  }
  let allowChoices: BoundAllowOnceChoice[];
  if (allowOnceOptions.length === 1) {
    allowChoices = [
      { label: PERMISSION_ALLOW_ONCE, option: allowOnceOptions[0]! },
    ];
  } else {
    const seenNames = new Set<string>();
    allowChoices = [];
    for (const option of allowOnceOptions) {
      const cleanedName =
        typeof option.name === "string"
          ? sanitizeInline(option.name, MAX_OPTION_NAME_CHARS)
          : "";
      if (cleanedName === "") {
        return {
          ok: false,
          reason:
            "Permission not granted: the agent offered multiple allow_once options without distinct names; refusing to guess.",
        };
      }
      const key = cleanedName.toLowerCase();
      if (seenNames.has(key)) {
        return {
          ok: false,
          reason: `Permission not granted: the agent offered multiple allow_once options with conflicting name "${cleanedName}"; refusing to guess.`,
        };
      }
      seenNames.add(key);
      allowChoices.push({
        label: `${PERMISSION_ALLOW_ONCE}: ${cleanedName}`,
        option,
      });
    }
  }
  const rejectOnce =
    rejectOnceOptions.length === 1 ? rejectOnceOptions[0] : undefined;
  return { ok: true, bound: { allowChoices, rejectOnce } };
}

function sanitizeInline(value: string, maxChars: number): string {
  const cleaned = value.replace(/[\r\n\t]+/g, " ").trim();
  return cleaned.length <= maxChars
    ? cleaned
    : `${cleaned.slice(0, maxChars - 1)}…`;
}

function toolLabelOf(toolCall: ToolCallUpdate): string {
  const raw =
    (typeof toolCall.title === "string" && toolCall.title.trim() !== ""
      ? toolCall.title
      : undefined) ??
    (typeof toolCall.name === "string" && toolCall.name.trim() !== ""
      ? toolCall.name
      : undefined) ??
    (typeof toolCall.kind === "string" && toolCall.kind.trim() !== ""
      ? toolCall.kind
      : undefined) ??
    toolCall.toolCallId;
  return sanitizeInline(raw, MAX_TOOL_LABEL_CHARS);
}

function inputPreviewOf(rawInput: unknown): string | undefined {
  if (rawInput === undefined || rawInput === null) return undefined;
  let rendered: string;
  if (typeof rawInput === "string") {
    rendered = rawInput;
  } else {
    try {
      rendered = JSON.stringify(rawInput);
    } catch {
      rendered = String(rawInput);
    }
  }
  if (rendered === "" || rendered === "{}") return undefined;
  return sanitizeInline(rendered, MAX_INPUT_PREVIEW_CHARS);
}

/** Build the Inbox ask payload for a validated ACP permission request. */
export function buildPermissionAsk(
  questionId: string,
  agentLabel: string,
  toolCall: ToolCallUpdate,
  bound?: BoundPermissionOptions,
): AskPayload {
  const safeAgent = sanitizeInline(agentLabel || "ACP agent", 80);
  const toolLabel = toolLabelOf(toolCall);
  const details: string[] = [];
  if (typeof toolCall.kind === "string" && toolCall.kind.trim() !== "") {
    details.push(`Action kind: ${sanitizeInline(toolCall.kind, 40)}`);
  }
  if (Array.isArray(toolCall.locations) && toolCall.locations.length > 0) {
    const shown = toolCall.locations
      .slice(0, MAX_LOCATIONS_SHOWN)
      .map((loc) =>
        loc.line != null
          ? `${sanitizeInline(loc.path, 160)}:${loc.line}`
          : sanitizeInline(loc.path, 160),
      );
    const more =
      toolCall.locations.length > MAX_LOCATIONS_SHOWN
        ? ` (+${toolCall.locations.length - MAX_LOCATIONS_SHOWN} more)`
        : "";
    details.push(`Target: ${shown.join(", ")}${more}`);
  }
  const preview = inputPreviewOf(toolCall.rawInput);
  if (preview !== undefined) {
    details.push(`Input: ${preview}`);
  }
  details.push("Scope: this single request only (never grants always-allow).");
  const allowLabels =
    bound === undefined
      ? [PERMISSION_ALLOW_ONCE]
      : bound.allowChoices.map((choice) => choice.label);
  return {
    questionId,
    question: `Allow ${safeAgent} to run "${toolLabel}" once?`,
    context: details.join("\n"),
    options: [...allowLabels, PERMISSION_DENY],
    multi: false,
  };
}

/**
 * Translate a user's Inbox response into a strictly bound ACP `RequestPermissionResponse`.
 *
 * Only an exact single selection matching one of the bound `allow_once` choice labels returns that
 * choice's original `optionId`. Everything else defaults to not authorized.
 */
export function resolvePermissionAnswer(
  answer: InboxResponse,
  bound: BoundPermissionOptions,
): ResolvedPermissionAnswer {
  if (answer.kind === "none") {
    return {
      response: CANCELLED_PERMISSION,
      allowed: false,
      reason: "Permission not granted: approval request was cancelled.",
    };
  }
  if (answer.kind === "freeform") {
    return {
      response: CANCELLED_PERMISSION,
      allowed: false,
      reason:
        "Permission not granted: freeform replies cannot authorize ACP permission requests; select a listed approval option or Deny.",
    };
  }
  if (answer.selections.length !== 1) {
    return {
      response: CANCELLED_PERMISSION,
      allowed: false,
      reason:
        "Permission not granted: ambiguous selection; select only one listed option.",
    };
  }
  const [choice] = answer.selections;
  const matchedAllow = bound.allowChoices.find(
    (entry) => entry.label === choice,
  );
  if (matchedAllow !== undefined) {
    return {
      response: {
        outcome: {
          outcome: "selected",
          optionId: matchedAllow.option.optionId,
        },
      },
      allowed: true,
    };
  }
  if (choice === PERMISSION_DENY) {
    return {
      response:
        bound.rejectOnce === undefined
          ? CANCELLED_PERMISSION
          : {
              outcome: {
                outcome: "selected",
                optionId: bound.rejectOnce.optionId,
              },
            },
      allowed: false,
      reason: "Permission denied by user.",
    };
  }
  return {
    response: CANCELLED_PERMISSION,
    allowed: false,
    reason:
      "Permission not granted: response did not match a valid approval option for this request.",
  };
}

/**
 * Conservative, agent-neutral detector for observable non-interactive confirmation failures
 * reported by any ACP agent or its hooks when no ACP `session/request_permission` request was sent.
 */
const EXPLICIT_INTERACTIVE_CONFIRM_RE =
  /\b(?:requires?\s+interactive\s+(?:confirmation|approval)|cannot\s+(?:prompt|ask)\s+for\s+(?:confirmation|approval)|interactive\s+(?:confirmation|approval)\s+(?:is\s+)?(?:unavailable|required|not\s+supported|disabled))\b/i;

const NON_INTERACTIVE_ENV_RE =
  /\b(?:no\s+interactive\s+ui|non-interactive|without\s+(?:an?\s+)?interactive\s+(?:ui|terminal|tty)|not\s+a\s+tty|no\s+tty)\b/i;

const CONFIRM_INTENT_RE =
  /\b(?:confirm(?:ation|ing)?|approv(?:al|e|ing)|prompt(?:ing)?\s+(?:for\s+)?(?:confirmation|approval)|user\s+(?:confirmation|approval))\b/i;

const ZH_EXPLICIT_INTERACTIVE_CONFIRM_RE =
  /需要交互式?(?:确认|审批|授权)|无法(?:请求|弹出|显示|提示)[^\n。；;]{0,16}(?:交互式?)?(?:确认|审批|授权)|交互式?(?:确认|审批|授权)(?:不可用|未启用|不支持)/;

const ZH_NON_INTERACTIVE_ENV_RE =
  /非交互式?(?:环境|模式|终端|会话)?|无交互式?(?:界面|终端|UI)|非\s*TTY|没有\s*TTY/i;

const ZH_CONFIRM_INTENT_RE = /确认|审批|授权/;

export const NON_INTERACTIVE_CONFIRM_GUIDANCE =
  "Blocked: the agent reported that an interactive confirmation is required, but it did not send a processable ACP session/request_permission request to Eta. Eta did not approve, retry, or bypass it. Next step: verify whether anything ran, then confirm in a trusted interactive session for this agent or use an adapter/tool that requests permission via ACP session/request_permission.";

export function isNonInteractiveConfirmBlock(text: string): boolean {
  if (text.trim() === "") return false;
  if (
    EXPLICIT_INTERACTIVE_CONFIRM_RE.test(text) ||
    ZH_EXPLICIT_INTERACTIVE_CONFIRM_RE.test(text)
  )
    return true;
  if (NON_INTERACTIVE_ENV_RE.test(text) && CONFIRM_INTENT_RE.test(text))
    return true;
  return (
    ZH_NON_INTERACTIVE_ENV_RE.test(text) && ZH_CONFIRM_INTENT_RE.test(text)
  );
}
