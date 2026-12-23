import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-members-tab.tsx";

test("idle member cards have uniform compact height with inline ctx and no lonely bottom row", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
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

  // Idle cards with ctx (opus) and without ctx (reviewer) have identical height and all cards have identical width
  const opusBox = app.layout("id:next-member-card-opus");
  const reviewerBox = app.layout("id:next-member-card-reviewer");
  const executorBox = app.layout("id:next-member-card-executor");
  expect(opusBox).toBeDefined();
  expect(reviewerBox).toBeDefined();
  expect(executorBox).toBeDefined();
  expect(Math.abs(opusBox!.height - reviewerBox!.height)).toBeLessThanOrEqual(
    1,
  );
  expect(Math.abs(opusBox!.width - reviewerBox!.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(opusBox!.width - executorBox!.width)).toBeLessThanOrEqual(1);
  expect(opusBox!.width).toBeGreaterThanOrEqual(128);
  expect(opusBox!.width).toBeLessThanOrEqual(132);

  // Default 292px sidebar renders 2 columns side-by-side (Row 1: opus + reviewer, Row 2: executor)
  expect(Math.abs(opusBox!.y - reviewerBox!.y)).toBeLessThanOrEqual(1);
  expect(reviewerBox!.x).toBeGreaterThanOrEqual(
    opusBox!.x + opusBox!.width + 7,
  );
  expect(executorBox!.y).toBeGreaterThanOrEqual(
    opusBox!.y + opusBox!.height + 7,
  );
  expect(Math.abs(executorBox!.x - opusBox!.x)).toBeLessThanOrEqual(1);
});

test("dark mode default 292px sidebar renders 2 equal-width columns side-by-side", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-member-card-opus");
  await app.press("id:test-toggle-theme");
  await app.waitFor("id:next-member-card-opus");
  await app.waitFor("id:next-member-card-reviewer");
  await app.waitFor("id:next-member-card-executor");

  const darkOpus = app.layout("id:next-member-card-opus");
  const darkReviewer = app.layout("id:next-member-card-reviewer");
  const darkExecutor = app.layout("id:next-member-card-executor");
  expect(darkOpus).toBeDefined();
  expect(darkReviewer).toBeDefined();
  expect(darkExecutor).toBeDefined();

  expect(Math.abs(darkOpus!.y - darkReviewer!.y)).toBeLessThanOrEqual(1);
  expect(darkReviewer!.x).toBeGreaterThanOrEqual(
    darkOpus!.x + darkOpus!.width + 7,
  );
  expect(Math.abs(darkOpus!.width - darkReviewer!.width)).toBeLessThanOrEqual(
    1,
  );
  expect(Math.abs(darkOpus!.width - darkExecutor!.width)).toBeLessThanOrEqual(
    1,
  );
  expect(Math.abs(darkOpus!.x - darkExecutor!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(darkOpus!.height - darkReviewer!.height)).toBeLessThanOrEqual(
    1,
  );
  expect(darkOpus!.width).toBeGreaterThanOrEqual(128);
  expect(darkOpus!.width).toBeLessThanOrEqual(132);
});

test("rapid tab switching keeps session subscriptions warm and async updates never blank cards or jump height", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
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

test("clearing running tasks and steps shrinks card back to exact idle height", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-member-card-executor");
  const opusHeight = app.layout("id:next-member-card-opus")?.height;
  const executorWorkingHeight = app.layout(
    "id:next-member-card-executor",
  )?.height;
  expect(opusHeight).toBeDefined();
  expect(executorWorkingHeight).toBeDefined();
  expect(executorWorkingHeight!).toBeGreaterThan(opusHeight! + 20);

  await app.press("id:test-clear-executor");
  await app.waitFor("id:next-member-card-executor");

  expect(app.count("id:next-member-steps-executor")).toBe(0);
  const executorIdleHeight = app.layout("id:next-member-card-executor")?.height;
  expect(executorIdleHeight).toBeDefined();
  expect(Math.abs(executorIdleHeight! - opusHeight!)).toBeLessThanOrEqual(1);
});

