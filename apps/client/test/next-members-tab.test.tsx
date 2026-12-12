import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-members-tab.tsx";

test("idle member cards have uniform compact height with inline ctx and no lonely bottom row", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-member-card-opus");
  await app.waitFor("id:next-member-card-reviewer");
  await app.waitFor("id:next-member-card-executor");

  // Opus (idle, ctx 42%, 0 steps) renders ctx inline and has NO bottom steps block
  expect(app.texts()).toContain("ctx 42%");
  expect(app.count("id:next-member-steps-opus")).toBe(0);
  expect(app.count("id:next-member-steps-reviewer")).toBe(0);
  // Executor (working, 2 steps) still renders its steps block
  expect(app.count("id:next-member-steps-executor")).toBe(1);

  // Idle cards with ctx (opus) and without ctx (reviewer) have identical height
  const opusHeight = app.layout("id:next-member-card-opus")?.height;
  const reviewerHeight = app.layout("id:next-member-card-reviewer")?.height;
  expect(opusHeight).toBeDefined();
  expect(reviewerHeight).toBeDefined();
  expect(Math.abs(opusHeight! - reviewerHeight!)).toBeLessThanOrEqual(1);
});

test("rapid tab switching keeps session subscriptions warm and async updates never blank cards or jump height", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-member-card-opus");
  await app.waitFor("text:subs:3 unsubs:0");

  // Rapidly switch across all 5 tabs multiple times
  const tabs = ["tasks", "artifacts", "files", "terminal", "members"] as const;
  for (let round = 0; round < 3; round++) {
    for (const t of tabs) {
      await app.press(`id:next-rtab-${t}`);
    }
  }

  await app.waitFor("id:next-member-card-opus");
  // Subscriptions were never torn down or re-subscribed
  expect(app.texts()).toContain("subs:3 unsubs:0");

  // Inject async context updates for reviewer (null -> 55%) and opus (42% -> 49%)
  await app.press("id:test-inject-context");
  await app.waitFor("text:ctx 55%");
  expect(app.texts()).toContain("ctx 49%");
  expect(app.texts()).toContain("Opus");
  expect(app.texts()).toContain("Reviewer");
  expect(app.texts()).toContain("Executor");

  // Toggle opus status working -> idle and verify cards remain non-empty and uniform height
  await app.press("id:test-toggle-status");
  await app.press("id:test-toggle-status");
  await app.waitFor("id:next-member-card-opus");

  const opusHeight = app.layout("id:next-member-card-opus")?.height;
  const reviewerHeight = app.layout("id:next-member-card-reviewer")?.height;
  expect(opusHeight).toBeDefined();
  expect(reviewerHeight).toBeDefined();
  expect(Math.abs(opusHeight! - reviewerHeight!)).toBeLessThanOrEqual(1);
});
