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
  const pending = discovered.roots;
  let truncated = discovered.truncated;
  if (!pending.length) return truncated ? { paths: [], truncated } : undefined;

  interface Visit extends Anchor {
    exactChild?: string;
    leaf?: KnownListing;
  }
  const seen = new Map<string, Visit>();
  const active = new Map<
    string,
    Promise<{ at: Visit; listing: KnownListing | false | undefined }>
  >();
  let available = MAX_KNOWN_READS;
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, Math.max(0, expiresAt - performance.now()));
  });
  try {
    while (pending.length || active.size) {
      if (performance.now() >= expiresAt) {
        truncated = true;
        break;
      }
      for (let i = 0; i < pending.length; ) {
        const at: Visit = pending[i]!;
        const prior = seen.get(at.key);
        if (prior) {
          if (at.literal && !prior.literal) {
            prior.dir = at.dir;
            prior.literal = true;
          }
        } else {
          // Reserve one complete route per admitted root, not the first root's cost for all.
          // A cheap fast root can start while a deeper read is pending on a slow volume.
          const cost = parts.length - at.depth + 1;
          if (cost > available) {
            i++;
            continue;
          }
          available -= cost;
          seen.set(at.key, at);
          active.set(
            at.key,
            read(at.dir).then((listing) => ({ at, listing })),
          );
        }
        pending.splice(i, 1);
      }
      if (!active.size) {
        truncated ||= pending.length > 0;
        break;
      }
      const ready = await Promise.race([deadline, ...active.values()]);
      if (!ready) {
        truncated = true;
        break;
      }
      const { at, listing } = ready;
      active.delete(at.key);
      // The listing consumed one read. Offer its reserved suffix to its children first;
      // if no child matched, the remaining budget is available for another root.
      available += parts.length - at.depth;
      if (!listing) {
        truncated ||= listing === undefined;
        continue;
      }
      truncated ||= listing.truncated;
      const parent = parts[at.depth];
      if (parent === undefined) {
        at.leaf = listing;
        continue;
      }
      const children: Anchor[] = [];
      const addChild = (name: string) => {
        const dir = rules.join(at.dir, name);
        const key = rules.key(dir);
        if (name === parent) at.exactChild = key;
        children.push({
          dir,
          key,
          depth: at.depth + 1,
          literal: at.literal && name === parent,
        });
      };
      if (listing.names.includes(parent)) addChild(parent);
      if (!at.exactChild || rules.flavor !== "win32") {
        for (const name of listing.names) {
          if (name === parent || name.toLowerCase() !== foldedParents[at.depth])
            continue;
          if (children.length === MAX_KNOWN_READS) {
            truncated = true;
            break;
          }
          addChild(name);
          if (rules.flavor === "win32") break;
        }
      }
      pending.unshift(...children);
    }
  } finally {
    clearTimeout(timer);
  }

  const tiers: string[][] = [[], [], [], []];
  let recognizedParent = false;
  // Rank the best observed spelling, not the spelling that happened to start the read. A
  // literal ancestor can improve a Windows alias even after that alias's children were read.
  for (const at of [...seen.values()].sort((a, b) => a.depth - b.depth)) {
    if (at.literal && at.exactChild) {
      const child = seen.get(at.exactChild);
      if (child && !child.literal) {
        child.dir = rules.join(at.dir, parts[at.depth]!);
        child.literal = true;
      }
    }
    const { leaf: listing, dir, literal: literalParent } = at;
    if (!listing) continue;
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

  const paths = tiers.flatMap((tier) => tier.sort());
  if (!paths.length && !recognizedParent && !truncated) return undefined;
  return {
    paths: paths.slice(0, max),
    truncated: truncated || paths.length > max,
    ...(recognizedParent ? { recognizedParent: true } : {}),
  };
}
