import type { PopupOpenChangeReason } from "nsh-ui-sdk/behaviors";
import type { PopoverProps } from "nsh/base";
import { usePrimitive } from "nsh-ui-sdk";
import { popover } from "nsh-ui-sdk/primitives";
import { createCoveredCancel } from "./covered-layer";
import { layerStack } from "./dismissable";

export type PopoverOpenChangeReason = PopupOpenChangeReason;

type NativeOpenChange = Parameters<
  NonNullable<PopoverProps["onOpenChange"]>
>[0];

const reasons: Partial<
  Record<NativeOpenChange["reason"], PopoverOpenChangeReason>
> = {
  triggerPress: "trigger-press",
  pressOutside: "press-outside",
};

export function createPopoverLayer(source: {
  open: () => boolean;
  closeOnEscape: () => boolean;
  onOpenChange: (open: boolean, reason: PopoverOpenChangeReason) => void;
}) {
  const handle = usePrimitive(popover, {
    get open() {
      return source.open();
    },
    get dismissible() {
      return source.closeOnEscape();
    },
    onOpenChange: (open, details) => source.onOpenChange(open, details.reason),
    stack: layerStack,
  });
  const receiveCancel = createCoveredCancel({
    active: source.open,
    isTop: () => layerStack.isTop(handle.instance.id),
    cancel: () => {
      if (source.closeOnEscape()) handle.api.close({ reason: "escape-key" });
    },
  });

  return {
    open: () => handle.state().open,
    onOpenChange(event: NativeOpenChange) {
      if (event.reason === "cancel") {
        receiveCancel();
        return;
      }
      handle.api.setOpen(event.open, {
        reason: reasons[event.reason] ?? "imperative",
      });
    },
  };
}
