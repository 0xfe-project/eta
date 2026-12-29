import type { LayoutTreeNode, ViewLayout } from "nsh/test";
import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-ios-input-accessory.tsx";

function findNodesByType(
  nodes: readonly LayoutTreeNode[],
  type: string,
): LayoutTreeNode[] {
  const found: LayoutTreeNode[] = [];
  for (const node of nodes) {
    if (node.type === type) found.push(node);
    found.push(...findNodesByType(node.children, type));
  }
  return found;
}

function hasDescendantTestID(node: LayoutTreeNode, testID: string): boolean {
  if (node.testID === testID) return true;
  return node.children.some((child) => hasDescendantTestID(child, testID));
}

function assertFrameDeltaWithin(
  before: ViewLayout,
  after: ViewLayout,
  tolerance = 0.5,
) {
  expect(Math.abs(after.x - before.x)).toBeLessThan(tolerance);
  expect(Math.abs(after.y - before.y)).toBeLessThan(tolerance);
  expect(Math.abs(after.width - before.width)).toBeLessThan(tolerance);
  expect(Math.abs(after.height - before.height)).toBeLessThan(tolerance);
}

test("iOS NextComposer mounts InputAccessoryView with 44px touch targets and working @, #, /, attach, and dismiss actions", async () => {
  let dismissed = 0;
  const app = await open(fixture, {
    platform: "ios",
    width: 390,
    height: 844,
    keyboardHeight: 300,
    locale: "en-US",
    modules: {
      nsh: {
        "Keyboard.dismiss": () => {
          dismissed += 1;
        },
      },
    },
  });

  app.onPick(() => []);

  await app.press("id:mode-chat");
  await app.waitFor("id:next-composer-input");

  // Focus composer to verify native InputAccessoryView wiring.
  await app.type("id:next-composer-input", "");
  await app.waitFor("id:next-composer-accessory-bar");

  const accessories = findNodesByType(app.layoutTree(), "inputAccessory");
  expect(accessories.length).toBeGreaterThanOrEqual(1);
  expect(
    accessories.some((node) =>
      hasDescendantTestID(node, "next-composer-accessory-bar"),
    ),
  ).toBe(true);

  const buttons = [
    ["mention", "Insert @ mention"],
    ["task", "Insert # task"],
    ["skill", "Insert / skill"],
    ["attach", "Attach file"],
    ["dismiss", "Dismiss keyboard"],
  ] as const;

  for (const [suffix, label] of buttons) {
    const id = `id:next-composer-accessory-${suffix}`;
    const box = app.layout(id);
    expect(box).not.toBeNull();
    expect(box!.width).toBe(44);
    expect(box!.height).toBe(44);
    expect(app.accessibility(id)?.label).toBe(label);
  }

  // @ on empty editor opens mention + skill listbox.
  await app.press("id:next-composer-accessory-mention");
  await app.waitFor("role:listbox");
  expect(app.shows("label:Mention Ada")).toBe(true);
  expect(app.shows("text:/deploy-check")).toBe(true);
  await app.press("label:Mention Ada");
  await app.waitUntil(() => !app.shows("role:listbox"));

  // Smart space before # after a word/chip opens task suggestions.
  await app.type("id:next-composer-input", "Check");
  await app.press("id:next-composer-accessory-task");
  await app.waitFor("role:listbox");
  expect(app.shows("text:#42")).toBe(true);
  await app.press("label:#42");
  await app.waitUntil(() => !app.shows("role:listbox"));

  // Smart space before / opens slash skill completion and sends cleanly.
  await app.type("id:next-composer-input", "run");
  await app.press("id:next-composer-accessory-skill");
  await app.waitFor("role:listbox");
  expect(app.shows("text:/deploy-check")).toBe(true);
  await app.type("id:next-composer-input", "deploy-check");
  await app.press("id:next-composer-send-btn");
  await app.waitFor("text:/SENT_CHAT:.*\\/deploy-check/");

  // Attach opens the mobile menu with Photos and Files; each invokes its native picker.
  await app.press("id:next-composer-accessory-attach");
  await app.waitFor("id:next-composer-attach-menu");
  await app.press("id:next-composer-attach-menu-photos");
  await app.waitUntil(() => app.picks().length === 1);
  await app.press("id:next-composer-accessory-attach");
  await app.waitFor("id:next-composer-attach-menu");
  await app.press("id:next-composer-attach-menu-files");
  await app.waitUntil(() => app.picks().length === 2);

  // Dismiss button blurs editor and invokes native Keyboard.dismiss().
  await app.press("id:next-composer-accessory-dismiss");
  await app.waitUntil(() => dismissed === 1);
});