test("switching conversations yields exact compact idle height for previously active member", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-member-card-executor");
  const opusIdleHeight = app.layout("id:next-member-card-opus")?.height;
  expect(opusIdleHeight).toBeDefined();

  // Switch from conv-eta (executor working with tasks & steps) to conv-other (executor idle, 0 tasks, 0 steps)
  await app.press("id:test-switch-conversation");
  await app.waitFor("id:next-member-card-executor");

  expect(app.count("id:next-member-steps-executor")).toBe(0);
  const executorSwitchedHeight = app.layout(
    "id:next-member-card-executor",
  )?.height;
  const opusSwitchedHeight = app.layout("id:next-member-card-opus")?.height;
  expect(executorSwitchedHeight).toBeDefined();
  expect(opusSwitchedHeight).toBeDefined();
  expect(
    Math.abs(executorSwitchedHeight! - opusSwitchedHeight!),
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs(executorSwitchedHeight! - opusIdleHeight!),
  ).toBeLessThanOrEqual(1);
});

test("222 steps render a visible, non-overflowing proportional progress bar", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-member-card-reviewer");
  await app.press("id:test-load-many-steps");
  await app.waitFor("text:207/222 ▸");

  const card = app.layout("id:next-member-card-reviewer");
  const track = app.layout("id:next-member-step-track-reviewer");
  const done = app.layout("id:next-member-step-done-reviewer");
  const active = app.layout("id:next-member-step-active-reviewer");

  expect(card).toBeDefined();
  expect(track).toBeDefined();
  expect(done).toBeDefined();
  expect(active).toBeDefined();

  expect(track!.width).toBeGreaterThan(80);
  expect(track!.width).toBeLessThanOrEqual(card!.width);
  expect(track!.height).toBeGreaterThanOrEqual(3);
  expect(done!.width).toBeGreaterThan(track!.width * 0.9);
  expect(done!.width).toBeLessThanOrEqual(track!.width);
  expect(active!.width).toBeGreaterThan(0);
  expect(done!.width + active!.width).toBeLessThanOrEqual(track!.width + 1);
});

test("member cards omit stacked running task list, keep uniform height, and show clickable compact count beside ctx", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-member-card-executor");
  await app.press("id:test-load-member-tasks");
  await app.waitFor("id:next-member-card-executor");

  // Stacked task list rows are removed completely
  const workingTexts = app.texts();
  expect(workingTexts).not.toContain("In-progress task 1");
  expect(workingTexts).not.toContain("In-progress task 2");
  expect(workingTexts).not.toContain("In-progress task 3");
  expect(workingTexts).not.toContain("In-progress task 4");
  expect(workingTexts).not.toContain("In-progress task 5");
  expect(workingTexts).not.toContain("Review task excluded");
  expect(workingTexts).not.toContain("Second review task excluded");
  expect(workingTexts).not.toContain("Blocked task excluded");

  // While streaming, Stop stays in the footer and Steward remains on opus
  expect(app.count("id:next-member-stop-executor")).toBe(1);
  expect(app.count("id:next-member-running-tasks-executor")).toBe(0);
  expect(workingTexts).toContain("Steward");

  // Once executor is idle, compact task count (5 Tasks, excluding in_review & blocked) appears beside ctx
  await app.press("id:test-idle-executor");
  await app.waitFor("id:next-member-running-tasks-executor");
  expect(app.count("id:next-member-stop-executor")).toBe(0);
  expect(app.texts()).toContain("5 Tasks");
  expect(app.texts()).toContain("ctx 68%");

  // Clicking the compact task count opens the first running task
  await app.press("id:next-member-running-tasks-executor");
  await app.waitFor("text:opened:task-901");

  // Removing steps leaves executor at exact uniform idle height even with 5 running tasks
  await app.press("id:test-clear-executor");
  await app.press("id:test-load-member-tasks");
  await app.waitFor("id:next-member-running-tasks-executor");
  const opusHeight = app.layout("id:next-member-card-opus")?.height;
  const executorHeight = app.layout("id:next-member-card-executor")?.height;
  expect(opusHeight).toBeDefined();
  expect(executorHeight).toBeDefined();
  expect(Math.abs(executorHeight! - opusHeight!)).toBeLessThanOrEqual(1);
});

function members(scenario: string) {
  return open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 1000,
    locale: "en-US",
    urlScheme: `eta://fixture/${scenario}`,
  });
}
const first = "id:next-channel-account:primary:U1";
const second = "id:next-channel-account:second:U1";

