import type { Translate } from "../../../i18n/messages";
import type { ToolItem, TranscriptItem } from "../contract";
import type { feedMessages } from "../feed/messages";
import { isExchange } from "./tool-words";

type Texts = Translate<keyof (typeof feedMessages)["en"]>;

const RECORD_SUFFIX = ":answer";
const SELECTED = "Selected: ";
const NOBODY = "No answer from the user.";

export const isWaitingLine = (item: TranscriptItem) =>
  item.kind === "notice" && item.key.endsWith(":waiting");

export const isAnswerRecord = (item: TranscriptItem) =>
  item.kind === "notice" && item.key.endsWith(RECORD_SUFFIX);

function field(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[name]
    : undefined;
}

function answerOf({ tool }: ToolItem): string | undefined {
  if (tool.status !== "completed") return undefined;
  const { details, output = "" } = tool;
  const kind = field(details, "kind");
  if (kind === "none") return undefined;
  const text = field(details, "text");
  if (kind === "freeform" && typeof text === "string") return text;
  const selections = field(details, "selections");
  if (kind === "selection" && Array.isArray(selections)) {
    const comment = field(details, "comment");
    const chosen = selections.join(", ");
    return typeof comment === "string" ? `${chosen} — ${comment}` : chosen;
  }
  if (output === NOBODY || output === "") return undefined;
  return output.startsWith(SELECTED) ? output.slice(SELECTED.length) : output;
}

export function answerRecord(
  item: ToolItem,
  t: Texts,
): TranscriptItem | undefined {
  const { tool } = item;
  if (!isExchange(tool.name) || tool.status === "running") return undefined;
  const question = field(tool.input, "question");
  if (typeof question !== "string") return undefined;
  const answer = answerOf(item);
  const said =
    answer === undefined ? t("notAnswered") : t("youAnswered", { answer });
  return {
    kind: "notice",
    key: `${item.key}${RECORD_SUFFIX}`,
    tone: "muted",
    text: `${question}\n${said}`,
  };
}
