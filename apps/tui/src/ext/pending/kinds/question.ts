import type { InboxResponse, InteractionView } from "@eta/client-contracts";
import type { Action } from "../rules";
import type { Entered, ItemEnv, ItemKind, Row, Targets } from "./types";
import { APPROVAL_PREFIX } from "../../kit/approval";
import {
  firstLine,
  inboxList,
  isPendingQuestion,
  questionTitle,
} from "../model";
import { actionKey, itemActions } from "../rules";

const PROMPT_LINES = 12;

const listed = (state: Targets, id: string) =>
  inboxList(state).find((one) => one.id === id);

function refusal(env: ItemEnv, result: unknown): string | undefined {
  const reply = result as
    | { answered?: boolean; interaction?: { status?: string } }
    | undefined;
  if (reply?.answered !== false) return undefined;
  return env.t(
    reply.interaction?.status === "expired" ? "expired" : "alreadyAnswered",
  );
}

const APPROVAL_PROMPT = /^Approve running (.+)\?$/;

function receiptOf(
  env: ItemEnv,
  question: InteractionView,
  response: InboxResponse,
): string {
  const { t } = env;
  if (response.kind === "none") return t("receiptDeclined");
  if (response.kind === "freeform")
    return t("receiptAnswered", { text: response.text });
  if (question.questionId.startsWith(APPROVAL_PREFIX)) {
    const prompt = firstLine(question.prompt);
    const what = APPROVAL_PROMPT.exec(prompt)?.[1] ?? prompt;
    const allowed = response.selections.some(
      (selection) => selection.toLowerCase() === "allow",
    );
    return t(allowed ? "receiptApproved" : "receiptDenied", { what });
  }
  return t("receiptChose", {
    answer: response.selections.join(t("receiptList")),
  });
}

function answer(
  env: ItemEnv,
  question: InteractionView,
  response: InboxResponse,
): void {
  env.send(
    "inbox.answer",
    { id: question.id, response },
    {
      leaves: true,
      receipt: () => receiptOf(env, question, response),
      refusal: (result) => refusal(env, result),
      onLanded: (result) => {
        const refused = refusal(env, result);
        if (refused !== undefined) env.notify(refused, "info");
      },
    },
  );
}

function answerRow(
  env: ItemEnv,
  question: InteractionView,
  action: Action,
): Row {
  const { t } = env;
  const key = actionKey(action);
  const ticked = (checked: ReadonlySet<number>) =>
    question.options.filter((_, index) => checked.has(index));
  const run = (entered: Entered) => {
    if (action.kind === "decline") {
      answer(env, question, { kind: "none" });
      return;
    }
    const typed = entered.text.trim();
    const selections =
      action.kind !== "option"
        ? ticked(entered.checked)
        : question.multi
          ? ticked(entered.checked)
          : [action.label];
    if (selections.length > 0)
      answer(env, question, {
        kind: "selection",
        selections,
        ...(typed === "" ? {} : { comment: typed }),
      });
    else if (typed !== "")
      answer(env, question, { kind: "freeform", text: typed });
  };
  if (action.kind === "option")
    return {
      key,
      label: action.label,
      run,
      ...(question.multi ? { check: action.index } : {}),
    };
  if (action.kind === "text")
    return {
      key,
      label: question.options.length > 0 ? t("typeAnswer") : "",
      input: "freeform",
      run,
    };
  return { key, label: t("decline"), leavesWords: true, run };
}

export const questionKind: ItemKind = {
  id: "question",
  source: "inbox",
  targets: ["inbox", "agents", "conversations"],
  waiting: (state) =>
    inboxList(state)
      .filter(isPendingQuestion)
      .map((one) => ({
        id: one.id,
        since: one.createdAt,
        conversationId: one.conversationId,
      })),
  line: (id, state) => {
    const question = listed(state, id);
    if (question === undefined) return undefined;
    return {
      name: `? ${questionTitle(state, question)}  ${firstLine(question.prompt)}`,
    };
  },
  open: (id, env) => {
    let lastSeen = listed(env.state(), id);
    const question = () => {
      lastSeen = listed(env.state(), id) ?? lastSeen;
      return lastSeen;
    };
    return {
      targets: ["inbox", "agents", "conversations"],
      waiting: () => listed(env.state(), id)?.status === "pending",
      back: () => false,
      gone: () => {
        const now = listed(env.state(), id);
        if (now === undefined) return env.t("handledElsewhere");
        if (now.status === "expired") return env.t("expired");
        if (now.status === "canceled" && !now.answer) return env.t("canceled");
        return env.t("alreadyAnswered");
      },
      card: () => {
        const known = question();
        if (known === undefined) return undefined;
        const all = known.prompt.split(/\r?\n/);
        const [first = "", ...rest] = all.slice(0, PROMPT_LINES);
        return {
          title: { name: questionTitle(env.state(), known) },
          conversationId: known.conversationId ?? undefined,
          blocks: [
            { heading: first, text: rest.join("\n") },
            { tone: "muted", text: known.context?.trim() ?? "" },
          ],
          cut: all.length > PROMPT_LINES,
          rows: itemActions(
            { kind: "question", interaction: known },
            "pending",
            undefined,
          ).map((action) => answerRow(env, known, action)),
          verb: "keyAnswer",
          step: "",
          loading: false,
          asksInBlocks: true,
        };
      },
    };
  },
};
