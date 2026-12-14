import type { JSX } from "nsh";
import type { RichNodeViewProps } from "nsh/base";
import { context, untracked } from "nsh";

export type NodeViewRenderer = (props: RichNodeViewProps) => JSX.Element;

/** Registered per-type atom node views supplied by plugins on the enclosing `EtaEditor`. */
export const NodeViews = context<ReadonlyMap<string, NodeViewRenderer>>(
  new Map(),
);

/**
 * Dispatcher for `RichEditor` atom node views (`pasteBlock`, `mention`, `file`).
 * Keys on node type + id so positional slot reuse across different atom types
 * remounts the matching renderer instead of reusing a stale node view.
 */
export function EtaNodeView(props: RichNodeViewProps) {
  const views = NodeViews();
  const keyOf = () => `${props.node.type}:${String(props.node.attrs.id ?? "")}`;
  return (
    <Each of={[keyOf()]} key={(k) => k}>
      {() => {
        const type = untracked(() => props.node.type);
        const render = views.get(type);
        return render ? render(props) : <></>;
      }}
    </Each>
  );
}
