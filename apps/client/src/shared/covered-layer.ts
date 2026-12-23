import { platform } from "nsh";
import { dispatchBackPress, registerBackHandler } from "./back-handler";
import { layerStack } from "./dismissable";

export function createCoveredCancel(layer: {
  active: () => boolean;
  isTop: () => boolean;
  cancel: () => void;
}) {
  let handingOff = false;
  function passToCovering() {
    if (platform.os === "android") {
      handingOff = true;
      try {
        if (dispatchBackPress("overlay")) return;
      } finally {
        handingOff = false;
      }
    }
    layerStack.dismissTop("escape-key");
  }
  function receive() {
    if (!layer.active()) return;
    if (layer.isTop()) layer.cancel();
    else passToCovering();
  }
  registerBackHandler({
    priority: "overlay",
    enabled: () => layer.active() && !handingOff,
    onBack: receive,
  });
  return receive;
}
