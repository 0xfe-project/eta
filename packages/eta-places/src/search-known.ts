import type { PathRules } from "./rules";
import { pathModule } from "./rules";

export const MAX_KNOWN_READS = 8;
const KNOWN_WAIT_MS = 100;

export interface KnownListing {
  names: string[];
  truncated: boolean;
}

/** A hint is an absolute local directory, never a drive root, share, or a route through a skipped name. */
function anchors(
  rules: PathRules,
  hints: readonly string[],
  parents: string[],
  skip: (name: string) => boolean,
): Map<string, number> {
  const p = pathModule(rules.flavor);
  const roots = new Map<string, number>();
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
      while (i < n && parts[parts.length - n + i]!.toLowerCase() === parents[i])
        i++;
      if (i === n) break;
      n--;
    }
    if (n > 0 || parents.length === 0) roots.set(p.join(root, ...parts), n);
  }
  return roots;
}

/** Only direct children of known roots, or exact components explicitly typed below them. */
export async function searchKnown(
  rules: PathRules,
  typed: string,
  hints: readonly string[],
  max: number,
  skip: (name: string) => boolean,
  read: (dir: string) => Promise<KnownListing | false | undefined>,
): Promise<{ paths: string[]; truncated: boolean } | undefined> {
  const parts = typed.split(rules.flavor === "win32" ? /[\\/]+/ : /\/+/);
  const literal = parts.pop()!;
  if (parts.some((part) => !part || skip(part)) || (literal && skip(literal)))
    return undefined;
  const term = literal.toLowerCase();
  const parents = parts.map((part) => part.toLowerCase());
  const roots = anchors(rules, hints, parents, skip);
  if (!roots.size) return undefined;

  const seen = new Set<string>();
  // Literal spelling, then case-insensitive exact, then prefix. Cap each tier only after
  // distinguishing them: a case-sensitive volume can contain both `Repo` and `repo`.
  const tiers: [string[], string[], string[]] = [[], [], []];
  let recognized = false;
  let truncated = false;
  let stopped = false;
  async function inspect(dir: string, depth: number): Promise<void> {
    if (stopped || seen.has(dir)) return;
    if (seen.size === MAX_KNOWN_READS) {
      truncated = true;
      return;
    }
    seen.add(dir);
    const listing = await read(dir);
    if (stopped || listing === false) return;
    if (!listing) {
      truncated = true;
      return;
    }
    truncated ||= listing.truncated;
    const parent = parents[depth];
    if (parent === undefined) recognized = true;
    const next: Promise<void>[] = [];
    const counts = [0, 0, 0];
    for (const name of listing.names) {
      const folded = name.toLowerCase();
      if (parent !== undefined) {
        if (folded !== parent) continue;
        if (seen.size === MAX_KNOWN_READS) {
          truncated = true;
          break;
        }
        next.push(inspect(rules.join(dir, name), depth + 1));
      } else if (folded.startsWith(term)) {
        const tier = name === literal ? 0 : folded === term ? 1 : 2;
        if (counts[tier]! < max) {
          counts[tier]!++;
          tiers[tier].push(rules.join(dir, name));
        } else {
          truncated = true;
          if (!term) break;
        }
      }
    }
    await Promise.all(next);
  }

  // A stale mounted workspace must not hold up hits from responsive disks. Pending reads still
  // belong to the machine's cache; the next keystroke joins them rather than starting more.
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      truncated = true;
      resolve();
    }, KNOWN_WAIT_MS);
  });
  try {
    await Promise.race([
      Promise.all(
        [...roots]
          .sort((a, b) => b[1] - a[1])
          .map(([dir, depth]) => inspect(dir, depth)),
      ),
      deadline,
    ]);
  } finally {
    stopped = true;
    clearTimeout(timer);
  }
  const paths = tiers.flatMap((tier) => tier.sort());
  if (!paths.length && !(term === "" && recognized)) return undefined;
  return {
    paths: paths.slice(0, max),
    truncated: truncated || paths.length > max,
  };
}
