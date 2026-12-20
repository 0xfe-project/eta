/**
 * The inbox: the questions of every session, in one place.
 *
 * A session's ask channel reports each question as it is asked, answered, canceled or expired
 * (`askObserve`); this turns those into rows. The answer goes the other way: `answer` hands the
 * user's words to the session that asked, and the run waiting on them goes on. Nothing here decides
 * what a question means to a conversation. The engine hears the same events and moves its reply
 * between `working` and `waiting_for_input`.
 */
import type { InboxResponse, InteractionView } from "@eta/client-contracts";
import type { AskObserver } from "@eta/harness";
import type { SessionMeta, SessionsService } from "@eta/server";
import type { Timeline } from "../conversations/timeline";
import type { SettingStore } from "../settings/store";
import type { InteractionStore } from "./store";
import { interactionId } from "./store";

/** How many settled questions the list carries after the pending ones. */
export const HISTORY_LIMIT = 100;

/** Where the tools that ask before they run are kept. */
const APPROVALS = "approvals";

export interface InboxDeps {
  interactions: InteractionStore;
  settings: SettingStore;
  timeline: Timeline;
  /** Say that the inbox moved, to whoever is looking at it. */
  changed: () => void;
  warn: (message: string) => void;
}

export class Inbox {
  readonly #interactions: InteractionStore;
  readonly #settings: SettingStore;
  readonly #timeline: Timeline;
  readonly #changed: () => void;
  readonly #warn: (message: string) => void;
  readonly #opened = new Set<(interaction: InteractionView) => void>();
  readonly #settled = new Set<
    (interaction: InteractionView, sourceInteractionId: string) => void
  >();
  /**
   * The answers on their way to a session. The ask channel tells its observer that a question was
   * answered but not with what, so the answer waits here for the moment the observer hears it.
   */
  readonly #answering = new Map<string, InboxResponse>();
  readonly #handoffs = new Map<
    string,
    {
      scope: string;
      confirm: (agentId: string) => void;
      candidates: readonly { id: string; name: string }[];
    }
  >();

  isHandoff(id: string): boolean {
    return this.#handoffs.has(id);
  }

