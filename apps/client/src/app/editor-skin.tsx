import type { JSX } from "nsh";
import type { EditorStyle } from "../shared/editor-skin-types";
import {
  EtaEditorSkinProvider,
  legacyEditorSkin,
} from "../components/eta-editor";
import { nextEditorSkin } from "../next/ui/editor-skin";

/** Provides the Next UI ("Colorful") editor skin to all nested `EtaEditor` and `TextSystem` views. */
export function NextEditorSkinScope(props: { children?: JSX.Element }) {
  return (
    <EtaEditorSkinProvider value={nextEditorSkin}>
      {props.children}
    </EtaEditorSkinProvider>
  );
}

/** Selects `"next"` or `"legacy"` editor skin when `surface` is specified; otherwise inherits context. */
export function EditorSurfaceSkin(props: {
  surface?: EditorStyle;
  children?: JSX.Element;
}) {
  if (props.surface === "next") {
    return (
      <EtaEditorSkinProvider value={nextEditorSkin}>
        {props.children}
      </EtaEditorSkinProvider>
    );
  }
  if (props.surface === "legacy") {
    return (
      <EtaEditorSkinProvider value={legacyEditorSkin}>
        {props.children}
      </EtaEditorSkinProvider>
    );
  }
  return <>{props.children}</>;
}
