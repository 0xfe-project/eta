/**
 * What `0081-pin-avatar-seeds.sql` needs from outside SQL: the face each agent wears, written out
 * as the shape and colour it is drawn with. Clients used to pick the face of a bare seed (a random
 * string, a template id, the agent's id) with plain FNV-1a, which reads only the low four bits of
 * each character; they now mix the hash first, so a bare seed would draw another face. A seed
 * that names its shape and colour (`etavatar:v3:<shape>:<color>`) draws the same face on every
 * client, so the host stages one for each agent and the migration writes it.
 */
import type { Database } from "bun:sqlite";

/** The shapes and colours a bare seed was hashed into, in the order the clients had them. */
const SHAPES = [
  "claude",
  "circle",
  "pebble",
  "squircle",
  "capsule",
  "triangle",
  "hexagon",
  "cloud",
  "droplet",
  "bear",
  "ghost",
  "bean",
  "flower",
  "diamond",
  "leaf",
  "onigiri",
] as const;
const COLORS = [
  "coral",
  "strawberry",
  "tangerine",
  "lemon",
  "mint",
  "sky",
  "grape",
  "berry",
] as const;

/** Seed versions that name their face outright; any client draws them the same. */
const NAMED = new Set(["v1", "v2", "v3"]);

function fnv1a(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** The seed that names the face `seed` was drawn as before the clients mixed the hash. */
function pinnedAvatarSeed(seed: string): string {
  const parts = seed.split(":");
  if (parts[0] === "etavatar" && parts.length >= 4 && NAMED.has(parts[1]!))
    return seed;
  const h = fnv1a(seed);
  const shape = SHAPES[h % SHAPES.length]!;
  const color = COLORS[Math.floor(h / SHAPES.length) % COLORS.length]!;
  return `etavatar:v3:${shape}:${color}`;
}

interface AgentFaceRow {
  id: string;
  avatar_seed: string | null;
  avatar_seeds: string;
}

/**
 * Put each agent's pinned seed, and its recent seeds pinned, where the migration reads them:
 * `avatar:<agent id>` in `temp.migration_input`, as `{"seed", "seeds"}`. An agent that never drew
 * a face wears its id; it gets that face pinned, and as its first recent one, because the store
 * would otherwise put the bare id back in the list on the next draw. A database from before agents
 * had avatars (0058) has no seeds yet, so every agent there wears its id.
 */
export function stageAvatarPins(db: Database): void {
  const columns = db
    .query<{ name: string }, []>("SELECT name FROM pragma_table_info('agent')")
    .all()
    .map(({ name }) => name);
  if (columns.length === 0) return;
  db.run(
    "CREATE TEMP TABLE IF NOT EXISTS migration_input (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  );
  const insert = db.query(
    "INSERT OR REPLACE INTO temp.migration_input (key, value) VALUES (?, ?)",
  );
  const rows = db
    .query<AgentFaceRow, []>(
      columns.includes("avatar_seed")
        ? "SELECT id, avatar_seed, avatar_seeds FROM agent"
        : "SELECT id, NULL AS avatar_seed, '[]' AS avatar_seeds FROM agent",
    )
    .all();
  for (const row of rows) {
    const seed = pinnedAvatarSeed(row.avatar_seed ?? row.id);
    const recent = JSON.parse(row.avatar_seeds) as string[];
    const seeds = recent.length > 0 ? recent.map(pinnedAvatarSeed) : [seed];
    insert.run(`avatar:${row.id}`, JSON.stringify({ seed, seeds }));
  }
}
