export interface Anchor {
  key: string;
  offset: number;
  screenRow: number;
  place?: { width: number; chars: number; sample: string; blanks: number };
}

export interface FindTarget {
  messageId: string;
  seq: number;
  needle: string;
}

export interface TranscriptUi {
  find?: FindTarget | undefined;
  anchor: Anchor | undefined;
  expanded: ReadonlySet<string>;
  expandAll: boolean;
}

export const INITIAL_TRANSCRIPT_UI: TranscriptUi = {
  anchor: undefined,
  expanded: new Set(),
  expandAll: false,
};

export function isExpanded(
  ui: Pick<TranscriptUi, "expanded" | "expandAll">,
  key: string,
): boolean {
  return ui.expandAll !== ui.expanded.has(key);
}

export function toggledExpanded(
  expanded: ReadonlySet<string>,
  key: string,
): ReadonlySet<string> {
  const next = new Set(expanded);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}
