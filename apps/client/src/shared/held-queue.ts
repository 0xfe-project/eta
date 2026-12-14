import type { MessageView } from "@eta/client-contracts";
import type { Delivery } from "./outbox";

export const HELD_QUEUE_COLLAPSE_THRESHOLD = 2;

export type QueuedItem =
  | { kind: "held"; id: string; message: MessageView; heldIndex: number }
  | { kind: "sending"; id: string; delivery: Delivery };

export interface HeldQueuePartition {
  failed: Delivery[];
  queued: QueuedItem[];
  visibleQueued: QueuedItem[];
  queuedCount: number;
  collapsible: boolean;
  collapsed: boolean;
  hiddenCount: number;
}

/**
 * Separates failed outbox deliveries (always visible) from queued/in-flight items
 * and computes auto-collapse visibility when 2+ queued items accumulate.
 */
export function partitionHeldQueue(
  messages: readonly MessageView[],
  sending: readonly Delivery[],
  expanded: boolean,
): HeldQueuePartition {
  const failed: Delivery[] = [];
  const inFlight: QueuedItem[] = [];

  for (const delivery of sending) {
    if (delivery.failure !== undefined) {
      failed.push(delivery);
    } else {
      inFlight.push({
        kind: "sending",
        id: delivery.message.id,
        delivery,
      });
    }
  }

  const queued: QueuedItem[] = [
    ...messages.map((message, heldIndex) => ({
      kind: "held" as const,
      id: message.id,
      message,
      heldIndex,
    })),
    ...inFlight,
  ];

  const queuedCount = queued.length;
  const collapsible = queuedCount >= HELD_QUEUE_COLLAPSE_THRESHOLD;
  const collapsed = collapsible && !expanded;
  const visibleQueued = collapsed ? queued.slice(0, 1) : queued;
  const hiddenCount = collapsed ? queuedCount - visibleQueued.length : 0;

  return {
    failed,
    queued,
    visibleQueued,
    queuedCount,
    collapsible,
    collapsed,
    hiddenCount,
  };
}
