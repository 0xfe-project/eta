/**
 * What a person can decide from a chat, and how a button press reaches eta.
 *
 * A decision is not stored here. The two things eta asks a person are already rows with an
 * action behind them, and a button calls that same action:
 *
 * - A **task draft** is a `task_draft` row of a conversation; the client UI confirms or discards
 *   it with `tasks.confirmDraft` / `tasks.discardDraft`, and so does the button (`board`).
 * - An **agent's question** is an inbox interaction; the client UI answers it with
 *   `inbox.answer`, and so does the button (`answer`). Only a single choice among a few options
 *   fits buttons; any other question is shown, with the words to answer it in eta.
 *
 * A button carries what finds its row again, so a press needs no state kept here and still works
 * after a restart: `d:<draft id>:y|n`, `q:<hash of the interaction id>:<option number>|x`
 * (Telegram allows 64 bytes). A press is only taken for the conversation its channel writes into.
 */
import type {
  InboxResponse,
  InteractionView,
  MessageView,
} from "@eta/client-contracts";
import type { ChannelButton } from "./adapter";
import { createHash } from "node:crypto";

/** Text a person reads, with the buttons under it. */
export interface Prompt {
  text: string;
  buttons: ChannelButton[][];
}

export interface ChannelDecisions {
  draftPrompt: (draft: MessageView) => Prompt;
  questionPrompt: (question: InteractionView) => Prompt;
  /** What is waiting for a decision in a conversation, oldest first. */
  pending: (conversationId: string) => Prompt[];
  /** A button press in the channel of `conversationId`: what to tell the person, or an error that says why not. */
  decide: (data: string, conversationId: string) => Promise<string>;
}

export interface ChannelDecisionDeps {
  /** The board's own confirm and discard, as the client calls them. */
  board: {
    confirmDraft: (input: { conversationId: string; messageId: string }) => {
      task: { number: number; title: string };
    };
    discardDraft: (input: {
      conversationId: string;
      messageId: string;
    }) => unknown;
  };
  timeline: {
    get: (id: string) => MessageView | undefined;
    pendingDraftsBefore: (cutoff: number) => MessageView[];
  };
  inbox: { list: () => InteractionView[] };
  /** The inbox's own answer, as the client calls it. */
  answer: (
    interactionId: string,
    response: InboxResponse,
  ) => Promise<{ answered: boolean }>;
}

/** A Telegram message holds 4096 characters; the rest of it is the prompt's own words. */
const MAX_DESCRIPTION = 2_500;
const MAX_QUESTION = 2_500;
const MAX_LABEL = 60;
/** More options than this are not buttons: a wall of them is no easier than the app. */
const MAX_OPTIONS = 12;

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

const hashOf = (interactionId: string): string =>
  createHash("sha256").update(interactionId).digest("hex").slice(0, 16);

export function createDecisions(deps: ChannelDecisionDeps): ChannelDecisions {
  const draftPrompt = (draft: MessageView): Prompt => ({
    text: [
      "Task draft, waiting for your decision",
      "",
      String(draft.data.title ?? ""),
      "",
      clip(String(draft.data.description ?? ""), MAX_DESCRIPTION),
      "",
      "To change it before accepting, open it in eta.",
    ].join("\n"),
    buttons: [
      [
        { label: "Accept", data: `d:${draft.id}:y` },
        { label: "Discard", data: `d:${draft.id}:n` },
      ],
    ],
  });

  const questionPrompt = (question: InteractionView): Prompt => {
    const buttons =
      !question.multi &&
      question.options.length > 0 &&
      question.options.length <= MAX_OPTIONS;
    const lines = [
      "An agent is asking you",
      "",
      clip(question.prompt, MAX_QUESTION),
    ];
    if (question.context !== undefined && question.context !== "")
      lines.push("", clip(question.context, MAX_QUESTION));
    if (!buttons) lines.push("", "Answer it in eta.");
    return {
      text: lines.join("\n"),
      buttons: buttons
        ? [
            ...question.options.map((option, index) => [
              {
                label: clip(option, MAX_LABEL),
                data: `q:${hashOf(question.id)}:${index}`,
              },
            ]),
            [{ label: "No answer", data: `q:${hashOf(question.id)}:x` }],
          ]
        : [],
    };
  };

  const pendingQuestions = (): InteractionView[] =>
    deps.inbox.list().filter((question) => question.status === "pending");

  return {
    draftPrompt,
    questionPrompt,
    pending: (conversationId) => [
      ...deps.timeline
        .pendingDraftsBefore(Number.MAX_SAFE_INTEGER)
        .filter((draft) => draft.conversationId === conversationId)
        .map(draftPrompt),
      ...pendingQuestions()
        .filter((question) => question.conversationId === conversationId)
        .map(questionPrompt),
    ],
    decide: async (data, conversationId) => {
      const [kind, key, action] = data.split(":");
      if (kind === "d" && key !== undefined) {
        const draft = deps.timeline.get(key);
        if (draft === undefined || draft.conversationId !== conversationId)
          throw new Error("That draft is not here any more");
        if (action === "y") {
          const { task } = deps.board.confirmDraft({
            conversationId,
            messageId: key,
          });
          return `Accepted: #${task.number} ${task.title}`;
        }
        if (action === "n") {
          deps.board.discardDraft({ conversationId, messageId: key });
          return "Discarded, no task was made";
        }
      }
      if (kind === "q" && key !== undefined) {
        const question = pendingQuestions().find(
          (candidate) =>
            hashOf(candidate.id) === key &&
            candidate.conversationId === conversationId,
        );
        if (question === undefined)
          throw new Error(
            "That question is not waiting for an answer any more",
          );
        const option = question.options[Number(action)];
        const response: InboxResponse | undefined =
          action === "x"
            ? { kind: "none" }
            : option === undefined
              ? undefined
              : { kind: "selection", selections: [option] };
        if (response !== undefined) {
          const { answered } = await deps.answer(question.id, response);
          if (!answered)
            throw new Error("The agent is no longer waiting for that answer");
          return option === undefined
            ? "No answer given"
            : `Answered: ${option}`;
        }
      }
      throw new Error("That button is not one this bot understands");
    },
  };
}
