import type { PathRules } from "./rules";
import { pathModule } from "./rules";

export const MAX_KNOWN_READS = 8;
export const KNOWN_WAIT_MS = 100;

export interface KnownListing {
  names: string[];
  truncated: boolean;
}

interface Anchor {
  dir: string;
  key: string;
  depth: number;
  literal: boolean;
}

function priority(a: Anchor, b: Anchor): number {
  return Number(b.literal) - Number(a.literal) || b.depth - a.depth;
}

/** A hint is an absolute local directory, never a drive root, share, or a route through a skipped name. */
function anchors(
  rules: PathRules,
  hints: readonly string[],
  parents: string[],
  foldedParents: string[],
  skip: (name: string) => boolean,
): { roots: Anchor[]; truncated: boolean } {
  const p = pathModule(rules.flavor);
  const roots: Anchor[] = [];
  let truncated = false;
  for (const hint of hints) {
    const raw = rules.flavor === "win32" ? hint.replaceAll("/", "\\") : hint;
    const root = p.parse(raw).root;
    if (
      (rules.flavor === "win32" ? !/^[a-z]:\\$/i.test(root) : root !== "/") ||
      raw.startsWith(p.sep + p.sep) ||
      raw.includes("\0")
    )
      continue;
    const parts = raw.slice(root.length).split(p.sep).filter(Boolean);
    if (parts.length === 0 || parts.some(skip)) continue;
    // Match the longest prefix of the typed parents that is a complete suffix of this hint.
    // Any remaining components must be found by name in an actual directory listing.
    let n = Math.min(parts.length, parents.length);
    while (n > 0) {
      let i = 0;
      while (
        i < n &&
        parts[parts.length - n + i]!.toLowerCase() === foldedParents[i]
      )
        i++;
      if (i === n) break;
      n--;
    }
    if (n === 0 && parents.length > 0) continue;
    if (parents.length - n + 1 > MAX_KNOWN_READS) {
      truncated = true;
      continue;
    }
    const dir = p.join(root, ...parts);
    const key = rules.key(dir);
    let i = 0;
    while (i < n && parents[i] === parts[parts.length - n + i]) i++;
    const literal = i === n;
    const candidate = { dir, key, depth: n, literal };
    const alias = roots.findIndex((at) => at.key === key);
    if (alias >= 0) {
      if (priority(candidate, roots[alias]!) < 0) roots[alias] = candidate;
    } else if (roots.length < MAX_KNOWN_READS) {
      roots.push(candidate);
    } else {
      truncated = true;
      // Break ties in hint order; a late literal parent must still displace a folded one.
      let worst = roots.length - 1;
      for (let i = worst - 1; i >= 0; i--)
        if (priority(roots[i]!, roots[worst]!) > 0) worst = i;
      if (priority(candidate, roots[worst]!) < 0) {
        roots.splice(worst, 1);
        roots.push(candidate);
      }
    }
  }
  if (
    truncated ||
    roots.reduce((cost, at) => cost + parents.length - at.depth + 1, 0) >
      MAX_KNOWN_READS
  )
    roots.sort(priority);
  return { roots, truncated };
}

interface Match {
  name: string;
  tier: number;
}

function precedes(name: string, tier: number, other: Match): boolean {
  return tier < other.tier || (tier === other.tier && name < other.name);
}

/** Only direct children of known roots, or exact components explicitly typed below them. */
export async function searchKnown(
  rules: PathRules,
  typed: string,
  hints: readonly string[],
  max: number,
  skip: (name: string) => boolean,
  read: (dir: string) => Promise<KnownListing | false | undefined>,
  expiresAt = performance.now() + KNOWN_WAIT_MS,
): Promise<
  | { paths: string[]; truncated: boolean; recognizedParent?: boolean }
  | undefined
