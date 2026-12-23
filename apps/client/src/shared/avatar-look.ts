import type { AvatarMode, AvatarParts } from "./etavatar";
import { computed, signal } from "nsh";
import { decodeAvatarSeed, encodeAvatarSeed, PRESETS } from "./etavatar";

/** The silhouette of a solid character. */
const shapeOf = (preset: string) =>
  decodeAvatarSeed(encodeAvatarSeed(preset, "coral", "3d")).shape;

/** The solid character of a silhouette. */
const solidOf = (shape: string) =>
  PRESETS.find(({ id }) => shapeOf(id) === shape)?.id ?? PRESETS[0]!.id;

/**
 * The look being put together: a character, flat or solid, and a colour. It starts from the face
 * worn and stays a draft until `use` wears it, so trying a few leaves one face in the recent ones.
 */
export function createAvatarLook(
  worn: () => string,
  wear: (seed: string) => void,
) {
  const draft = signal<{ mode?: AvatarMode; shape?: string; color?: string }>(
    {},
  );
  const look = computed(() => ({ ...decodeAvatarSeed(worn()), ...draft() }));
  const mode = () => look().mode;
  const color = () => look().color;
  const preset = () => (mode() === "3d" ? solidOf(look().shape) : look().shape);
  const seed = () => encodeAvatarSeed(preset(), color(), mode());
  return {
    mode,
    preset,
    color,
    /** The seed of the look being put together. */
    seed,
    /** Whether the draft differs from the face worn. */
    changed: () => {
      const { mode, preset, color } = decodeAvatarSeed(worn());
      return seed() !== encodeAvatarSeed(preset, color, mode);
    },
    pick: ({ mode: to, preset: character, color }: Partial<AvatarParts>) =>
      draft.update((now) => ({
        ...now,
        ...(to && { mode: to }),
        ...(color && { color }),
        ...(character && {
          shape: mode() === "3d" ? shapeOf(character) : character,
        }),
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
