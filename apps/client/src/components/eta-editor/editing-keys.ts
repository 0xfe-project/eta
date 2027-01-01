import type { RichEditorSession } from "nsh/base";
import { platform } from "nsh";
import {
  command,
  defineExtension,
  deleteRange,
  RichEditorPlugin,
} from "nsh/base";
import { oneStep } from "./step";

interface ResolvedPosInfo {
  parentOffset?: number;
  start?: number;
  end?: number;
}

interface SegmenterLike {
  segment: (input: string) => Iterable<{ segment: string; index: number }>;
}

const graphemeSegmenter: SegmenterLike | undefined =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new (
        Intl as unknown as {
          Segmenter: new (
            locale?: string,
            options?: { granularity: "grapheme" | "word" },
          ) => SegmenterLike;
        }
      ).Segmenter(undefined, { granularity: "grapheme" })
    : undefined;

const wordSegmenter: SegmenterLike | undefined =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new (
        Intl as unknown as {
          Segmenter: new (
            locale?: string,
            options?: { granularity: "grapheme" | "word" },
          ) => SegmenterLike;
        }
      ).Segmenter(undefined, { granularity: "word" })
    : undefined;

/** UTF-16 length of the last grapheme cluster in `text`. */
export function lastGraphemeLength(text: string): number {
  if (!text) return 0;
  if (graphemeSegmenter) {
    let last = "";
    for (const part of graphemeSegmenter.segment(text)) last = part.segment;
    if (last.length > 0) return last.length;
  }
  const code = text.charCodeAt(text.length - 1);
  if (code >= 0xdc00 && code <= 0xdfff && text.length >= 2) return 2;
  return 1;
}

/** UTF-16 length of the first grapheme cluster in `text`. */
export function firstGraphemeLength(text: string): number {
  if (!text) return 0;
  if (graphemeSegmenter) {
    for (const part of graphemeSegmenter.segment(text)) {
      if (part.segment.length > 0) return part.segment.length;
    }
  }
  const code = text.charCodeAt(0);
  if (code >= 0xd800 && code <= 0xdbff && text.length >= 2) return 2;
  return 1;
}

/** UTF-16 length of the word (plus trailing whitespace) before the end of `text`. */
export function wordBackwardLength(text: string): number {
  if (!text) return 0;
  const trimmed = text.replace(/\s+$/, "");
  const trailingSpaces = text.length - trimmed.length;
  if (!trimmed) return text.length;

  if (wordSegmenter) {
    let last = "";
    for (const part of wordSegmenter.segment(trimmed)) last = part.segment;
    if (last.length > 0) return trailingSpaces + last.length;
  }

  const wordMatch = /[\p{L}\p{N}_]+$/u.exec(trimmed);
  if (wordMatch) return trailingSpaces + wordMatch[0].length;
  const punctMatch = /[^\p{L}\p{N}_\s]+$/u.exec(trimmed);
  if (punctMatch) return trailingSpaces + punctMatch[0].length;
  return trailingSpaces + lastGraphemeLength(trimmed);
}

function isSelectionNonEmpty(session: RichEditorSession): boolean {
  const { type, anchor, head } = session.selection;
  return type !== "text" || anchor !== head;
}

function contiguousTextBefore(
  session: RichEditorSession,
  blockStart: number,
  head: number,
): number {
  let pos = head;
  while (pos > blockStart && session.nodeAt(pos - 1)?.type === "text") {
    pos--;
  }
  return pos;
}

function contiguousTextAfter(
  session: RichEditorSession,
  head: number,
  blockEnd: number,
): number {
  let pos = head;
  while (pos < blockEnd && session.nodeAt(pos)?.type === "text") {
    pos++;
  }
  return pos;
}

