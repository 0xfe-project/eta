export type ShapeId =
  | "claude"
  | "circle"
  | "pebble"
  | "squircle"
  | "capsule"
  | "triangle"
  | "hexagon"
  | "cloud"
  | "droplet"
  | "bear"
  | "ghost"
  | "bean"
  | "flower"
  | "diamond"
  | "leaf"
  | "onigiri";

export interface AvatarShape {
  id: ShapeId;
  label: string;
}

export const SHAPES: readonly AvatarShape[] = [
  { id: "claude", label: "Petal" },
  { id: "circle", label: "Circle" },
  { id: "pebble", label: "Pebble" },
  { id: "squircle", label: "Squircle" },
  { id: "capsule", label: "Capsule" },
  { id: "triangle", label: "Triangle" },
  { id: "hexagon", label: "Hexagon" },
  { id: "cloud", label: "Cloud" },
  { id: "droplet", label: "Droplet" },
  { id: "bear", label: "Bear" },
  { id: "ghost", label: "Ghost" },
  { id: "bean", label: "Bean" },
  { id: "flower", label: "Flower" },
  { id: "diamond", label: "Diamond" },
  { id: "leaf", label: "Leaf" },
  { id: "onigiri", label: "Onigiri" },
];

const SHAPE_BY_ID = new Map<string, AvatarShape>(
  SHAPES.map((shape) => [shape.id, shape]),
);

const DEFAULT_SHAPE: ShapeId = "claude";

export type ColorId =
  | "coral"
  | "strawberry"
  | "tangerine"
  | "lemon"
  | "mint"
  | "sky"
  | "grape"
  | "berry"
  | "obsidian";

export interface AvatarColor {
  id: ColorId;
  label: string;
  /** Main swatch & midtone */
  hex: `#${string}`;
}

export const COLORS: readonly AvatarColor[] = [
  { id: "coral", label: "Coral", hex: "#E67E58" },
  { id: "strawberry", label: "Strawberry", hex: "#F45D8B" },
  { id: "tangerine", label: "Tangerine", hex: "#F78E28" },
  { id: "lemon", label: "Lemon", hex: "#F6C927" },
  { id: "mint", label: "Mint", hex: "#36CC92" },
  { id: "sky", label: "Sky", hex: "#3E92F7" },
  { id: "grape", label: "Grape", hex: "#8C5CF7" },
  { id: "berry", label: "Berry", hex: "#EA4B52" },
  { id: "obsidian", label: "Obsidian", hex: "#22242C" },
];

const COLOR_BY_ID = new Map<string, AvatarColor>(
  COLORS.map((color) => [color.id, color]),
);

const DEFAULT_COLOR: ColorId = "coral";

/** The colours a random draw takes: all but obsidian, the ink tone. */
export const RANDOM_COLORS: readonly AvatarColor[] = COLORS.filter(
  (color) => color.id !== "obsidian",
);

export type FaceName =
  | "neutral"
  | "happy"
  | "surprised"
  | "sad"
  | "sleepy"
  | "squinted"
  | "calm"
  | "inspecting"
  | "confused";

/** Full 17 Lifecycle states supported by etavatar */
export type LifecycleStateId =
  | "idle"
  | "listening"
  | "thinking"
  | "streaming"
  | "searching"
  | "reading"
  | "working"
  | "coding"
  | "running"
  | "computing"
  | "controlling"
  | "waiting"
  | "blocked"
  | "finished"
  | "failed"
  | "sleeping"
  | "waking";

/** The 3D presets of the second version, and the silhouettes that take their place. */
const V2_PRESET_TO_SHAPE: Record<string, ShapeId> = {
  sunee: "claude",
  strobi: "circle",
  cloudee: "cloud",
  cubee: "squircle",
  citrus: "droplet",
  nova: "capsule",
  freddy: "bear",
  kirby: "pebble",
  onee: "onigiri",
};

/**
 * FNV-1a, finished with murmur3's `fmix32` so every character reaches the low bits a shape is
 * picked from: without it, the shape of a seed depends only on the low four bits of each character.
 */
function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export function encodeAvatarSeed(shape: ShapeId, color: ColorId): string {
  return `etavatar:v3:${shape}:${color}`;
}

/**
 * The shape and colour a seed names. `etavatar:v3` and `etavatar:v1` seeds name a shape directly,
 * `etavatar:v2` seeds a 3D preset, mapped to its silhouette; any other string is hashed into a shape
 * and a colour of a random draw.
 */
export function decodeAvatarSeed(seed?: string | null): {
  shape: ShapeId;
  color: ColorId;
} {
  if (!seed) return { shape: DEFAULT_SHAPE, color: DEFAULT_COLOR };
  const parts = seed.split(":");
  if (parts[0] === "etavatar" && parts.length >= 4) {
    const color = COLOR_BY_ID.has(parts[3]!)
      ? (parts[3] as ColorId)
      : DEFAULT_COLOR;
    if (parts[1] === "v3" || parts[1] === "v1") {
      const shape = SHAPE_BY_ID.has(parts[2]!)
        ? (parts[2] as ShapeId)
        : DEFAULT_SHAPE;
      return { shape, color };
    }
    if (parts[1] === "v2") {
      return { shape: V2_PRESET_TO_SHAPE[parts[2]!] ?? DEFAULT_SHAPE, color };
    }
  }
  const h = hashSeed(seed);
  const shape = SHAPES[h % SHAPES.length]!.id;
  const color =
    RANDOM_COLORS[Math.floor(h / SHAPES.length) % RANDOM_COLORS.length]!.id;
  return { shape, color };
}

export interface AvatarHostLookup {
  agent: (
    id: string | null | undefined,
  ) => { id: string; avatarSeed?: string | null } | undefined;
  captain: () => { id: string; avatarSeed?: string | null } | undefined;
}

/**
 * Resolves the avatar seed for an agent consistently across Colorful and Minimalist UIs.
 * Explicit `seed` overrides take precedence without re-querying `host.agent(...)` so
 * recent-avatar history pickers can still render raw agent IDs.
 */
export function resolveAgentAvatarSeed(
  host: AvatarHostLookup | undefined,
  id?: string | null,
  seed?: string,
): string {
  if (seed !== undefined && seed !== "") return seed;
  const agent = id ? host?.agent(id) : undefined;
  return agent?.avatarSeed ?? (id || "agent");
}

/** Resolves Captain's avatar seed consistently across Colorful and Minimalist UIs. */
export function resolveCaptainAvatarSeed(
  host: AvatarHostLookup | undefined,
): string {
  const captain = host?.captain();
  return captain?.avatarSeed ?? captain?.id ?? "captain";
}

function defaultRandomSeed(): string {
  return typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
}

/**
 * Draws a host-compatible (`^[\w-]{1,64}$`) random avatar seed whose decoded
 * `(shape, color)` pair differs from `avoidSeed`.
 */
export function drawDistinctAvatarSeed(
  avoidSeed?: string | null,
  generate: () => string = defaultRandomSeed,
): string {
  const current = avoidSeed ? decodeAvatarSeed(avoidSeed) : undefined;
  let candidate = generate();
  for (let attempt = 1; attempt < 16; attempt++) {
    if (candidate !== avoidSeed) {
      if (!current) return candidate;
      const next = decodeAvatarSeed(candidate);
      if (next.shape !== current.shape || next.color !== current.color) {
        return candidate;
      }
    }
    candidate = generate();
  }
  return candidate;
}
