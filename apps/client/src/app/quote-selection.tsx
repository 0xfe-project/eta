import type { MessageView } from "@eta/client-contracts";
import type { Bounds, ViewRef } from "nsh";
import type { TextSelection } from "../components/eta-editor";
import { signal } from "nsh";

export type { TextSelection } from "../components/eta-editor";
export {
  selectedText,
  selectShown,
  takeShownCopies,
} from "../components/eta-editor";

interface QuotedSelection {
  message: MessageView;
  /** The selected text as the reply reads (mentions as `@Ada`). */
  read: () => string;
  at: Bounds | ViewRef;
}

export interface QuoteSelectionController {
  current: () => QuotedSelection | undefined;
  select: (
    message: MessageView,
    event: TextSelection,
    reply: ViewRef | undefined,
  ) => void;
  pressStart: () => void;
  pressEnd: () => void;
  quote: () => void;
  dismiss: () => void;
  dispose: () => void;
}

/**
 * Coordinates the floating Quote overlay button against selection-clearing on pointer-down.
 * The desktop clears the text selection before the button's press-down, so an empty
 * selection keeps the button through that turn (a click on it can still quote) and
 * drops it on the next turn. A press already down holds it until release. Scrolls
 * and clicks elsewhere dismiss it.
 */
export function createQuoteSelection(options: {
  phone: () => boolean;
  onQuote: (conversationId: string, text: string) => void;
}): QuoteSelectionController {
  const selection = signal<QuotedSelection | undefined>(undefined);
  let pressing = false;
  let clearedDuringPress = false;
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;

  function cancelRelease() {
    if (releaseTimer === undefined) return;
    clearTimeout(releaseTimer);
    releaseTimer = undefined;
  }

  function resetPress() {
    cancelRelease();
    pressing = false;
    clearedDuringPress = false;
  }

  function select(
    message: MessageView,
    event: TextSelection,
    reply: ViewRef | undefined,
  ) {
    const text = event.text.trim();
    // Where the platform gives no box around the selection (the web), the
    // button goes over the reply instead. A phone has its own edit menu.
    const at = event.pageBounds ?? reply;
    if (text && at && !options.phone()) {
      resetPress();
      selection.set({ message, read: event.read, at });
      return;
    }
    if (selection()?.message.id !== message.id) return;
    // The selection collapsed. On the desktop the mouse-down that hits Quote
    // clears the text selection before `onPressDown`, and unmounting here
    // drops the click. Remember the clear and let this turn finish so
    // `pressStart` / `quote` still see the button; a click elsewhere drops
    // it on the next turn. A press already in progress keeps it until release.
    clearedDuringPress = true;
    if (pressing) return;
    cancelRelease();
    releaseTimer = setTimeout(() => {
      releaseTimer = undefined;
      if (pressing) return;
      clearedDuringPress = false;
      selection.set(undefined);
    }, 0);
  }

  function pressStart() {
    cancelRelease();
    // Idempotent across capture-phase touch start and press-down so a second
    // start signal does not wipe a selection clear already observed.
    if (pressing) return;
    pressing = true;
  }

  function pressEnd() {
    if (!pressing) return;
    cancelRelease();
    // Defer clearing past the synchronous `onPress` dispatch that follows
    // `onPressUp` / `onTouchEndCapture`, so aborted clicks still clean up.
    releaseTimer = setTimeout(() => {
      releaseTimer = undefined;
      const shouldClear = clearedDuringPress;
      pressing = false;
      clearedDuringPress = false;
      if (shouldClear) selection.set(undefined);
    }, 0);
  }

  function quote() {
    const current = selection();
    resetPress();
    if (!current) return;
    selection.set(undefined);
    const text = current.read().trim();
    if (text) options.onQuote(current.message.conversationId, text);
  }

  function dismiss() {
    resetPress();
    if (selection()) selection.set(undefined);
  }

  return {
    current: () => selection(),
    select,
    pressStart,
    pressEnd,
    quote,
    dismiss,
    dispose: resetPress,
  };
}