test("iOS blocked NextComposer disables quick actions while keeping dismiss enabled, and exposes zh-CN labels", async () => {
  const app = await open(fixture, {
    platform: "ios",
    width: 390,
    height: 844,
    keyboardHeight: 300,
    locale: "zh-CN",
  });

  await app.press("id:mode-chat");
  await app.waitFor("id:next-composer-input");
  await app.type("id:next-composer-input", "");
  await app.waitFor("id:next-composer-accessory-bar");

  expect(app.accessibility("id:next-composer-accessory-mention")?.label).toBe(
    "插入 @ 提及",
  );
  expect(app.accessibility("id:next-composer-accessory-task")?.label).toBe(
    "插入 # 任务",
  );
  expect(app.accessibility("id:next-composer-accessory-skill")?.label).toBe(
    "插入 / 技能",
  );
  expect(app.accessibility("id:next-composer-accessory-attach")?.label).toBe(
    "添加附件",
  );
  expect(app.accessibility("id:next-composer-accessory-dismiss")?.label).toBe(
    "收起键盘",
  );

  await app.press("id:next-composer-accessory-attach");
  await app.waitFor("id:next-composer-attach-menu");
  expect(app.accessibility("id:next-composer-attach-menu-photos")?.label).toBe(
    "选择照片",
  );
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:next-composer-attach-menu"));

  await app.press("id:toggle-blocked");
  await app.waitUntil(
    () =>
      app.accessibility("id:next-composer-accessory-mention")?.disabled ===
      true,
  );
  expect(app.accessibility("id:next-composer-accessory-task")?.disabled).toBe(
    true,
  );
  expect(app.accessibility("id:next-composer-accessory-skill")?.disabled).toBe(
    true,
  );
  expect(app.accessibility("id:next-composer-accessory-attach")?.disabled).toBe(
    true,
  );
  expect(
    app.accessibility("id:next-composer-accessory-dismiss")?.disabled,
  ).toBe(false);
});

test("iPadOS dual-mounted NextComposer and NextTaskCommentBox instances wire distinct InputAccessoryView bars", async () => {
  let dismissed = 0;
  const app = await open(fixture, {
    platform: "ios",
    width: 1024,
    height: 768,
    keyboardHeight: 320,
    locale: "en-US",
    modules: {
      nsh: {
        "Keyboard.dismiss": () => {
          dismissed += 1;
        },
      },
    },
  });

  app.onPick(() => []);

  // All 3 mounted composers own distinct inputAccessory nodes with unique testID prefixes.
  const accessories = findNodesByType(app.layoutTree(), "inputAccessory");
  expect(accessories.length).toBe(3);
  expect(
    accessories.some((node) =>
      hasDescendantTestID(node, "next-composer-accessory-bar"),
    ),
  ).toBe(true);
  expect(
    accessories.some((node) =>
      hasDescendantTestID(node, "next-task-comment-accessory-bar"),
    ),
  ).toBe(true);
  expect(
    accessories.some((node) =>
      hasDescendantTestID(node, "next-docked-reply-input-accessory-bar"),
    ),
  ).toBe(true);

  // Pane task comment composer
  await app.waitFor("id:next-task-detail-comment-input");
  await app.type("id:next-task-detail-comment-input", "");
  await app.waitFor("id:next-task-comment-accessory-bar");

  await app.press("id:next-task-comment-accessory-mention");
  await app.waitFor("role:listbox");
  expect(app.shows("label:Mention Ada")).toBe(true);
  await app.press("label:Mention Ada");
  await app.waitUntil(() => !app.shows("role:listbox"));

  await app.press("id:next-task-comment-accessory-task");
  await app.waitFor("role:listbox");
  expect(app.shows("text:#42")).toBe(true);
  await app.press("label:#42");
  await app.waitUntil(() => !app.shows("role:listbox"));

  await app.press("id:next-task-comment-accessory-skill");
  await app.waitFor("role:listbox");
  expect(app.shows("text:/deploy-check")).toBe(true);
  await app.type("id:next-task-detail-comment-input", "review-pr");
  await app.waitUntil(() => !app.shows("role:listbox"));
  await app.press("id:next-task-detail-send-btn");
  await app.waitFor("text:/SENT_COMMENT:.*#42.*\\/review-pr/");

  await app.press("id:next-task-comment-accessory-attach");
  await app.waitFor("id:next-task-comment-attach-menu");
  await app.press("id:next-task-comment-attach-menu-photos");
  await app.waitUntil(() => app.picks().length === 1);
  await app.press("id:next-task-comment-accessory-attach");
  await app.waitFor("id:next-task-comment-attach-menu");
  await app.press("id:next-task-comment-attach-menu-files");
  await app.waitUntil(() => app.picks().length === 2);

  // Hiding attach when tasks.attach capability is revoked
  await app.press("id:toggle-task-attach");
  await app.waitUntil(
    () => !app.shows("id:next-task-comment-accessory-attach"),
  );
  await app.press("id:next-task-comment-accessory-dismiss");
  await app.waitUntil(() => dismissed === 1);

  // Docked compact task comment composer gets its own bar without colliding
  await app.type("id:next-docked-reply-input", "");
  await app.waitFor("id:next-docked-reply-input-accessory-bar");
  await app.press("id:next-docked-reply-input-accessory-dismiss");
  await app.waitUntil(() => dismissed === 2);
});

