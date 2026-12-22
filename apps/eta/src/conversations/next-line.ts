/**
 * The next line an empty draft may offer after a reply ends.
 *
 * One completion beside the conversation, never a `session/prompt`: that call is a turn and would
 * land in the agent's record. The result lives only in the conversation's host state. A failure,
 * an empty sentence, or a gateway that is not up is no suggestion. Nothing here writes the timeline.
 */
import type { SettingStore } from "../settings/store";
import { LLM_PROVIDER_ID } from "@eta/client-contracts";
import { parseModelId } from "@eta/server";

/** `chat.nextLine`. Absent is on. */
export const NEXT_LINE_SETTING = "chat.nextLine";

const SYSTEM = [
  "You write the user's next chat message.",
  "Reply with one short sentence in the user's voice and language.",
  "If there is no natural next message, reply with nothing.",
  "No quotes, no label, no explanation.",
].join(" ");

/** How long the side completion may take before it counts as no suggestion. */
const COMPLETE_TIMEOUT_MS = 20_000;

export interface NextLineRequest {
  /** The session's model, `provider:modelId` or a bare id. */
  model: string;
  /** The user's words for this turn. Empty when the wake was not a user message. */
  user: string;
  /** The assistant's reply text. Tool steps are not included. */
  assistant: string;
}

export type NextLineComplete = (
  input: NextLineRequest,
) => Promise<string | null>;

/** What the empty draft shows, or null when there is nothing to show. */
export interface NextLineSuggestion {
  text: string;
}

interface Slot {
  /** Bumped to drop a completion that is still running. */
  epoch: number;
  text: string | null;
}

export interface NextLineOptions {
  /** On when the setting was never stored. */
  enabled?: boolean;
  /** The conversation's own target moved. */
  onConversation: (conversationId: string) => void;
  /** The list target moved (the switch). */
  onList: () => void;
}

/** The setting as a boolean. Anything else, including never set, is on. */
export function readNextLineEnabled(store: Pick<SettingStore, "get">): boolean {
  const value = store.get(NEXT_LINE_SETTING);
  return typeof value === "boolean" ? value : true;
}

/**
 * The first non-empty line, without a wrapping quote. Null when the model said nothing.
 * A completion is one sentence; a second line is discarded.
 */
export function oneSentence(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const line = raw
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find((part) => part !== "");
  if (line === undefined) return null;
  const wrapped =
    (line.startsWith('"') && line.endsWith('"') && line.length >= 2) ||
    (line.startsWith("「") && line.endsWith("」") && line.length >= 2);
  const text = wrapped ? line.slice(1, -1).trim() : line;
  return text === "" ? null : text;
}

/** The id CPA's `/v1` takes: the catalog id, not `llm:` in front of it. */
export function gatewayModelId(model: string): string | undefined {
  const trimmed = model.trim();
  if (trimmed === "") return undefined;
  const parsed = parseModelId(trimmed);
  if (parsed.provider === LLM_PROVIDER_ID) return parsed.modelId || undefined;
  return parsed.modelId || undefined;
}

/**
 * One non-streaming completion on the gateway's loopback `/v1`.
 * No endpoint, no model, a failed call, or an empty body is null. It never throws.
 */
export async function completeNextLine(
  endpoint: { baseUrl: string; key: string } | undefined,
  input: NextLineRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const model = gatewayModelId(input.model);
  if (endpoint === undefined || model === undefined) return null;
  if (input.user.trim() === "" && input.assistant.trim() === "") return null;
  try {
    const response = await fetchImpl(
      `${endpoint.baseUrl.replace(/\/$/, "")}/chat/completions`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${endpoint.key}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model,
          stream: false,
          temperature: 0.2,
          max_tokens: 80,
          messages: [
            { role: "system", content: SYSTEM },
            {
              role: "user",
              content: `User:\n${input.user}\n\nAssistant:\n${input.assistant}`,
            },
          ],
        }),
        signal: AbortSignal.timeout(COMPLETE_TIMEOUT_MS),
      },
    );
    if (!response.ok) return null;
    const body = (await response.json()) as {
      choices?: { message?: { content?: unknown } }[];
    };
    const content = body.choices?.[0]?.message?.content;
    return typeof content === "string" ? oneSentence(content) : null;
  } catch {
    return null;
  }
}

/**
 * The suggestion of each conversation, and which in-flight completion may still write it.
 * A newer reply, the user typing, or a later result wins: an older result cannot cover it.
 */
export class NextLine {
  readonly #options: NextLineOptions;
  readonly #slots = new Map<string, Slot>();
  #enabled: boolean;

  constructor(options: NextLineOptions) {
    this.#options = options;
    this.#enabled = options.enabled !== false;
  }

  enabled(): boolean {
    return this.#enabled;
  }

  suggestion(conversationId: string): NextLineSuggestion | null {
    const text = this.#slots.get(conversationId)?.text;
    return text === null || text === undefined ? null : { text };
  }

  /**
   * Off stops asking and clears what is showing. On only allows the next finished reply to ask;
   * nothing is fetched for replies that already ended.
   */
  setEnabled(enabled: boolean): void {
    this.#enabled = enabled;
    if (!enabled) {
      for (const [id, slot] of this.#slots) {
        slot.epoch += 1;
        if (slot.text !== null) {
          slot.text = null;
          this.#options.onConversation(id);
        }
      }
    }
    this.#options.onList();
  }

  /**
   * Drop a completion that has not come back. The sentence already showing stays, so clearing
   * the draft can show it again.
   */
  invalidate(conversationId: string): void {
    this.#slot(conversationId).epoch += 1;
  }

  /** The sentence was sent. Hide it until a different one arrives. */
  consume(conversationId: string): void {
    const slot = this.#slot(conversationId);
    slot.epoch += 1;
    if (slot.text === null) return;
    slot.text = null;
    this.#options.onConversation(conversationId);
  }

  /**
   * Ask for a sentence after a reply that ended `done`. `failed` and `stopped` do not ask.
   * The call is not awaited by the reply: a throw or an empty answer clears the hint and
   * leaves the finished turn as it was.
   */
  onFinished(
    run: {
      status: string;
      conversationId: string;
      model: string;
      user: string;
      assistant: string;
    },
    complete: NextLineComplete,
  ): void {
    if (!this.#enabled || run.status !== "done") return;
    const slot = this.#slot(run.conversationId);
    const epoch = (slot.epoch += 1);
    void complete({
      model: run.model,
      user: run.user,
      assistant: run.assistant,
    })
      .then((text) => this.#apply(run.conversationId, epoch, text))
      .catch(() => this.#apply(run.conversationId, epoch, null));
  }

  #apply(conversationId: string, epoch: number, text: string | null): void {
    const slot = this.#slot(conversationId);
    if (slot.epoch !== epoch) return;
    const next = oneSentence(text);
    if (slot.text === next) return;
    slot.text = next;
    this.#options.onConversation(conversationId);
  }

  #slot(conversationId: string): Slot {
    let slot = this.#slots.get(conversationId);
    if (slot === undefined) {
      slot = { epoch: 0, text: null };
      this.#slots.set(conversationId, slot);
    }
    return slot;
  }
}