  // Host decisions bypass session tools, Captain relays and headless answers.
  offerHandoff(input: {
    scope: string;
    sessionId: string;
    agentId: string;
    conversationId: string | null;
    replyId: string | null;
    question: string;
    candidates: readonly { id: string; name: string }[];
    confirm: (agentId: string) => void;
  }): void {
    for (const [id, previous] of this.#handoffs) {
      if (previous.scope !== input.scope) continue;
      this.#handoffs.delete(id);
      this.#interactions.settle(id, "expired");
      this.#changed();
    }
    if (input.candidates.length === 0) return;
    const options = input.candidates.map(({ name }, i) => `${i + 1}. ${name}`);
    const row = this.#interactions.open({
      sessionId: input.sessionId,
      questionId: `handoff:${crypto.randomUUID()}`,
      conversationId: input.conversationId,
      agentId: input.agentId,
      replyId: input.replyId,
      prompt: input.question,
      options: [...options, "Keep current agent"],
      multi: false,
    });
    this.#handoffs.set(row.id, {
      scope: input.scope,
      confirm: input.confirm,
      candidates: input.candidates,
    });
    this.#changed();
  }

  constructor(deps: InboxDeps) {
    this.#interactions = deps.interactions;
    this.#settings = deps.settings;
    this.#timeline = deps.timeline;
    this.#changed = deps.changed;
    this.#warn = deps.warn;
  }

  /** Every pending question, then the latest settled ones. */
  list(): InteractionView[] {
    return [
      ...this.#interactions.pending(),
      ...this.#interactions.settled(HISTORY_LIMIT),
    ];
  }

  get(id: string): InteractionView | undefined {
    return this.#interactions.get(id);
  }

  /** Hear a question as it becomes pending. A listener cannot fail the asking run. */
  onOpened(listener: (interaction: InteractionView) => void): () => void {
    this.#opened.add(listener);
    return () => this.#opened.delete(listener);
  }

  /** Hear a Captai relay question settle, with the source question it was relayed from. */
  onSettled(
    listener: (
      interaction: InteractionView,
      sourceInteractionId: string,
    ) => void,
  ): () => void {
    this.#settled.add(listener);
    return () => this.#settled.delete(listener);
  }

  setRelayOf(
    interactionId: string,
    sourceInteractionId: string,
  ): InteractionView | undefined {
    return this.#interactions.setRelayOf(interactionId, sourceInteractionId);
  }

  relayOf(interactionId: string): string | null {
    return this.#interactions.relayOf(interactionId);
  }

  relayQuestionOf(sourceInteractionId: string): InteractionView | undefined {
    return this.#interactions.relayQuestionOf(sourceInteractionId);
  }

  /** The tool names that ask the user before they run, sorted. */
  approvals(): string[] {
    const stored = this.#settings.get(APPROVALS);
    return Array.isArray(stored)
      ? stored.filter((tool): tool is string => typeof tool === "string")
      : [];
  }

  /** Replace the list: blanks and repeats dropped, the rest sorted. Returns what was kept. */
  setApprovals(tools: readonly string[]): string[] {
    const kept = [
      ...new Set(
        tools.map((tool) => tool.trim()).filter((tool) => tool !== ""),
      ),
    ].sort();
    this.#settings.set(APPROVALS, kept);
    this.#changed();
    return kept;
  }

  /** One session's questions, recorded as they happen. Never lets a bookkeeping error reach the run. */
  readonly askObserve = (meta: SessionMeta): AskObserver => {
    return (action, payload) => {
      try {
        const id = interactionId(meta.id, payload.questionId);
        let row: InteractionView | undefined;
        if (action === "asked") {
          row = this.#interactions.open({
            sessionId: meta.id,
            questionId: payload.questionId,
            prompt: payload.question,
            context: payload.context,
            options: payload.options ?? [],
            multi: payload.multi === true,
            agentId: meta.agentId ?? null,
            conversationId: meta.conversationId ?? null,
            replyId: this.#replyOf(meta),
          });
        } else if (action === "answered") {
          const response = this.#answering.get(id);
          row = this.#interactions.settle(
            id,
            // "No answer" is a user who declined, and the model is told so.
            response?.kind === "none" ? "canceled" : "answered",
            response ?? null,
          );
        } else {
          row = this.#interactions.settle(
            id,
            action,
            this.#answering.get(id) ?? null,
          );
        }
        if (row !== undefined) {
          this.#changed();
          if (action === "asked" && row.status === "pending") {
            for (const listener of [...this.#opened]) {
              try {
                listener(row);
              } catch (error) {
                this.#warn(
                  `[eta] could not relay a question: ${String(error)}`,
                );
              }
            }
          } else if (action !== "asked") {
            const sourceInteractionId = this.#interactions.relayOf(row.id);
            if (sourceInteractionId !== null) {
              for (const listener of [...this.#settled]) {
                try {
                  listener(row, sourceInteractionId);
                } catch (error) {
                  this.#warn(
                    `[eta] could not record a relayed answer: ${String(error)}`,
                  );
                }
              }
            }
          }
        }
      } catch (error) {
        this.#warn(`[eta] could not record a question: ${String(error)}`);
      }
    };
  };

  /**
   * The user's answer, on its way to the run that is waiting for it. Answering a question that is
   * no longer pending changes nothing and says so. A question whose session is no longer waiting
   * on it (the run gave up first) ends as expired rather than staying a card nobody can act on.
   */
  async answer(
    sessions: SessionsService,
    id: string,
    response: InboxResponse,
  ): Promise<{ interaction: InteractionView; answered: boolean }> {
    const handoff = this.#handoffs.get(id);
    if (handoff) {
      const row = this.#interactions.get(id);
      if (row?.status === "pending") {
        if (response.kind !== "none") {
          const choice =
            response.kind === "selection" && response.selections.length === 1
              ? response.selections[0]
              : undefined;
          const index = choice === undefined ? -1 : row.options.indexOf(choice);
          if (index < 0) throw new Error("Choose one of the offered agents.");
          const candidate = handoff.candidates[index];
          if (candidate) {
            try {
              handoff.confirm(candidate.id);
            } catch (error) {
              this.#handoffs.delete(id);
              this.#interactions.settle(id, "expired");
              this.#changed();
              throw error;
            }
          }
        }
        this.#handoffs.delete(id);
        const interaction = this.#interactions.settle(
          id,
          response.kind === "none" ? "canceled" : "answered",
          response,
        )!;
        this.#changed();
        return { interaction, answered: true };
      }
      this.#handoffs.delete(id);
    }
    return await this.answerWith(id, response, (sessionId, questionId, value) =>
      sessions.answer(sessionId, questionId, value),
    );
  }

  /**
   * The same answer path for a Captain, whose session may be local or on a daemon and whose
   * delivery is therefore supplied by the caller.
   */
  async answerWith(
    id: string,
    response: InboxResponse,
    deliver: (
      sessionId: string,
      questionId: string,
      response: InboxResponse,
    ) => Promise<boolean>,
  ): Promise<{ interaction: InteractionView; answered: boolean }> {
    const row = this.#interactions.get(id);
    if (row === undefined) throw new Error(`no such question: ${id}`);
    if (row.status !== "pending") return { interaction: row, answered: false };
    if (this.#handoffs.has(id))
      throw new Error("Only the user can confirm a handoff.");

    this.#answering.set(id, response);
    let delivered: boolean;
    try {
      delivered = await deliver(row.sessionId, row.questionId, response);
    } finally {
      this.#answering.delete(id);
    }
    if (!delivered && this.#interactions.settle(id, "expired") !== undefined)
      this.#changed();
    return { interaction: this.#interactions.get(id)!, answered: delivered };
  }

  /** The reply this session is answering, if it is answering one: where the question came from. */
  #replyOf(meta: SessionMeta): string | null {
    if (meta.agentId === undefined || meta.conversationId === undefined)
      return null;
    const running = this.#timeline
      .active(meta.conversationId)
      .find(
        (row) =>
          row.agentId === meta.agentId &&
          (row.status === "working" ||
            row.status === "waiting_for_input" ||
            row.status === "stopping"),
      );
    return running?.id ?? null;
  }
}
