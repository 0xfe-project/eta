import { Image, View } from "nsh";
import { Host } from "../../services/host";
import { colors, nextElevation, row } from "../../shared/theme";
import { avatar, radius } from "../../shared/tokens";

type BloomVariant = "smirk" | "wink" | "chuckle" | "giddy";

interface BloomPalette {
  base: string;
  washes: readonly [string, string, string, string];
}

// Authentic Winkfold Bloom watercolor palettes from concept v73
const BLOOM_PALETTES: readonly BloomPalette[] = [
  // Smirk (Captain) — mint / teal / periwinkle
  { base: "#D5EEE5", washes: ["#C1E9BB", "#43C9BD", "#879FEA", "#9DDCDD"] },
  // Wink (Neon) — aqua / cerulean / sky / lime
  { base: "#D3ECF3", washes: ["#AAE6E8", "#598DEA", "#7BCBF1", "#E2F2D2"] },
  // Chuckle (Gold) — peach / lavender / rose / coral
  { base: "#FADBD6", washes: ["#FFB77C", "#8D90E8", "#F35579", "#F67768"] },
  // Giddy (Hydrogen) — blush / lilac / magenta / apricot
  { base: "#F5DBD7", washes: ["#E5B7EC", "#F16A9C", "#FC9A67", "#F9C896"] },
];

const BLOOM_WASH_COORDS: Record<
  BloomVariant,
  readonly [number, number, number][]
> = {
  smirk: [
    [36, 39, 58],
    [62, 81, 64],
    [91, 56, 47],
    [23, 92, 49],
  ],
  wink: [
    [42, 31, 59],
    [90, 89, 65],
    [92, 38, 58],
    [26, 70, 41],
  ],
  chuckle: [
    [80, 31, 63],
    [33, 90, 62],
    [78, 80, 53],
    [86, 62, 39],
  ],
  giddy: [
    [29, 35, 62],
    [71, 55, 66],
    [92, 92, 60],
    [57, 112, 60],
  ],
};

const BLOOM_CLIP: Record<BloomVariant, string> = {
  smirk: '<circle cx="64" cy="64" r="54"/>',
  wink: '<circle cx="64" cy="64" r="54"/>',
  chuckle: '<circle cx="64" cy="64" r="54"/>',
  giddy:
    '<path d="M39 23h51c21 0 31 16 31 41s-12 42-33 42H41c-22 0-34-16-34-41s11-42 32-42Z"/>',
};

