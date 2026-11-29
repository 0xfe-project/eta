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
 * Where there are no buttons, a task draft is decided by typing `/accept <code>` or `/discard <code>`;
 * the code is the start of the hash of the draft's id, so it names that draft and no other.
 */
import type {
  ChannelLanguage,
  InboxResponse,
  InteractionView,
  MessageView,
} from "@eta/client-contracts";
import type { ChannelButton } from "./adapter";
import { createHash } from "node:crypto";
import { phrase } from "./phrases";

/** Text a person reads, with the buttons under it. */
export interface Prompt {
  text: string;
  buttons: ChannelButton[][];
}

/**
 * A prompt not yet in a language: each channel it is offered to says it in its own. `buttons`
 * false (a platform with none) gives words only, ending with where to decide it.
 */
export type PromptIn = (language: ChannelLanguage, buttons?: boolean) => Prompt;

export interface ChannelDecisions {
  draftPrompt: (draft: MessageView) => PromptIn;
  questionPrompt: (question: InteractionView) => PromptIn;
  /** What is waiting for a decision in a conversation, oldest first. */
  pending: (conversationId: string) => PromptIn[];
  /**
   * `/accept` or `/discard` typed in the channel of `conversationId`, for a platform with no buttons:
   * what to tell the person. `code` starts a waiting draft's code; with none, the one draft that
   * waits is meant, and several are listed with their codes and left alone, as is a code more than
   * one draft starts with. An error says why not, as for a press.
   */
  decideByCode: (
    action: "accept" | "discard",
    code: string,
    conversationId: string,
    language: ChannelLanguage,
  ) => Promise<string>;
  /** A button press in the channel of `conversationId`: what to tell the person, in `language`, or an error that says why not. */
  decide: (
    data: string,
    conversationId: string,
    language: ChannelLanguage,
  ) => Promise<string>;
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

/** The fewest characters of a draft's code: short enough to type, long enough that a slip rarely names another draft. */
const MIN_CODE = 4;

export function createDecisions(deps: ChannelDecisionDeps): ChannelDecisions {
  const waitingDrafts = (conversationId: string): MessageView[] =>
    deps.timeline
      .pendingDraftsBefore(Number.MAX_SAFE_INTEGER)
      .filter((draft) => draft.conversationId === conversationId);

  /**
   * What a person types to name a draft where there are no buttons: the start of the hash of its id,
   * as short as no other waiting draft of its conversation starts the same. It is the draft's own, not
   * its place in a list, so what was said about it earlier still names it after another is decided.
   */
  const codeOf = (draft: MessageView): string => {
    const hash = hashOf(draft.id);
    const others = waitingDrafts(draft.conversationId)
      .filter((other) => other.id !== draft.id)
      .map((other) => hashOf(other.id));
    let length = MIN_CODE;
    while (
      length < hash.length &&
      others.some((other) => other.startsWith(hash.slice(0, length)))
    )
      length += 1;
    return hash.slice(0, length);
  };

  const draftPrompt =
    (draft: MessageView): PromptIn =>
    (language, buttons = true) => ({
      text: [
        phrase(language, "draftHeading"),
        "",
        String(draft.data.title ?? ""),
        "",
        clip(String(draft.data.description ?? ""), MAX_DESCRIPTION),
        "",
        buttons
          ? phrase(language, "draftOpen")
          : phrase(language, "draftDecideByCommand", { code: codeOf(draft) }),
      ].join("\n"),
      buttons: buttons
        ? [
            [
              { label: phrase(language, "accept"), data: `d:${draft.id}:y` },
              {
                label: phrase(language, "discard"),
                data: `d:${draft.id}:n`,
              },
            ],
          ]
        : [],
    });

  const questionPrompt =
    (question: InteractionView): PromptIn =>
    (language, withButtons = true) => {
      const buttons =
        withButtons &&
        !question.multi &&
        question.options.length > 0 &&
        question.options.length <= MAX_OPTIONS;
      const lines = [
        phrase(language, "questionHeading"),
        "",
        clip(question.prompt, MAX_QUESTION),
      ];
      if (question.context !== undefined && question.context !== "")
        lines.push("", clip(question.context, MAX_QUESTION));
      if (!buttons) lines.push("", phrase(language, "questionOpen"));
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
              [
                {
                  label: phrase(language, "noAnswer"),
                  data: `q:${hashOf(question.id)}:x`,
                },
              ],
            ]
          : [],
      };
    };

  const pendingQuestions = (): InteractionView[] =>
    deps.inbox.list().filter((question) => question.status === "pending");

  const decide: ChannelDecisions["decide"] = async (
    data,
    conversationId,
    language,
  ) => {
    const [kind, key, action] = data.split(":");
    if (kind === "d" && key !== undefined) {
      const draft = deps.timeline.get(key);
      if (draft === undefined || draft.conversationId !== conversationId)
        throw new Error(phrase(language, "draftGone"));
      if (action === "y") {
        const { task } = deps.board.confirmDraft({
          conversationId,
          messageId: key,
        });
        return phrase(language, "accepted", {
          number: task.number,
          title: task.title,
        });
      }
      if (action === "n") {
        deps.board.discardDraft({ conversationId, messageId: key });
        return phrase(language, "discarded");
      }
    }
    if (kind === "q" && key !== undefined) {
      const question = pendingQuestions().find(
        (candidate) =>
          hashOf(candidate.id) === key &&
          candidate.conversationId === conversationId,
      );
      if (question === undefined)
        throw new Error(phrase(language, "questionGone"));
      const option = question.options[Number(action)];
      const response: InboxResponse | undefined =
        action === "x"
          ? { kind: "none" }
          : option === undefined
            ? undefined
            : { kind: "selection", selections: [option] };
      if (response !== undefined) {
        const { answered } = await deps.answer(question.id, response);
        if (!answered) throw new Error(phrase(language, "agentGone"));
        return option === undefined
          ? phrase(language, "noAnswerGiven")
          : phrase(language, "answered", { option });
      }
    }
    throw new Error(phrase(language, "buttonUnknown"));
  };

  return {
    draftPrompt,
    questionPrompt,
    decide,
    decideByCode: async (action, code, conversationId, language) => {
      const waiting = waitingDrafts(conversationId);
      const wanted = code.toLowerCase();
      // Less than the shortest code names nothing: one letter would take whichever draft starts with it.
      if (wanted !== "" && wanted.length < MIN_CODE)
        return phrase(language, "draftGone");
      const named =
        wanted === ""
          ? waiting
          : waiting.filter((draft) => hashOf(draft.id).startsWith(wanted));
      if (named.length === 0)
        return phrase(language, wanted === "" ? "nothingWaiting" : "draftGone");
      if (named.length > 1)
        return [
          phrase(language, "draftWhich"),
          ...named.map(
            (draft) =>
              `/${action} ${codeOf(draft)} - ${clip(String(draft.data.title ?? ""), MAX_LABEL)}`,
          ),
        ].join("\n");
      return decide(
        `d:${named[0]!.id}:${action === "accept" ? "y" : "n"}`,
        conversationId,
        language,
      );
    },
    pending: (conversationId) => [
      ...waitingDrafts(conversationId).map(draftPrompt),
      ...pendingQuestions()
        .filter((question) => question.conversationId === conversationId)
        .map(questionPrompt),
    ],
  };
}
