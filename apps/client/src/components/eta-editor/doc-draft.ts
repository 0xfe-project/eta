import type { DocNode } from "@eta/client-contracts/composer-doc";
import { isBlankDoc } from "@eta/client-contracts/composer-doc";
import { signal, Storage } from "nsh";

const opened = new Map<string, ReturnType<typeof createDocDraft>>();

function createDocDraft(key: string) {
  const ready = signal(false);
  let doc: DocNode | null = null;
  let dirty = false;
  let writing: Promise<void> | null = null;
  void Storage.getItem(key)
    .then((raw) => {
      if (raw) doc = JSON.parse(raw) as DocNode;
    })
    .catch(() => {})
    .finally(() => ready.set(true));
  function scheduleWrite(): Promise<void> {
    dirty = true;
    if (!writing) {
      writing = (async () => {
        await Promise.resolve();
        try {
          while (dirty) {
            dirty = false;
            const next = doc;
            try {
              if (!next || isBlankDoc(next)) {
                await Storage.removeItem(key);
              } else {
                await Storage.setItem(key, JSON.stringify(next));
              }
            } catch {
              // ignore storage write errors
            }
          }
        } finally {
          writing = null;
        }
      })();
    }
    return writing;
  }
  return {
    ready,
    doc: () => doc,
    flushed: () => writing ?? Promise.resolve(),
    save(next: DocNode) {
      doc = next;
      void scheduleWrite();
    },
  };
}

/**
 * A draft that is only a document (a task's comment, a popover's words), kept in `Storage` under
 * `key` so it outlives the view and the app. The chat's composer has its own store, which also
 * holds its uploads and outbox.
 */
export function openDocDraft(key: string) {
  let draft = opened.get(key);
  if (!draft) {
    draft = createDocDraft(key);
    opened.set(key, draft);
  }
  return draft;
}