const BLOOM_FACE: Record<BloomVariant, string> = {
  smirk:
    '<g data-part="hair"><path d="M63 4c-.5 8.7-6.5 14.6-17.9 18.9-2.4.9-3.1 2.8-1.8 3.7 1.2.9 3.2.6 5.8.1C65 24 72 14.3 72.4 5.9Z"/></g><g data-part="expression"><ellipse cx="57" cy="58" rx="3.05" ry="3.05" transform="rotate(-9 57 58)"/><ellipse cx="73" cy="57" rx="3.15" ry="3.4" transform="rotate(13 73 57)"/><path d="M54 71.8c5.9 5 13 4.6 17.8-.9l-1.6-2.4" fill="none" stroke="currentColor" stroke-width="5.35"/></g>',
  wink: '<g data-part="hair"><path d="M31 10c4 6 8.4 8.3 13.3 7.4 4.3-.8 7.8-4.8 8.5-12.7l5.6-1.2c0 7.4 2.8 12.2 7.8 11.5 4.7-.7 5.8-4.4 6.7-8.9l5.2 1.5c-1.5 8.3-5.5 13.2-11.8 13.9-5.1.6-8.8-1.6-11.9-5-2.4 3.2-5.6 4.9-9.4 5.3C38 23 31 19 27.5 12.5Z"/></g><g data-part="expression"><ellipse cx="54" cy="56" rx="3.25" ry="3.85" transform="rotate(-7 54 56)"/><path d="M66.5 56.8q4.8-4.5 9.6-.3" fill="none" stroke="currentColor" stroke-width="5.45"/><path d="M57 71.5c5.8 3 12.9 1.6 15.3-3.5" fill="none" stroke="currentColor" stroke-width="5.45"/></g>',
  chuckle:
    '<g data-part="hair"><path d="M27 15c7 5 16 7 25 7 8 0 14-3 19-8 2.6-2.7 5.3-2 4.7 1.4-1.6 9.3-11 15.7-22 16.5-13 1-27-4.7-34-11.6Z"/></g><g data-part="expression"><ellipse cx="52" cy="56" rx="3" ry="3.45" transform="rotate(-13 52 56)"/><ellipse cx="70" cy="55" rx="3.1" ry="3.55" transform="rotate(7 70 55)"/><path d="M55 69c4 1 11 0 18-4 1.6-.9 3.2.1 3 2.2-.6 7.1-5.3 12.6-11.1 12.9-5.7.3-10.9-4.2-12-8.6-.6-2 .7-3.2 2.1-2.5Z"/></g>',
  giddy:
    '<g data-part="hair"><path d="M34 17.5c7.5 3.9 13.7 9 21.2 12.1 7.4 3 12.5 1.1 17-2.3 4.8-3.7 10.9-3.7 16.2-.7 2.7 1.5 1.8 3.4-.7 3.2-5.7-.6-9.7.7-13.4 4.2-5.6 5.2-13.4 6.5-22.9 2.9-8.4-3.2-16.1-10.5-21-15.4Z"/></g><g data-part="expression"><path d="M49 58q3.5-5.8 8.4-.7m12.7.3q4.2-4.7 8.7.2" fill="none" stroke="currentColor" stroke-width="5.2"/><path d="M55 69c4.2 1.7 9.4 1.8 15-.2 2-.7 3.4.6 2.9 2.8-1.3 6.2-5.8 10-10.3 9.6-4.8-.4-8.7-4.1-9.9-9.6-.5-2 1.1-3.1 2.3-2.6Z"/><path d="M60 78c2.3-2.8 5.4-3 7.6-1.8-1.4 2-4.1 3.7-7.6 1.8Z" fill="#EE8AAB"/></g>',
};

const VARIANTS: readonly BloomVariant[] = ["smirk", "wink", "chuckle", "giddy"];

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function resolveBloom(seed: string): {
  variant: BloomVariant;
  palette: BloomPalette;
} {
  const lower = seed.trim().toLowerCase();
  if (lower.includes("captain"))
    return { variant: "smirk", palette: BLOOM_PALETTES[0]! };
  if (lower.includes("neon"))
    return { variant: "wink", palette: BLOOM_PALETTES[1]! };
  if (lower.includes("gold"))
    return { variant: "chuckle", palette: BLOOM_PALETTES[2]! };
  if (lower.includes("hydrogen"))
    return { variant: "giddy", palette: BLOOM_PALETTES[3]! };
  const h = hashSeed(seed || "eta");
  return {
    variant: VARIANTS[h % VARIANTS.length]!,
    palette: BLOOM_PALETTES[(h >>> 2) % BLOOM_PALETTES.length]!,
  };
}

const svgCache = new Map<string, string>();

