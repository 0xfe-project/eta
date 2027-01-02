import { expect, open, test } from "nsh/test";
import { computeCollageSlots } from "../src/app/group-avatar-collage";

const fixture = "./fixtures/group-avatar-collage.tsx";
const groupIds = ["g0", "g1", "g2", "g3", "g4", "g5"] as const;

test("computeCollageSlots keeps every sub-avatar inside its fixed square bounds", () => {
  for (const size of [24, 28, 32, 40]) {
    expect(computeCollageSlots(size, 0)).toEqual([]);

    const one = computeCollageSlots(size, 1);
    expect(one).toEqual([{ left: 0, top: 0, size }]);

    for (const count of [2, 3, 4, 6]) {
      const slots = computeCollageSlots(size, count);
      expect(slots.length).toBe(Math.min(4, count));
      for (const slot of slots) {
        expect(slot.left).toBeGreaterThanOrEqual(0);
        expect(slot.top).toBeGreaterThanOrEqual(0);
        expect(slot.left + slot.size).toBeLessThanOrEqual(size);
        expect(slot.top + slot.size).toBeLessThanOrEqual(size);
      }
    }

    // 3-member triangle: top face centered horizontally above bottom pair
    const tri = computeCollageSlots(size, 3);
    expect(tri[0]!.top).toBeLessThan(tri[1]!.top);
    expect(tri[1]!.top).toBe(tri[2]!.top);
    expect(tri[1]!.left).toBeLessThan(tri[0]!.left);
    expect(tri[0]!.left).toBeLessThan(tri[2]!.left);

    // 4-member 2x2 grid: symmetric rows & columns
    const grid = computeCollageSlots(size, 4);
    expect(grid[0]!.top).toBe(grid[1]!.top);
    expect(grid[2]!.top).toBe(grid[3]!.top);
    expect(grid[0]!.left).toBe(grid[2]!.left);
    expect(grid[1]!.left).toBe(grid[3]!.left);
  }
});

for (const theme of ["light", "dark"] as const) {
  test(`Colorful phone chat list aligns Captain and 0/1/2/3/4+-member group titles and previews (${theme})`, async () => {
    const app = await open(fixture, {
      platform: "web",
      width: 390,
      height: 844,
      locale: "en-US",
      storage: { surface: "next-phone", theme },
    });

    await app.waitFor("id:next-phone-captain-title");
    const captainAvatar = app.layout("id:next-phone-captain-avatar")!;
    const captainTitle = app.layout("id:next-phone-captain-title")!;
    expect(captainAvatar.width).toBe(40);
    expect(captainAvatar.height).toBe(40);

    for (const id of groupIds) {
      const slot = app.layout(`id:next-phone-conv-avatars-${id}`)!;
      const title = app.layout(`id:next-phone-conv-title-${id}`)!;
      const preview = app.layout(`id:next-phone-conv-preview-${id}`)!;
      expect(slot.width).toBe(40);
      expect(slot.height).toBe(40);
      expect(slot.x).toBe(captainAvatar.x);
      expect(title.x).toBe(captainTitle.x);
      expect(preview.x).toBe(captainTitle.x);
    }

    // 5-member group renders at most 4 sub-avatars (2x2 grid)
    expect(app.layout("id:next-phone-conv-avatar-g5-3")).toBeTruthy();
    expect(app.layout("id:next-phone-conv-avatar-g5-4")).toBeNull();
    app.dispose();
  });

  test(`Colorful desktop sidebar aligns Captain and 0/1/2/3/4+-member group titles and previews (${theme})`, async () => {
    const app = await open(fixture, {
      platform: "web",
      width: 1280,
      height: 800,
      locale: "en-US",
      storage: { surface: "next-desktop", theme },
    });

    await app.waitFor("id:next-captain-title");
    const captainAvatar = app.layout("id:next-captain-avatar")!;
    const captainTitle = app.layout("id:next-captain-title")!;
    expect(captainAvatar.width).toBe(28);
    expect(captainAvatar.height).toBe(28);

    for (const id of groupIds) {
      const slot = app.layout(`id:next-conv-avatars-${id}`)!;
      const title = app.layout(`id:next-conv-title-${id}`)!;
      const preview = app.layout(`id:next-conv-preview-${id}`)!;
      expect(slot.width).toBe(28);
      expect(slot.height).toBe(28);
      expect(slot.x).toBe(captainAvatar.x);
      expect(title.x).toBe(captainTitle.x);
      expect(preview.x).toBe(captainTitle.x);
    }

    expect(app.layout("id:next-conv-avatar-g5-3")).toBeTruthy();
    expect(app.layout("id:next-conv-avatar-g5-4")).toBeNull();
    app.dispose();
  });
}

test("Minimalist desktop sidebar aligns Captain and 0/1/2/3/4+-member group titles and previews", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 1280,
    height: 800,
    locale: "en-US",
    storage: { surface: "legacy-desktop", theme: "light" },
  });

  await app.waitFor("id:legacy-captain-title");
  const captainTitle = app.layout("id:legacy-captain-title")!;

  for (const id of groupIds) {
    const slot = app.layout(`id:legacy-conv-avatars-${id}`)!;
    const title = app.layout(`id:legacy-conv-title-${id}`)!;
    const preview = app.layout(`id:legacy-conv-preview-${id}`)!;
    expect(slot.width).toBe(28);
    expect(slot.height).toBe(28);
    expect(title.x).toBe(captainTitle.x);
    expect(preview.x).toBe(captainTitle.x);
  }
  app.dispose();
});

test("Minimalist phone chat list uses identical 40x40 avatar slots and text left edge", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 390,
    height: 844,
    locale: "en-US",
    storage: { surface: "legacy-phone", theme: "light" },
  });

  await app.waitFor("id:legacy-phone-conv-title-g0");
  const baselineTitleX = app.layout("id:legacy-phone-conv-title-g0")!.x;

  for (const id of groupIds) {
    const slot = app.layout(`id:legacy-phone-conv-avatars-${id}`)!;
    const title = app.layout(`id:legacy-phone-conv-title-${id}`)!;
    const preview = app.layout(`id:legacy-phone-conv-preview-${id}`)!;
    expect(slot.width).toBe(40);
    expect(slot.height).toBe(40);
    expect(title.x).toBe(baselineTitleX);
    expect(preview.x).toBe(baselineTitleX);
  }
  app.dispose();
});