test("iOS InputAccessoryView updates tonal tokens across light/dark themes with zero layout jitter and honors reducedMotion", async () => {
  const app = await open(fixture, {
    platform: "ios",
    width: 390,
    height: 844,
    keyboardHeight: 300,
    colorScheme: "light",
    reducedMotion: true,
    locale: "en-US",
  });

  await app.press("id:mode-chat");
  await app.waitFor("id:next-composer-input");
  await app.type("id:next-composer-input", "");
  await app.waitFor("id:next-composer-accessory-bar");

  const lightStyle = app.viewStyle("id:next-composer-accessory-bar");
  const lightBtnLayout = app.layout("id:next-composer-accessory-mention")!;
  expect(lightStyle?.backgroundColor).toBeTruthy();

  await app.setColorScheme("dark");
  await app.waitUntil(
    () =>
      app.viewStyle("id:next-composer-accessory-bar")?.backgroundColor !==
      lightStyle?.backgroundColor,
  );
  const darkStyle = app.viewStyle("id:next-composer-accessory-bar");
  const darkBtnLayout = app.layout("id:next-composer-accessory-mention")!;
  expect(darkStyle?.borderColors?.[0]).not.toBe(lightStyle?.borderColors?.[0]);
  assertFrameDeltaWithin(lightBtnLayout, darkBtnLayout);

  // Actions continue working under reducedMotion
  await app.press("id:next-composer-accessory-mention");
  await app.waitFor("role:listbox");
});

for (const nonIos of [
  {
    platform: "android" as const,
    width: 390,
    height: 844,
    keyboardHeight: 300,
  },
  { platform: "macos" as const, width: 1280, height: 800, keyboardHeight: 0 },
  { platform: "web" as const, width: 390, height: 844, keyboardHeight: 0 },
]) {
  test(`${nonIos.platform} renders zero InputAccessoryView chrome on chat and task composers`, async () => {
    const app = await open(fixture, {
      platform: nonIos.platform,
      width: nonIos.width,
      height: nonIos.height,
      keyboardHeight: nonIos.keyboardHeight,
      locale: "en-US",
    });

    await app.waitFor("id:next-composer-input");
    await app.type("id:next-composer-input", "hi");
    await app.waitFor("id:next-task-detail-comment-input");
    await app.type("id:next-task-detail-comment-input", "hi");

    expect(app.shows("id:next-composer-accessory-bar")).toBe(false);
    expect(app.shows("id:next-task-comment-accessory-bar")).toBe(false);
    expect(app.shows("id:next-docked-reply-input-accessory-bar")).toBe(false);
    expect(findNodesByType(app.layoutTree(), "inputAccessory")).toHaveLength(0);
  });
}
