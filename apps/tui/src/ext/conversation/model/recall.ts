import type { MessageView } from "@eta/client-contracts";
import { isHiddenFromQueue } from "@eta/client-contracts";

export function lastRecallable(
  held: readonly MessageView[],
  taken: ReadonlySet<string>,
): MessageView | undefined {
  return held
    .filter(
      (message) =>
        message.author === "user" &&
        !isHiddenFromQueue(message) &&
        !taken.has(message.id),
    )
    .at(-1);
}
