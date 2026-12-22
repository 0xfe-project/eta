/** Watch modes supported on conversation-owned external waits (`wait_external`). */
export type ConversationWatchMode = "timer" | "declarative" | "esm" | "event";

/**
 * One active external watch (`wait_external`) in a conversation, published on
 * `conversations.<id>` section `watches` (`[]` when idle).
 */
export interface ConversationWatchView {
  id: string;
  agentId: string;
  /** The agent reply message in this conversation that created the watch, if known. */
  turnMessageId: string | null;
  mode: ConversationWatchMode;
  summary: string;
  phaseLabel: string | null;
  createdAt: number;
  deadlineAt: number;
  lastCheckedAt: number | null;
  nextCheckAt: number;
}
