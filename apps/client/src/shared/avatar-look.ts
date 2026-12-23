import type { AvatarMode, AvatarParts } from "./etavatar";
import { computed, signal, untracked } from "nsh";
import { useHost } from "../services/host";
import { problemText } from "../services/problem-text";
import {
  decodeAvatarSeed,
  drawDistinctAvatarSeed,
  encodeAvatarSeed,
  PRESETS,
  resolveCaptainAvatarSeed,
} from "./etavatar";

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

/** The Captain's face as its own panel changes it: drawn at random or put together by hand. */
export function useCaptainAvatar() {
  const host = useHost();
  /** The face being saved; null once the host has it, or could not take it. */
  const pending = signal<string | null>(null);
  const failure = signal("");
  const worn = () => pending() ?? resolveCaptainAvatarSeed(host);

  function wear(seed: string) {
    if (seed === worn()) return;
    failure.set("");
    pending.set(seed);
    host
      .call("captain", "setAvatar", { avatarSeed: seed })
      .catch((problem: unknown) => {
        if (untracked(pending) === seed) failure.set(problemText(problem));
      })
      .finally(() => {
        // A later face has taken its place: that one's answer settles it.
        if (untracked(pending) === seed) pending.set(null);
      });
  }

  const look = createAvatarLook(worn, wear);
  return {
    /** Whether the host takes a face for the Captain; one from before that does not. */
    available: () => host.can("captain.setAvatar"),
    /** The face to show: the draft while one is being put together, else the one worn. */
    shown: () => (look.changed() ? look.seed() : worn()),
    look,
    failure,
    draw: () => {
      look.reset();
      wear(drawDistinctAvatarSeed(worn()));
    },
  };
}
