/**
 * The one matcher of paths, for the machine that ranks what it found and the client that filters
 * what it remembers.
 *
 * Adapted from Paseo (`packages/protocol/src/search/text-match.ts`, commit `b24eab7`,
 * Copyright (c) 2025-present Mohamed Boudra, Apache License 2.0; see `./LICENSE`). Kept: the
 * exact tiers. Left out: the typo tier and the multi-field scoring, which a path picker does not
 * use. Changed for eta: every character typed is matched as it is (no pattern syntax, and a
 * symbol is never dropped), and characters scattered apart match within a folder's name only,
 * not across the path it is in.
 *
 * A match is a tier and the offset it was found at; lower is better on both, so a caller sorts
 * ascending and never has to invent a scale.
 */

export interface MatchScore {
  tier: number;
  offset: number;
  /** How far apart the characters of a scattered match are; absent for a contiguous one. */
  spread?: number;
}

/** The tiers, best to worst. */
export const MATCH_TIER = {
  exact: 0,
  wholeWord: 1,
  prefix: 2,
  wordStart: 3,
  substring: 4,
  subsequence: 5,
} as const;

function isWordBoundary(ch: string | undefined): boolean {
  if (ch === undefined) return true;
  return !/[a-z0-9]/.test(ch);
}

function scoreSubstring(query: string, text: string): MatchScore | null {
  let best: MatchScore | null = null;
  let from = 0;
  while (from <= text.length - query.length) {
    const found = text.indexOf(query, from);
    if (found === -1) break;
    const startsAtBoundary = found === 0 || isWordBoundary(text[found - 1]);
    const endsAtBoundary = isWordBoundary(text[found + query.length]);
    const tier =
      startsAtBoundary && endsAtBoundary
        ? MATCH_TIER.wholeWord
        : found === 0
          ? MATCH_TIER.prefix
          : startsAtBoundary
            ? MATCH_TIER.wordStart
            : MATCH_TIER.substring;
    if (
      best === null ||
      tier < best.tier ||
      (tier === best.tier && found < best.offset)
    )
      best = { tier, offset: found };
    from = found + 1;
  }
  return best;
}

/** The query's characters in order within one whitespace-free run: `pasbab` finds `paseo-babysit`. */
function scoreSubsequence(query: string, text: string): MatchScore | null {
  let at = 0;
  let first = -1;
  let last = -1;
  for (let index = 0; index < text.length && at < query.length; index += 1) {
    if (/\s/u.test(text[index]!)) {
      at = 0;
      first = -1;
      last = -1;
      continue;
    }
    if (text[index] !== query[at]) continue;
    if (first === -1) first = index;
    last = index;
    at += 1;
  }
  if (at !== query.length || first === -1) return null;
  return {
    tier: MATCH_TIER.subsequence,
    offset: first,
    spread: last - first + 1,
  };
}

/** How `query` matches `text`, whatever the case; null when it does not. An empty query matches. */
export function scoreMatch(query: string, text: string): MatchScore | null {
  if (query === "") return { tier: MATCH_TIER.exact, offset: 0 };
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (t === q) return { tier: MATCH_TIER.exact, offset: 0 };
  return scoreSubstring(q, t) ?? scoreSubsequence(q, t);
}

interface Joined {
  value: string;
  offsets: number[];
}

/** What sits between the words of a name or a path, and so does not count between them. */
const JOINER = /[\s/\\\-_.]/u;

/** A text without its joiners, with where each character left came from. */
function joined(value: string): Joined {
  let text = "";
  const offsets: number[] = [];
  for (let index = 0; index < value.length; index += 1) {
    if (JOINER.test(value[index]!)) continue;
    text += value[index]!;
    offsets.push(index);
  }
  return { value: text, offsets };
}

/**
 * The query's words, each found whole and in order, whatever joins them: `eta web` finds
 * `eta/apps/web`, and `node.js` finds `nodejs`. One word is a substring match; several are a
 * scattered one, as far apart as their first and last characters.
 */
function scoreWords(query: string, path: string): MatchScore | null {
  const words = query
    .split(/[\s/\\]+/u)
    .map((word) => joined(word).value)
    .filter((word) => word !== "");
  const text = joined(path);
  if (words.length === 0 || text.value === "") return null;
  if (words.length === 1) {
    const found = scoreSubstring(words[0]!, text.value);
    return found && { ...found, offset: text.offsets[found.offset]! };
  }
  let from = 0;
  let first = -1;
  let last = -1;
  for (const word of words) {
    const at = text.value.indexOf(word, from);
    if (at === -1) return null;
    if (first === -1) first = at;
    last = at + word.length - 1;
    from = at + word.length;
  }
  return {
    tier: MATCH_TIER.subsequence,
    offset: text.offsets[first]!,
    spread: text.offsets[last]! - text.offsets[first]! + 1,
  };
}

/**
 * Match a query against a whole displayed path. In order: the text as typed, anywhere in the
 * path; its words in order, whatever joins them; its characters scattered within the last part,
 * the folder's own name.
 */
export function scorePathMatch(query: string, path: string): MatchScore | null {
  if (query === "") return { tier: MATCH_TIER.exact, offset: 0 };
  const q = query.toLowerCase();
  const p = path.toLowerCase();
  if (p === q) return { tier: MATCH_TIER.exact, offset: 0 };
  const typed = scoreSubstring(q, p);
  if (typed !== null) return typed;
  const words = scoreWords(q, p);
  if (words !== null) return words;
  const start = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1;
  const scattered = scoreSubsequence(q, p.slice(start));
  return scattered && { ...scattered, offset: scattered.offset + start };
}

/** Better first: the tier, then the offset, then how spread out it is. */
export function compareMatchScores(a: MatchScore, b: MatchScore): number {
  if (a.tier !== b.tier) return a.tier - b.tier;
  if (a.offset !== b.offset) return a.offset - b.offset;
  return (a.spread ?? 0) - (b.spread ?? 0);
}
