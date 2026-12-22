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
