import {
  fuzzyScore,
  hashAt,
  mentionAt,
} from "@eta/client-contracts/composer-menu";
import { mentionLabel } from "@eta/client-contracts/composer-target";

export interface CompletionMember {
  id: string;
  name: string;
  busy?: boolean;
}

export type CompletionTrigger =
  | { kind: "mention"; query: string; start: number; end: number }
  | { kind: "file"; query: string; start: number; end: number };

export type CompletionItem =
  | {
      kind: "member";
      id: string;
      label: string;
      insertText: string;
      busy: boolean;
    }
  | {
      kind: "everyone";
      id: "everyone";
      label: string;
      insertText: string;
    }
  | {
      kind: "file";
      id: string;
      label: string;
      insertText: string;
    };

const MAX_MENTION_ITEMS = 8;
const MAX_FILE_ITEMS = 10;

/**
 * Detects an active `@mention` or `#file` trigger immediately before `cursor`
 * (defaults to end of `text`).
 */
export function detectCompletionTrigger(
  text: string,
  cursor: number = text.length,
): CompletionTrigger | null {
  const clamped = Math.max(0, Math.min(cursor, text.length));
  const before = text.slice(0, clamped);
  const mention = mentionAt(before);
  if (mention !== null) {
    return {
      kind: "mention",
      query: mention.query,
      start: mention.start,
      end: clamped,
    };
  }
  const hash = hashAt(before);
  if (hash !== null) {
    return {
      kind: "file",
      query: hash.query,
      start: hash.start,
      end: clamped,
    };
  }
  return null;
}

/** Filters and ranks completion candidates for an active `@` or `#` trigger. */
export function filterCompletionItems(
  trigger: CompletionTrigger,
  options: {
    members: readonly CompletionMember[];
    files: readonly string[];
    hasProject?: boolean;
    everyoneLabel?: string;
  },
): CompletionItem[] {
  if (trigger.kind === "mention") {
    const query = trigger.query.trim();
    const members: CompletionItem[] = options.members
      .map((member) => {
        const label = mentionLabel(member, options.members);
        const score = query ? fuzzyScore(query, label) : 0;
        return { member, label, score };
      })
      .filter((entry) => entry.score >= 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_MENTION_ITEMS)
      .map((entry) => ({
        kind: "member",
        id: entry.member.id,
        label: entry.label,
        insertText: `@${entry.label} `,
        busy: Boolean(entry.member.busy),
      }));

    if (options.members.length > 1) {
      const everyoneText = options.everyoneLabel ?? "everyone";
      const qLower = query.toLowerCase();
      const matchesEveryone =
        !qLower ||
        "everyone".includes(qLower) ||
        "所有人".includes(qLower) ||
        everyoneText.toLowerCase().includes(qLower);
      if (matchesEveryone) {
        members.push({
          kind: "everyone",
          id: "everyone",
          label: everyoneText,
          insertText: `@${everyoneText} `,
        });
      }
    }
    return members;
  }

  if (!options.hasProject) return [];
  const query = trigger.query.trim();
  return options.files
    .map((file) => ({
      file,
      score: query ? fuzzyScore(query, file) : 0,
    }))
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_FILE_ITEMS)
    .map((entry) => ({
      kind: "file",
      id: entry.file,
      label: entry.file,
      insertText: `${entry.file} `,
    }));
}

/** Replaces the active trigger range in `text` with `item.insertText` and returns the new cursor. */
export function applyCompletionItem(
  text: string,
  trigger: CompletionTrigger,
  item: CompletionItem,
): { text: string; cursor: number } {
  const nextText =
    text.slice(0, trigger.start) + item.insertText + text.slice(trigger.end);
  return {
    text: nextText,
    cursor: trigger.start + item.insertText.length,
  };
}
