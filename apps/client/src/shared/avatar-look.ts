import type { AvatarMode, AvatarParts } from "./etavatar";
import { computed, signal } from "nsh";
import { decodeAvatarSeed, encodeAvatarSeed, PRESETS } from "./etavatar";

/** The solid characters nearest the silhouettes that have none of their own. */
const NEAREST_SOLID: Record<string, string> = {
  chicken: "kirby",
  dog: "freddy",
  lemon: "citrus",
  frog: "freddy",
};

/** The solid character of a silhouette, or the one nearest to it. */
function solidOf(shape: string): string {
  const own = PRESETS.find(
    ({ id }) =>
      decodeAvatarSeed(encodeAvatarSeed(id, "coral", "3d")).shape === shape,
  );
  return own?.id ?? NEAREST_SOLID[shape] ?? PRESETS[0]!.id;
}

/**
 * The look being put together: flat or solid, a character and a colour. It starts from the face
 * worn and stays a draft until `use` wears it, so trying a few leaves one face in the recent ones.
 */
export function createAvatarLook(
  worn: () => string,
  wear: (seed: string) => void,
) {
  const draft = signal<{
    mode?: AvatarMode;
    color?: string;
    /** What was picked in each mode, to come back to. */
    flat?: string;
    solid?: string;
  }>({});
  const base = computed(() => decodeAvatarSeed(worn()));
  const mode = () => draft().mode ?? base().mode;
  const color = () => draft().color ?? base().color;
  const flat = () => draft().flat ?? base().shape;
  const preset = () => {
    if (mode() === "2d") return flat();
    const { solid } = draft();
    if (solid) return solid;
    return base().mode === "3d" ? base().preset : solidOf(flat());
  };
  const seed = () => encodeAvatarSeed(preset(), color(), mode());
  return {
    mode,
    preset,
    color,
    /** The seed of the look being put together. */
    seed,
    /** Whether the draft differs from the face worn. */
    changed: () =>
      mode() !== base().mode ||
      preset() !== base().preset ||
      color() !== base().color,
    pick: (part: Partial<AvatarParts>) =>
      draft.update((now) => ({
        ...now,
        ...(part.mode ? { mode: part.mode } : {}),
        ...(part.color ? { color: part.color } : {}),
        ...(part.preset
          ? { [mode() === "3d" ? "solid" : "flat"]: part.preset }
          : {}),
      })),
    use: () => {
      const next = seed();
      draft.set({});
      wear(next);
    },
    reset: () => draft.set({}),
  };
}

export type AvatarLook = ReturnType<typeof createAvatarLook>;
