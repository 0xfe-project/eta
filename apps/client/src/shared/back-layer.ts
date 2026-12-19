import {
  dispatchBackPress,
  hasActiveBackHandler,
  registerBackHandler,
} from "./back-handler";

/**
 * Stack of page-level back handlers for Android system back (innermost last).
 *
 * Delegates directly to the unified `back-handler` stack at `"detail"` priority
 * so Legacy page layers interoperate cleanly with overlays, drawers,
 * navigation handlers, and root exit.
 */
export function registerBackLayer(options: {
  onBack: () => void;
  enabled?: () => boolean;
}) {
  return registerBackHandler({
    priority: "detail",
    enabled: options.enabled,
    onBack: () => {
      options.onBack();
      return true;
    },
  });
}

export function hasBackLayer(): boolean {
  return hasActiveBackHandler("detail");
}

export function popBackLayer(): boolean {
  return dispatchBackPress("detail");
}
