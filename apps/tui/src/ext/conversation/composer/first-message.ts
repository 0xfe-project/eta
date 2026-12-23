import type { WireClient } from "../../../connection/types";
import type { Feed } from "../feed/store";
import type { ComposerEditor } from "./editor";
import type { Written } from "./undelivered";

const waiting = new WeakMap<WireClient, Map<string, Written>>();

export function queueFirstMessage(
  wire: WireClient,
  conversationId: string,
  message: Written,
): void {
  let queued = waiting.get(wire);
  if (queued === undefined) {
    queued = new Map();
    waiting.set(wire, queued);
  }
  queued.set(conversationId, message);
}

export function deliverFirstMessage(
  wire: WireClient,
  feed: Feed,
  editor: ComposerEditor,
): () => void {
  const message = waiting.get(wire)?.get(feed.conversationId);
  if (message === undefined) return () => {};
  waiting.get(wire)!.delete(feed.conversationId);
  editor.place(message);
  const placed = editor.getText();
  let done = false;
  const submit = () => {
    if (done || !feed.store.getState().loaded) return;
    if (!wire.can("conversations.send")) return;
    done = true;
    editor.submitPlaced(placed);
  };
  const release = feed.store.subscribe(submit);
  submit();
  return release;
}
