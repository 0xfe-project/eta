import type { DocNode } from "@eta/client-contracts/composer-doc";
import type { EtaEditorHandle } from "../editor";
import type { TextPlugin } from "../plugin";

const DRAFT_SAVE_DEBOUNCE_MS = 300;

/**
 * Keeps the document where the place keeps its draft (each chat, each task, each popover its
 * own), debounced across typing bursts and flushed on unmount or explicit `flush()`: the draft
 * comes back after switching away, closing the app or a crash.
 * The place opens the editor with the saved document (`createEtaEditor({ doc })`), so a restored
 * draft is not an undo step. Reading the old composer's drafts once is the store's job
 * (`legacyDraftToDoc`).
 */
export function draft(
  store: { save: (doc: DocNode) => void },
  options?: { delayMs?: number },
): TextPlugin & { flush: () => void } {
  const delayMs = options?.delayMs ?? DRAFT_SAVE_DEBOUNCE_MS;
  let editor: EtaEditorHandle | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;
  let savedRevision = -1;

  function flush() {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (!editor) return;
    if (!dirty && editor.session.revision === savedRevision) return;
    dirty = false;
    savedRevision = editor.session.revision;
    store.save(editor.doc());
  }

  return {
    name: "draft",
    flush,
    editor: {
      setup(handle) {
        editor = handle;
        savedRevision = handle.session.revision;
        const stop = handle.session.on("revision", ({ revision }) => {
          if (revision === savedRevision && !dirty) return;
          dirty = true;
          if (timer !== undefined) clearTimeout(timer);
          timer = setTimeout(() => {
            timer = undefined;
            flush();
          }, delayMs);
        });
        return () => {
          stop();
          flush();
          editor = undefined;
        };
      },
    },
  };
}