test("each allowed sender gets one row per channel, with independent names and avatars", async () => {
  const app = await members("accounts");
  expect(app.shows("text:3 members")).toBe(true);
  expect(app.shows("text:Social accounts")).toBe(true);
  expect(app.count("id:next-channel-logo")).toBe(4);
  expect(app.shows(`${first} >> text:Ann`)).toBe(true);
  expect(app.shows("id:next-channel-account:primary:U2 >> text:Latest")).toBe(
    true,
  );
  expect(app.shows("text:WeChat account")).toBe(true);
  expect(app.shows("text:asked:primary:U1,primary:U2,second:U1")).toBe(true);
  await app.press("id:test-avatar");
  await app.waitFor(`${first} >> id:next-channel-photo`);
  expect(app.shows(`${first} >> text:Platform`)).toBe(true);
  expect(app.shows(`${second} >> text:Pinned`)).toBe(true);
  expect(app.shows(`${second} >> id:next-channel-logo`)).toBe(true);
  expect(app.count("id:next-channel-logo")).toBe(3);
});

test("a failed avatar image returns to the logo without losing its profile name", async () => {
  const app = await members("accounts");
  await app.failImages("data:image/png;*");
  await app.press("id:test-avatar");
  await app.waitFor(`${first} >> text:Platform`);
  await app.waitFor(`${first} >> id:next-channel-logo`);
  expect(app.count("id:next-channel-photo")).toBe(0);
});

test("a conversation switch and channel rebind replace the visible list", async () => {
  const app = await members("accounts");
  await app.press("id:test-switch-conversation");
  await app.waitFor("text:Telegram account");
  expect(app.shows(first)).toBe(false);
  await app.press("id:test-avatar");
  expect(app.count("id:next-channel-photo")).toBe(0);
  await app.press("id:test-rebind");
  await app.waitFor(`${first} >> text:Platform`);
  expect(app.shows("text:Telegram account")).toBe(false);
  expect(app.shows(second)).toBe(false);
});

test("an unbound group has no section and Captain has only its own accounts", async () => {
  const app = await members("none");
  expect(app.shows("id:next-channel-accounts")).toBe(false);
  expect(app.shows("text:asked:")).toBe(true);
  const captain = await members("captain");
  expect(captain.shows("text:Discord account")).toBe(true);
  expect(captain.shows("text:asked:captain:99")).toBe(true);
  expect(captain.count("id:next-channel-logo")).toBe(1);
});

test("all thirteen built-in accounts have a fallback logo", async () => {
  const app = await members("logos");
  expect(app.count("id:next-channel-logo")).toBe(13);
});

test("Actions restarts only idle external runtime sessions", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 1000,
    locale: "en-US",
  });
  await app.waitFor("id:next-member-menu-opus");
  await app.press("id:next-member-menu-opus");
  await app.waitFor("id:next-member-action-release-opus");
  await app.press("id:next-member-action-release-opus");
  await app.waitUntil(() =>
    app
      .texts()
      .join(" ")
      .includes(
        'releaseSession:{"conversationId":"conv-eta","agentId":"opus","sessionId":"sess-opus"}',
      ),
  );

  // Built-in eta runtime omits the action.
  await app.press("id:next-member-menu-reviewer");
  await app.waitFor("id:next-member-action-inspect-reviewer");
  expect(app.count("id:next-member-action-release-reviewer")).toBe(0);
  await app.keyboard.press("Escape");
  await app.waitUntil(() => app.count("id:next-member-popover-reviewer") === 0);

  // Working OAR external runtime shows the action disabled until idle.
  await app.press("id:next-member-menu-executor");
  await app.waitFor("id:next-member-action-release-executor");
  expect(
    app.accessibility("id:next-member-action-release-executor")?.disabled,
  ).toBe(true);
  await app.keyboard.press("Escape");
  await app.waitUntil(() => app.count("id:next-member-popover-executor") === 0);

  await app.press("id:test-idle-executor");
  await app.press("id:next-member-menu-executor");
  await app.waitFor("id:next-member-action-release-executor");
  await app.press("id:next-member-action-release-executor");
  await app.waitUntil(() =>
    app
      .texts()
      .join(" ")
      .includes(
        'releaseSession:{"conversationId":"conv-eta","agentId":"executor","sessionId":"sess-executor"}',
      ),
  );
});
