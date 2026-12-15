import type { ViewRef } from "nsh";
import { context } from "nsh";

export interface ElementPickerTarget {
  component: string;
  source: string;
  /** The layer it is drawn in; undefined for the app's own window. */
  layer: object | undefined;
  measure: () => ReturnType<ViewRef["measure"]> | undefined;
}

export interface ElementPickerController {
  enabled: () => boolean;
  hovered: () => ElementPickerTarget | undefined;
  bounds: () => Awaited<ReturnType<ViewRef["measure"]>>;
  notice: () =>
    | { text: "pickerCopied" | "pickerCopyFailed"; layer: object | undefined }
    | undefined;
  copy: (target: ElementPickerTarget) => Promise<void>;
  keys: string;
  enter: (target: ElementPickerTarget) => void;
  leave: (target: ElementPickerTarget) => void;
  set: (value: boolean) => void;
}

/** Context holding the global element picker controller for Legacy and Next settings. */
export const ElementPicking = context<ElementPickerController | undefined>(
  undefined,
);
