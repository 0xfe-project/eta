/** Watch modes supported on conversation-owned background waits (`wait_for`). */
export type ConversationWatchMode = "timer" | "declarative" | "esm" | "event";

/**
 * One active background watch (`wait_for`) in a conversation, published on
 * `conversations.<id>` section `watches` (`[]` when idle).
 */
export interface ConversationWatchView {
  id: string;
  agentId: string;
  /** The agent reply message in this conversation that created the watch, if known. */
  turnMessageId: string | null;
  mode: ConversationWatchMode;
  summary: string;
  currentState?: string;
  phaseLabel: string | null;
  /** Configured polling interval for the current state in ms (`null` for `timer` and `event`). */
  intervalMs?: number | null;
  consecutiveFailures?: number;
  lastError?: string | null;
  createdAt: number;
  deadlineAt: number;
  lastCheckedAt: number | null;
  nextCheckAt: number;
}
