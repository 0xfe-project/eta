import type { MessageView } from "@eta/client-contracts";
import { effect, signal } from "nsh";
import { conversationsApi } from "../api/domains/conversations";
import { useSubmit } from "../api/use-submit";
import { uiText } from "../i18n";
import { problemText } from "../services/problem-text";

export type RecallKind = "pull" | "drop";

/**
 * Takes a held message back, to edit it or to drop it. `busy` names the last one asked for and
 * `notice` says why one did not work, until it goes by itself.
 */
export function useRecall(options: {
  conversationId: () => string;
  waitingNames: (message: MessageView) => string;
  onPullBack: (message: MessageView) => void;
  onSettled: () => void;
}) {
  const submit = useSubmit(conversationsApi.mutations.recall, {
    errorPolicy: "inline",
    lock: "each",
    key: (vars) => vars.messageId,
  });
  const busy = signal<{ id: string; kind: RecallKind } | undefined>(undefined);
  const notice = signal("");
  effect(() => {
    if (!notice()) return;
    const timer = setTimeout(() => notice.set(""), 6000);
    return () => clearTimeout(timer);
  });

  function take(message: MessageView, kind: RecallKind) {
    if (submit.pending(message.id)) return;
    busy.set({ id: message.id, kind });
    notice.set("");
    void submit.run(
      { conversationId: options.conversationId(), messageId: message.id },
      {
        onSuccess: ({ recalled }) => {
          if (!recalled)
            notice.set(
              uiText("queueTaken", { names: options.waitingNames(message) }),
            );
          else if (kind === "pull") options.onPullBack(message);
        },
        onError: (error) =>
          notice.set(
            uiText(kind === "pull" ? "queuePullFailed" : "queueDropFailed", {
              reason: problemText(error),
            }),
          ),
        onSettled: () => {
          busy.set(undefined);
          options.onSettled();
        },
      },
    );
  }

  return { busy, notice, take };
}
