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
  /** A touch or a press went down on the button. */
  pressStart: () => void;
  /** The button's `onPressUp`: `onPress` follows unless the press was cancelled. */
  pressEnd: () => void;
  /** The touch on the button lifted. */
  touchEnd: () => void;
  /** The system cancelled the touch on the button. */
  touchCancel: () => void;
  quote: () => void;
  dismiss: () => void;
  dispose: () => void;
}

/**
 * The press on the Quote button: `down` until its touch lifts (`lifted`) or its
 * press ends with the touch still down (`ended`), whichever comes first.
 */
type QuotePress = "none" | "down" | "lifted" | "ended";

/**
 * Coordinates the floating Quote overlay button against selection-clearing on pointer-down.
 * The desktop clears the text selection before the button's press-down, so an empty
 * selection keeps the button through that turn (a click on it can still quote) and
 * drops it on the next turn. A press already down holds it until release. Scrolls
 * and clicks elsewhere dismiss it.
 *
 * A release arrives as separate events, and timers can run between any two of them,
 * so their order alone tells a click from an aborted press. A click is touch end,
 * press up, press. A press dragged off the button is cancelled first: press up, then
 * touch end, with no press between them.
 */
export function createQuoteSelection(options: {
  phone: () => boolean;
  onQuote: (conversationId: string, text: string) => void;
}): QuoteSelectionController {
  const selection = signal<QuotedSelection | undefined>(undefined);
  let press: QuotePress = "none";
  // The text selection is already empty: only a press keeps the button.
  let collapsed = false;
  let dropTimer: ReturnType<typeof setTimeout> | undefined;

  function cancelDrop() {
    if (dropTimer === undefined) return;
    clearTimeout(dropTimer);
    dropTimer = undefined;
  }

  function resetPress() {
    cancelDrop();
    press = "none";
    collapsed = false;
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
    collapsed = true;
    if (press !== "none") return;
    cancelDrop();
    dropTimer = setTimeout(dismiss, 0);
  }

  function pressStart() {
    cancelDrop();
    press = "down";
  }

  function pressEnd() {
    if (press === "down") press = "ended";
    else if (press === "lifted") press = "none";
  }

  function touchEnd() {
    if (press === "down") press = "lifted";
    else if (press === "ended") abortPress();
  }

  /** The press is over and no `onPress` comes: an empty selection takes the button with it. */
  function abortPress() {
    press = "none";
    if (collapsed) dismiss();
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
    touchEnd,
    touchCancel: abortPress,
    quote,
    dismiss,
    dispose: resetPress,
  };
}