> {
  const parts = typed.split(rules.flavor === "win32" ? /[\\/]+/ : /\/+/);
  const literal = parts.pop()!;
  if (parts.some((part) => !part || skip(part)) || (literal && skip(literal)))
    return undefined;
  const term = literal.toLowerCase();
  const foldedParents = parts.map((part) => part.toLowerCase());
  const discovered = anchors(rules, hints, parts, foldedParents, skip);
  const { roots } = discovered;
  let truncated = discovered.truncated;
  if (!roots.length) return truncated ? { paths: [], truncated } : undefined;
  const seen = new Set<string>();
  const tiers: string[][] = [[], [], [], []];
  let recognizedParent = false;
  let stopped = false;

  async function inspect(
    dir: string,
    depth: number,
    literalParent: boolean,
  ): Promise<void> {
    const key = rules.key(dir);
    if (stopped || seen.has(key)) return;
    // Don't spend the last read opening a root that still needs a child listing.
    if (
      MAX_KNOWN_READS - seen.size < parts.length - depth + 1 ||
      performance.now() >= expiresAt
    ) {
      truncated = true;
      return;
    }
    seen.add(key);
    const listing = await read(dir);
    if (stopped || listing === false) return;
    if (!listing) {
      truncated = true;
      return;
    }
    truncated ||= listing.truncated;
    const parent = parts[depth];
    if (parent !== undefined) {
      const next: Promise<void>[] = [];
      const exact = listing.names.includes(parent);
      if (exact)
        next.push(inspect(rules.join(dir, parent), depth + 1, literalParent));
      if (!exact || rules.flavor !== "win32") {
        for (const name of listing.names) {
          if (name === parent || name.toLowerCase() !== foldedParents[depth])
            continue;
          // More than eight distinct POSIX spellings cannot all have been inspected.
          if (next.length === MAX_KNOWN_READS) {
            truncated = true;
            break;
          }
          next.push(inspect(rules.join(dir, name), depth + 1, false));
          if (rules.flavor === "win32") break;
        }
      }
      await Promise.all(next);
      return;
    }
    if (!literal) recognizedParent = true;
    // Select at most max names from this listing. Only these need absolute paths. Keeping the
    // best by full-fragment tier AND name makes the cutoff independent of filesystem order.
    const best: Match[] = [];
    const aliases =
      rules.flavor === "win32" ? new Map<string, Match>() : undefined;
    for (const name of listing.names) {
      const folded = name.toLowerCase();
      if (!folded.startsWith(term)) continue;
      const literalCase = literalParent && name.startsWith(literal);
      const tier = (folded === term ? 0 : 2) + (literalCase ? 0 : 1);
      const alias = aliases?.get(folded);
      if (alias) {
        if (!precedes(name, tier, alias)) continue;
        best.splice(best.indexOf(alias), 1);
      } else if (best.length === max) {
        truncated = true;
        if (!precedes(name, tier, best[max - 1]!)) continue;
        const evicted = best.pop()!;
        aliases?.delete(evicted.name.toLowerCase());
      }
      const match = { name, tier };
      let i = best.length;
      while (i > 0 && precedes(name, tier, best[i - 1]!)) i--;
      best.splice(i, 0, match);
      aliases?.set(folded, match);
    }
    for (const { name, tier } of best) tiers[tier]!.push(rules.join(dir, name));
  }

  // A stale mounted workspace must not hold up hits from responsive disks. Pending reads still
  // belong to the machine's cache; the next keystroke joins them rather than starting more.
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(
      () => {
        truncated = true;
        stopped = true;
        resolve();
      },
      Math.max(0, expiresAt - performance.now()),
    );
  });
  try {
    // Each worker can follow a whole typed path. Independent workers let a responsive root
    // descend without waiting for an earlier read on a slow mount.
    let cursor = 0;
    const cost = parts.length - roots[0]!.depth + 1;
    async function worker() {
      while (cursor < roots.length) {
        if (stopped) return;
        const { dir, depth, literal } = roots[cursor++]!;
        await inspect(dir, depth, literal);
      }
    }
    const workers = Math.min(roots.length, Math.floor(MAX_KNOWN_READS / cost));
    await Promise.race([
      Promise.all(Array.from({ length: workers }, worker)),
      deadline,
    ]);
  } finally {
    stopped = true;
    clearTimeout(timer);
  }
  const paths = tiers.flatMap((tier) => tier.sort());
  if (!paths.length && !recognizedParent && !truncated) return undefined;
  return {
    paths: paths.slice(0, max),
    truncated: truncated || paths.length > max,
    ...(recognizedParent ? { recognizedParent: true } : {}),
  };
}
