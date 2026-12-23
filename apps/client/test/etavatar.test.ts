import type { AvatarHostLookup } from "../src/shared/etavatar";
import { expect, test } from "nsh/test";
import {
  COLORS,
  decodeAvatarSeed,
  drawDistinctAvatarSeed,
  encodeAvatarSeed,
  PRESETS,
  RANDOM_COLORS,
  resolveAgentAvatarSeed,
  resolveCaptainAvatarSeed,
  SHAPES,
} from "../src/shared/etavatar";

test("offers what etavatar has, each under a name of its own, with obsidian out of random draws", () => {
  for (const list of [SHAPES, PRESETS, COLORS]) {
    const names = list.map((item) => item.label());
    expect(new Set(names).size).toBe(names.length);
    // A shape or colour with no name here goes by its id.
    expect(list.filter((item) => item.label() === item.id)).toEqual([]);
  }
  expect(RANDOM_COLORS.some((color) => color.id === "obsidian")).toBe(false);
});

test("a seed names a flat or a solid face, and survives the round trip", () => {
  expect(decodeAvatarSeed(encodeAvatarSeed("dog", "sky"))).toEqual({
    mode: "2d",
    preset: "dog",
    shape: "dog",
    color: "sky",
  });
  expect(decodeAvatarSeed(encodeAvatarSeed("freddy", "sky", "3d"))).toEqual({
    mode: "3d",
    preset: "freddy",
    shape: "bear",
    color: "sky",
  });
});

test("faces drawn before stay the same", () => {
  expect(
    ["agent", "captain", "a1b2c3d4", "小助手", "7f3e9c21", "writer-2"].map(
      (seed) => {
        const { mode, shape, color } = decodeAvatarSeed(seed);
        return `${mode} ${shape} ${color}`;
      },
    ),
  ).toEqual([
    "2d ghost tangerine",
    "2d squircle mint",
    "2d circle tangerine",
    "2d pebble tangerine",
    "2d squircle mint",
    "2d flower lemon",
  ]);
});

test("decodeAvatarSeed handles empty, v3, v1, v2, and invalid seeds", () => {
  expect(decodeAvatarSeed()).toMatchObject({ shape: "claude", color: "coral" });
  expect(decodeAvatarSeed(null)).toMatchObject({
    shape: "claude",
    color: "coral",
  });
  expect(decodeAvatarSeed("")).toMatchObject({
    shape: "claude",
    color: "coral",
  });

  expect(
    decodeAvatarSeed(encodeAvatarSeed("onigiri", "obsidian")),
  ).toMatchObject({
    shape: "onigiri",
    color: "obsidian",
  });
  expect(decodeAvatarSeed("etavatar:v1:bear:mint")).toMatchObject({
    shape: "bear",
    color: "mint",
  });
  expect(decodeAvatarSeed("etavatar:v3:unknown:nope")).toMatchObject({
    shape: "claude",
    color: "coral",
  });

  const v2Expected = [
    ["sunee", "claude"],
    ["strobi", "circle"],
    ["cloudee", "cloud"],
    ["cubee", "squircle"],
    ["citrus", "droplet"],
    ["nova", "capsule"],
    ["freddy", "bear"],
    ["kirby", "pebble"],
    ["onee", "onigiri"],
    ["dog", "dog"],
  ] as const;
  for (const [preset, shape] of v2Expected) {
    expect(decodeAvatarSeed(`etavatar:v2:${preset}:sky`)).toMatchObject({
      shape,
      color: "sky",
    });
  }
});

test("decodeAvatarSeed hashes arbitrary strings deterministically and excludes obsidian", () => {
  for (let i = 0; i < 240; i++) {
    const seed = `agent-${i}-${i.toString(36)}`;
    const first = decodeAvatarSeed(seed);
    const second = decodeAvatarSeed(seed);
    expect(first).toEqual(second);
    expect(SHAPES.some((s) => s.id === first.shape)).toBe(true);
    expect(RANDOM_COLORS.some((c) => c.id === first.color)).toBe(true);
    expect(first.color).not.toBe("obsidian");
  }
});

test("decodeAvatarSeed gives seeds that differ in one character different shapes", () => {
  // '1', 'a', 'q', 'A' and 'Q' share their low four bits.
  const shapes = ["agent-1", "agent-a", "agent-q", "agent-A", "agent-Q"].map(
    (seed) => decodeAvatarSeed(seed).shape,
  );
  expect(new Set(shapes).size).toBeGreaterThan(1);
});

test("resolveAgentAvatarSeed and resolveCaptainAvatarSeed unify both UIs and ignore renames", () => {
  let agentName = "Neon";
  let agentSeed: string | null = "custom_seed-1";
  let captainSeed: string | null = null;
  let captainObj: { id: string; avatarSeed?: string | null } | undefined = {
    id: "cap-01",
    get avatarSeed() {
      return captainSeed;
    },
  };

  const host: AvatarHostLookup = {
    agent: (id) =>
      id === "agent-1"
        ? {
            id: "agent-1",
            get name() {
              return agentName;
            },
            get avatarSeed() {
              return agentSeed;
            },
          }
        : undefined,
    captain: () => captainObj,
  };

  // Uses avatarSeed when set, unaffected by renaming the agent.
  const initial = resolveAgentAvatarSeed(host, "agent-1");
  expect(initial).toBe("custom_seed-1");
  agentName = "Gold";
  expect(resolveAgentAvatarSeed(host, "agent-1")).toBe("custom_seed-1");

  // Explicit seed override bypasses host lookup (preserves history chips matching agent id).
  expect(resolveAgentAvatarSeed(host, "agent-1", "agent-1")).toBe("agent-1");

  // Falls back to id when avatarSeed is null, then to "agent".
  agentSeed = null;
  expect(resolveAgentAvatarSeed(host, "agent-1")).toBe("agent-1");
  expect(resolveAgentAvatarSeed(host, "missing-id")).toBe("missing-id");
  expect(resolveAgentAvatarSeed(host, null)).toBe("agent");
  expect(resolveAgentAvatarSeed(undefined, "agent-2")).toBe("agent-2");

  // Captain resolution across Minimalist and Colorful UIs.
  expect(resolveCaptainAvatarSeed(host)).toBe("cap-01");
  captainSeed = "captain-draw-9";
  expect(resolveCaptainAvatarSeed(host)).toBe("captain-draw-9");
  captainObj = undefined;
  expect(resolveCaptainAvatarSeed(host)).toBe("captain");
});

test("drawDistinctAvatarSeed avoids visual (shape, color) collisions and keeps host-valid format", () => {
  // The first candidate is another string for the face worn, so the draw skips to the next.
  const seq = ["etavatar:v1:bear:sky", "etavatar:v3:bean:sky"];
  let idx = 0;
  expect(
    drawDistinctAvatarSeed("etavatar:v3:bear:sky", () => seq[idx++]!),
  ).toBe("etavatar:v3:bean:sky");

  const generated = drawDistinctAvatarSeed("a1");
  expect(generated).toMatch(/^[\w-]{1,64}$/);
  expect(generated).not.toBe("a1");
  expect(decodeAvatarSeed(generated)).not.toEqual(decodeAvatarSeed("a1"));
});