function bloomSvgUri(seed: string): string {
  const cached = svgCache.get(seed);
  if (cached) return cached;
  const { variant, palette } = resolveBloom(seed);
  const coords = BLOOM_WASH_COORDS[variant];
  const uid = `wf-${hashSeed(seed).toString(36)}`;
  const grads = palette.washes
    .map((color, idx) => {
      const [cx, cy, r] = coords[idx]!;
      return `<radialGradient id="${uid}-w${idx}" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${r}" color-interpolation="sRGB"><stop offset="0" stop-color="${color}"/><stop offset=".3" stop-color="${color}" stop-opacity=".94"/><stop offset=".58" stop-color="${color}" stop-opacity=".62"/><stop offset=".82" stop-color="${color}" stop-opacity=".23"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>`;
    })
    .join("");
  const rects = palette.washes
    .map(
      (_, idx) =>
        `<rect width="128" height="128" fill="url(#${uid}-w${idx})"/>`,
    )
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="10 10 108 108"><defs><clipPath id="${uid}-c">${BLOOM_CLIP[variant]}</clipPath>${grads}</defs><g clip-path="url(#${uid}-c)"><rect width="128" height="128" fill="${palette.base}"/>${rects}<g fill="#211823" color="#211823" stroke-linecap="round" stroke-linejoin="round">${BLOOM_FACE[variant]}</g></g></svg>`;
  const uri = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  svgCache.set(seed, uri);
  return uri;
}

// design-value: concept v73 .wf-av-lg is 26px, .av-stack img is 18px with -6px/-3px overlap
const avatarLargeSize = 26;
const stackAvatarSize = 18;
// design-value: 18px avatar + 2 * 1.5px ring = 21px outer diameter
const stackItemOuter = 21;
const stackOverlapRest = -6;
const stackOverlapHover = -3;

export function WinkfoldAvatar(props: {
  id?: string | null;
  seed?: string;
  size?: number;
  shape?: "rounded" | "circle";
  testID?: string;
}) {
  const host = Host();
  const size = () => props.size ?? avatar.md;
  const seed = () =>
    props.seed ??
    host?.agent(props.id)?.name ??
    host?.agent(props.id)?.avatarSeed ??
    props.id ??
    "agent";
  const borderRadius = () =>
    props.shape === "circle"
      ? radius.pill
      : size() <= 20
        ? radius.sm
        : radius.md;

  return (
    <View
      testID={props.testID}
      style={{
        width: size(),
        height: size(),
        borderRadius: borderRadius(),
        overflow: "hidden",
        flexShrink: 0,
      }}
    >
      <Image
        src={bloomSvgUri(seed())}
        fadeDuration={0}
        accessibilityElementsHidden
        style={{
          width: size(),
          height: size(),
          flexShrink: 0,
        }}
      />
    </View>
  );
}

/** Captain's 26px Winkfold Bloom avatar (.wf-av-lg). */
export function CaptainBloomAvatar(props: { size?: number }) {
  return (
    <WinkfoldAvatar
      seed="captain"
      size={props.size ?? avatarLargeSize}
      shape="rounded"
    />
  );
}

/**
 * Overlapping 18px circular Winkfold Bloom avatar stack matching concept v73 `.av-stack`:
 * - Ring color matches row ground (`canvas` when active, `surface` at rest).
 * - Spreads slightly from `-6px` to `-3px` when the parent row is hovered.
 */
export function WinkfoldAvatarStack(props: {
  seeds: readonly string[];
  active?: boolean;
  hovered?: boolean;
  max?: number;
}) {
  const c = colors();
  const items = () => props.seeds.slice(0, props.max ?? 3);
  const stackReservedWidth = () => {
    const count = items().length;
    return count > 0
      ? count * stackItemOuter + (count - 1) * stackOverlapHover
      : 0;
  };

  return (
    <View
      style={{
        ...row,
        width: stackReservedWidth(),
        justifyContent: "flex-end",
        flexShrink: 0,
      }}
    >
      <Each of={items()}>
        {(seed, index) => (
          <View
            style={{
              marginLeft:
                index() === 0
                  ? 0
                  : props.hovered
                    ? stackOverlapHover
                    : stackOverlapRest,
              borderRadius: radius.pill,
              // design-value: 1.5px ring around overlapping avatars in concept v73 .av-stack
              borderWidth: 1.5,
              borderColor: props.active
                ? nextElevation(c()).card
                : nextElevation(c()).recessed,
              backgroundColor: nextElevation(c()).card,
              overflow: "hidden",
            }}
          >
            <WinkfoldAvatar
              seed={seed()}
              size={stackAvatarSize}
              shape="circle"
            />
          </View>
        )}
      </Each>
    </View>
  );
}