function runAppleDeleteKey(session: RichEditorSession, key: string): void {
  if (isSelectionNonEmpty(session)) {
    session.run(oneStep(command("deleteSelection")));
    return;
  }

  const head = session.selection.head;
  if (typeof head !== "number") return;
  const resolved = session.resolve(head) as ResolvedPosInfo | null;
  if (!resolved) return;
  const start = resolved.start ?? head - (resolved.parentOffset ?? 0);
  const end = resolved.end ?? head;

  switch (key) {
    case "Ctrl-u": {
      if (head > start) {
        session.run(oneStep(deleteRange({ from: start, to: head })));
      }
      return;
    }
    case "Ctrl-k": {
      if (head < end) {
        session.run(oneStep(deleteRange({ from: head, to: end })));
      } else {
        session.run(oneStep(command("joinForward")));
      }
      return;
    }
    case "Ctrl-w": {
      if (head <= start) {
        session.run(oneStep(command("joinBackward")));
        return;
      }
      if (session.nodeAt(head - 1)?.type !== "text") {
        session.run(oneStep(deleteRange({ from: head - 1, to: head })));
        return;
      }
      const runStart = contiguousTextBefore(session, start, head);
      const before = session.textBetween(runStart, head, "\n");
      const count = wordBackwardLength(before);
      if (count > 0) {
        session.run(
          oneStep(
            deleteRange({ from: Math.max(runStart, head - count), to: head }),
          ),
        );
      }
      return;
    }
    case "Ctrl-h": {
      if (head <= start) {
        session.run(oneStep(command("joinBackward")));
        return;
      }
      if (session.nodeAt(head - 1)?.type !== "text") {
        session.run(oneStep(deleteRange({ from: head - 1, to: head })));
        return;
      }
      const runStart = contiguousTextBefore(
        session,
        Math.max(start, head - 16),
        head,
      );
      const before = session.textBetween(runStart, head, "\n");
      const count = lastGraphemeLength(before);
      if (count > 0) {
        session.run(
          oneStep(
            deleteRange({ from: Math.max(runStart, head - count), to: head }),
          ),
        );
      }
      return;
    }
    case "Ctrl-d": {
      if (head >= end) {
        session.run(oneStep(command("joinForward")));
        return;
      }
      if (session.nodeAt(head)?.type !== "text") {
        session.run(oneStep(deleteRange({ from: head, to: head + 1 })));
        return;
      }
      const runEnd = contiguousTextAfter(
        session,
        head,
        Math.min(end, head + 16),
      );
      const after = session.textBetween(head, runEnd, "\n");
      const count = firstGraphemeLength(after);
      if (count > 0) {
        session.run(
          oneStep(
            deleteRange({ from: head, to: Math.min(runEnd, head + count) }),
          ),
        );
      }
      break;
    }
  }
}

/**
 * Adds standard Apple / Emacs control-key delete shortcuts (`Ctrl-u`, `Ctrl-k`, `Ctrl-w`,
 * `Ctrl-h`, `Ctrl-d`) to `RichEditor` on macOS/iOS, where `nsh`'s built-in keymap either
 * leaves them unbound or only deletes non-empty selections.
 */
export function appleEditingKeysExtension(options: {
  getSession: () => RichEditorSession | undefined;
  composing: () => boolean;
}) {
  if (platform.os !== "macos" && platform.os !== "ios") return [];
  const plugin = new RichEditorPlugin("eta-apple-editing-keys").captureKeys(
    ["Ctrl-u", "Ctrl-k", "Ctrl-w", "Ctrl-h", "Ctrl-d"],
    (key) => {
      const session = options.getSession();
      if (!session || session.composing || options.composing()) return;
      runAppleDeleteKey(session, key);
    },
  );
  plugin.capturing = true;
  return [
    defineExtension({
      name: "etaAppleEditingKeys",
      // Above StarterKit's core keymap (100), below submitKeys (1000) and mentionSuggestion (1100).
      priority: 950,
      addProseMirrorPlugins: () => [plugin],
    }),
  ];
}
