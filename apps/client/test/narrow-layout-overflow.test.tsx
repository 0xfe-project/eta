import { expect, open, test } from "nsh/test";
import { dialogWidth } from "../src/components";
import { space } from "../src/components/tokens";

const fixture = "./fixtures/narrow-layout-overflow.tsx";

const taskWidths = [212, 140, 176, 244, 104] as const;
const listWidths = [208, 140, 176, 244, 104] as const;

async function openSkeletons(paneWidth: number, viewportWidth = 800) {
  const app = await open(fixture, {
    width: viewportWidth,
    height: 700,
    locale: "en-US",
    reducedMotion: true,
    clock: {},
    storage: { scene: "skeletons", paneWidth: String(paneWidth) },
  });
  await app.waitFor("id:task-skeleton-pane");
  await app.clock!.runFor(350);
  await app.waitFor("id:task-list-skeleton-trailing-0");
  await app.waitFor("id:list-skeleton-trailing-0");
  return app;
}

test("TaskListSkeleton constrains middle bars and keeps trailing bars inside a 300px pane", async () => {
  const app = await openSkeletons(300);
  const pane = app.layout("id:task-skeleton-pane")!;
  expect(pane.width).toBe(300);

  for (let i = 0; i < taskWidths.length; i++) {
    const middle = app.layout(`id:task-list-skeleton-middle-${i}`)!;
    const bar = app.layout(`id:task-list-skeleton-middle-bar-${i}`)!;
    const trailing = app.layout(`id:task-list-skeleton-trailing-${i}`)!;

    expect(bar.x + bar.width).toBeLessThanOrEqual(
      middle.x + middle.width + 0.5,
    );
    expect(trailing.x).toBeGreaterThanOrEqual(middle.x + middle.width);
    expect(trailing.width).toBe(40);
    expect(trailing.x + trailing.width).toBeLessThanOrEqual(
      pane.x + pane.width - space[8] + 0.5,
    );
  }
});

test("TaskListSkeleton preserves full staggered bar widths in a wide pane", async () => {
  const app = await openSkeletons(600);
  for (let i = 0; i < taskWidths.length; i++) {
    const bar = app.layout(`id:task-list-skeleton-middle-bar-${i}`)!;
    expect(bar.width).toBe(taskWidths[i]);
  }
});

test("ListSkeleton constrains middle bars and keeps trailing bars inside 300px panes and 360px phones", async () => {
  for (const width of [300, 360]) {
    const app = await openSkeletons(width, Math.max(width, 400));
    const pane = app.layout("id:list-skeleton-pane")!;
    expect(pane.width).toBe(width);

    for (let i = 0; i < listWidths.length; i++) {
      const middle = app.layout(`id:list-skeleton-middle-${i}`)!;
      const bar = app.layout(`id:list-skeleton-middle-bar-${i}`)!;
      const trailing = app.layout(`id:list-skeleton-trailing-${i}`)!;

      expect(bar.x + bar.width).toBeLessThanOrEqual(
        middle.x + middle.width + 0.5,
      );
      expect(trailing.x).toBeGreaterThanOrEqual(middle.x + middle.width);
      expect(trailing.width).toBe(40);
      expect(trailing.x + trailing.width).toBeLessThanOrEqual(
        pane.x + pane.width - space[8] + 0.5,
      );
    }
  }
});

test("ListSkeleton preserves full staggered bar widths in a wide pane", async () => {
  const app = await openSkeletons(600);
  for (let i = 0; i < listWidths.length; i++) {
    const bar = app.layout(`id:list-skeleton-middle-bar-${i}`)!;
    expect(bar.width).toBe(listWidths[i]);
  }
});

for (const viewportWidth of [300, 400, 768, 1024]) {
  test(`InviteAgents tablet popover stays within ${viewportWidth}px viewport with 16px margin`, async () => {
    const app = await open(fixture, {
      width: viewportWidth,
      height: 800,
      locale: "en-US",
      reducedMotion: true,
      storage: { scene: "invite-tablet" },
    });
    await app.waitFor("role:dialog >> nth=1");
    const dialog = app.layout("role:dialog >> nth=1")!;
    const expectedWidth = Math.min(dialogWidth.md, viewportWidth - space[32]);

    expect(dialog.width).toBe(expectedWidth);
    expect(dialog.x).toBeGreaterThanOrEqual(space[16]);
    expect(dialog.x + dialog.width).toBeLessThanOrEqual(
      viewportWidth - space[16] + 0.5,
    );
  });
}
