import { Avatars } from "etavatar";
import { localizedText } from "../i18n";

/** The states a face acts out in eta, of those etavatar has. */
export type LifecycleStateId =
  | "idle"
  | "thinking"
  | "streaming"
  | "working"
  | "waiting"
  | "queued"
  | "blocked"
  | "stopping"
  | "finished"
  | "failed";

export interface AvatarShape {
  id: string;
  label: () => string;
}

export interface AvatarColor {
  id: string;
  label: () => string;
  /** The body's colour. */
  hex: string;
}

const NAMES: Record<string, readonly [en: string, zh: string]> = {
  claude: ["Petal", "花瓣"],
  circle: ["Circle", "圆形"],
  pebble: ["Pebble", "鹅卵石"],
  squircle: ["Squircle", "方圆"],
  capsule: ["Capsule", "胶囊"],
  triangle: ["Triangle", "三角"],
  hexagon: ["Hexagon", "六边形"],
  cloud: ["Cloud", "云朵"],
  droplet: ["Droplet", "水滴"],
  bear: ["Bear", "小熊"],
  ghost: ["Ghost", "幽灵"],
  bean: ["Bean", "豆子"],
  flower: ["Flower", "花朵"],
  diamond: ["Diamond", "菱形"],
  leaf: ["Leaf", "叶子"],
  onigiri: ["Onigiri", "饭团"],
  chicken: ["Hen", "叮咚鸡"],
  dog: ["Dog", "大狗"],
  lemon: ["Lemon", "柠檬"],
  frog: ["Frog", "奶呱"],
};

const PRESET_NAMES: Record<string, readonly [en: string, zh: string]> = {
  sunee: ["Sunflower", "太阳花"],
  strobi: ["Ball", "圆球"],
  cloudee: ["Cloud", "云朵"],
  cubee: ["Sugar cube", "方糖"],
  citrus: ["Droplet", "水滴"],
  nova: ["Capsule", "胶囊"],
  freddy: ["Bear", "小熊"],
  kirby: ["Dumpling", "团子"],
  onee: ["Onigiri", "饭团"],
  triangle: ["Cone", "三角"],
  hexagon: ["Hexagon", "六边形"],
  ghost: ["Ghost", "幽灵"],
  bean: ["Bean", "豆子"],
  flower: ["Flower", "花朵"],
  diamond: ["Diamond", "菱形"],
  leaf: ["Leaf", "叶子"],
  chicken: ["Hen", "叮咚鸡"],
  dog: ["Dog", "大狗"],
  lemon: ["Lemon", "柠檬"],
  frog: ["Frog", "奶呱"],
};

const COLOR_NAMES: Record<string, readonly [en: string, zh: string]> = {
  coral: ["Coral", "珊瑚橘"],
  strawberry: ["Strawberry", "草莓粉"],
  tangerine: ["Tangerine", "活力橙"],
  lemon: ["Lemon", "柠檬黄"],
  mint: ["Mint", "薄荷绿"],
  sky: ["Sky", "晴空蓝"],
  grape: ["Grape", "葡萄紫"],
  berry: ["Berry", "莓果红"],
  obsidian: ["Obsidian", "曜石黑"],
};

/** The name of a shape or colour; one etavatar has and this table does not goes by its id. */
const named =
  (names: Record<string, readonly [string, string]>, id: string) => () => {
    const name = names[id];
    return name ? localizedText(...name) : id;
  };

/** What a seed's character is called. */
export function avatarName(seed: string): string {
  const { mode, preset } = decodeAvatarSeed(seed);
  return named(mode === "3d" ? PRESET_NAMES : NAMES, preset)();
}

/** Every silhouette etavatar draws. */
export const SHAPES: readonly AvatarShape[] = Avatars.shapes().map((id) => ({
  id,
  label: named(NAMES, id),
}));

/** Every solid character etavatar draws. */
export const PRESETS: readonly AvatarShape[] = Avatars.presets().map((id) => ({
  id,
  label: named(PRESET_NAMES, id),
}));

/** Every colour etavatar has. */
export const COLORS: readonly AvatarColor[] = Avatars.colors().map(
  ({ id, hex }) => ({ id, hex, label: named(COLOR_NAMES, id) }),
);

/** The colours a random draw takes: all but obsidian, the ink tone. */
export const RANDOM_COLORS: readonly AvatarColor[] = COLORS.filter(
  (color) => color.id !== "obsidian",
);

/** Whether a face is drawn flat or solid. */
export type AvatarMode = "2d" | "3d";

/** What a face is made of: `preset` is a silhouette in 2D and a solid character in 3D. */
export interface AvatarParts {
  mode: AvatarMode;
  preset: string;
  color: string;
}

/** The seed of a silhouette in a colour, or of a solid character with `mode` `3d`. */
export function encodeAvatarSeed(
  preset: string,
  color: string,
  mode: AvatarMode = "2d",
): string {
  return Avatars.encode(mode, preset, color);
}

/**
 * The face a seed names, or the flat one any other text always draws; `shape` is the silhouette
 * itself, or the one closest to a solid character.
 */
export function decodeAvatarSeed(
  seed?: string | null,
): AvatarParts & { shape: string } {
  if (!seed) {
    const shape = SHAPES[0]!.id;
    return { mode: "2d", preset: shape, shape, color: COLORS[0]!.id };
  }
  const { mode, preset, shape, color } = Avatars.decode(seed);
  return { mode: mode === "3d" ? "3d" : "2d", preset, shape, color };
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
 * look differs from `avoidSeed`.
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
      if (next.preset !== current.preset || next.color !== current.color) {
        return candidate;
      }
    }
    candidate = generate();
  }
  return candidate;
}
