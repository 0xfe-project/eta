import type { ViewLayout } from "nsh/test";
import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-hover-active-stability.tsx";
const TOLERANCE_PX = 0.5;

type RectMap = Record<string, ViewLayout>;

function capture(
  app: Awaited<ReturnType<typeof open>>,
  selectors: readonly string[],
): RectMap {
  const out: RectMap = {};
  for (const selector of selectors) {
    const rect = app.layout(selector);
    if (!rect) throw new Error(`missing layout for ${selector}`);
    out[selector] = rect;
  }
  return out;
}

function assertZeroShift(
  before: RectMap,
  after: RectMap,
  stepLabel: string,
): void {
  const shifts: string[] = [];
  for (const selector of Object.keys(before)) {
    const b = before[selector]!;
    const a = after[selector]!;
    if (
      Math.abs(a.x - b.x) >= TOLERANCE_PX ||
      Math.abs(a.y - b.y) >= TOLERANCE_PX ||
      Math.abs(a.width - b.width) >= TOLERANCE_PX ||
      Math.abs(a.height - b.height) >= TOLERANCE_PX
    ) {
      shifts.push(
        `${stepLabel} ${selector}: (${b.x},${b.y},${b.width}x${b.height}) -> (${a.x},${a.y},${a.width}x${a.height})`,
      );
    }
  }
  expect(shifts).toEqual([]);
}

async function checkTransition(
  app: Awaited<ReturnType<typeof open>>,
  label: string,
  selectors: readonly string[],
  action: () => Promise<void>,
): Promise<void> {
  const before = capture(app, selectors);
  await action();
  const after = capture(app, selectors);
  assertZeroShift(before, after, label);
}

for (const scheme of ["light", "dark"] as const) {
  test(`Next UI maintains <0.5px layout stability on hover and activation (${scheme} mode)`, async () => {
    const app = await open(fixture, {
      platform: "macos",
      width: 1280,
      height: 800,
      locale: "en-US",
      colorScheme: scheme,
    });

    await app.waitFor("id:next-desktop-sidebar");
    await app.waitFor("id:next-conv-row-conv-eta");
    await app.waitFor("id:next-conv-row-conv-design");

    // 1. NextSidebar: nav items & stacked chat rows across hover & press
    const sidebarSelectors = [
      "id:next-captain-card",
      "id:next-nav-pending",
      "id:next-nav-tasks",
      "id:next-nav-more",
      "id:next-conv-row-conv-eta",
      "id:next-conv-row-conv-design",
    ];
    await checkTransition(
      app,
      `${scheme}: hover next-nav-pending`,
      sidebarSelectors,
      () => app.hover("id:next-nav-pending"),
    );
    await checkTransition(
      app,
      `${scheme}: hover GroupChatRow conv-design`,
      sidebarSelectors,
      () => app.hover("id:next-conv-row-conv-design"),
    );
    await checkTransition(
      app,
      `${scheme}: press GroupChatRow conv-design`,
      sidebarSelectors,
      () => app.press("id:next-conv-row-conv-design"),
    );
    await checkTransition(
      app,
      `${scheme}: press GroupChatRow conv-eta`,
      sidebarSelectors,
      () => app.press("id:next-conv-row-conv-eta"),
    );

    // 2. NextRightSidebar Direction A tabs:
    // Hover never shifts layout; pressing expands only the newly active pill while
    // keeping tablist height/y and every tab's vertical alignment rock-solid.
    const rtabSelectors = [
      "id:next-rtab-members",
      "id:next-rtab-pending",
      "id:next-rtab-tasks",
      "id:next-rtab-artifacts",
      "id:next-rtab-files",
      "id:next-rtab-terminal",
    ];
    for (const target of [
      "id:next-rtab-tasks",
      "id:next-rtab-artifacts",
      "id:next-rtab-files",
      "id:next-rtab-terminal",
      "id:next-rtab-members",
    ]) {
      await checkTransition(
        app,
        `${scheme}: hover ${target}`,
        ["role:tablist", ...rtabSelectors],
        () => app.hover(target),
      );
      const beforeList = app.layout("role:tablist")!;
      const beforeTabs = capture(app, rtabSelectors);
      await app.press(target);
      const afterList = app.layout("role:tablist")!;
      const afterTabs = capture(app, rtabSelectors);
      const inset = scheme === "dark" ? 3 : 2;
      expect(Math.abs(afterList.y - beforeList.y)).toBeLessThan(TOLERANCE_PX);
      expect(Math.abs(afterList.height - beforeList.height)).toBeLessThan(
        TOLERANCE_PX,
      );
      expect(
        Math.abs(afterTabs[rtabSelectors[0]!]!.x - (afterList.x + inset)),
      ).toBeLessThan(TOLERANCE_PX);
      for (const sel of rtabSelectors) {
        expect(Math.abs(afterTabs[sel]!.y - beforeTabs[sel]!.y)).toBeLessThan(
          TOLERANCE_PX,
        );
        expect(
          Math.abs(afterTabs[sel]!.height - beforeTabs[sel]!.height),
        ).toBeLessThan(TOLERANCE_PX);
        if (sel !== target) {
          expect(Math.abs(afterTabs[sel]!.width - 28)).toBeLessThan(
            TOLERANCE_PX,
          );
          expect(Math.abs(afterTabs[sel]!.height - 28)).toBeLessThan(
            TOLERANCE_PX,
          );
        }
      }
      for (let i = 1; i < rtabSelectors.length; i += 1) {
        const prev = afterTabs[rtabSelectors[i - 1]!]!;
        const curr = afterTabs[rtabSelectors[i]!]!;
        expect(Math.abs(curr.x - (prev.x + prev.width) - 2)).toBeLessThan(
          TOLERANCE_PX,
        );
      }
      const lastTab = afterTabs[rtabSelectors[rtabSelectors.length - 1]!]!;
      expect(
        Math.abs(
          lastTab.x + lastTab.width - (afterList.x + afterList.width - inset),
        ),
      ).toBeLessThan(TOLERANCE_PX);
      const sidebar = app.layout("id:next-right-sidebar")!;
      expect(afterList.x + afterList.width).toBeLessThanOrEqual(
        sidebar.x + sidebar.width - 12 + TOLERANCE_PX,
      );
      const other = rtabSelectors.find((s) => s !== target)!;
      expect(afterTabs[target]!.width).toBeGreaterThan(
        afterTabs[other]!.width + 12,
      );
    }

    // 2b. NextTasksTab & DockedTaskDetail (<0.5px hover jitter in Light & Dark)
    await app.press("id:next-rtab-tasks");
    await app.waitFor("id:next-tasks-toolbar");
    await app.waitFor("id:next-task-row-task-811");
    await app.waitFor("id:next-task-row-task-812");
    const tasksTabSelectors = [
      "id:next-tasks-sort-btn",
      "id:next-tasks-new-btn",
      "id:next-task-row-task-811",
      "id:next-task-row-task-812",
    ];
    for (const target of tasksTabSelectors) {
      await checkTransition(
        app,
        `${scheme}: hover ${target}`,
        tasksTabSelectors,
        () => app.hover(target),
      );
    }
    await app.press("id:next-task-row-task-811");
    await app.waitFor("id:next-docked-task-detail");
    const dockedSelectors = [
      "id:next-docked-task-back",
      "id:next-docked-status-btn",
      "id:next-docked-actions-btn",
      "id:next-docked-goal",
    ];
    for (const target of [
      "id:next-docked-task-back",
      "id:next-docked-status-btn",
      "id:next-docked-actions-btn",
    ]) {
      await checkTransition(
        app,
        `${scheme}: hover ${target}`,
        dockedSelectors,
        () => app.hover(target),
      );
    }
    await app.press("id:next-docked-task-back");
    await app.waitFor("id:next-tasks-toolbar");

    // 3. NextComposer recipient pills
    const recipientSelectors = [
      "id:next-recipient-neon",
      "id:next-recipient-hydrogen",
    ];
    await checkTransition(
      app,
      `${scheme}: hover recipient neon`,
      recipientSelectors,
      () => app.hover("id:next-recipient-neon"),
    );
    await checkTransition(
      app,
      `${scheme}: press recipient neon`,
      recipientSelectors,
      () => app.press("id:next-recipient-neon"),
    );
    await checkTransition(
      app,
      `${scheme}: unpress recipient neon`,
      recipientSelectors,
      () => app.press("id:next-recipient-neon"),
    );

    // 4. SearchPalette scope filter chips & result rows
    await app.press("id:next-sidebar-search-btn");
    await app.waitFor("id:next-search-palette");
    await app.waitFor("id:next-search-row-group:conv-eta");
    const chipSelectors = [
      "id:next-search-chip-all",
      "id:next-search-chip-tasks",
      "id:next-search-chip-agents",
      "id:next-search-chip-messages",
    ];
    await checkTransition(
      app,
      `${scheme}: hover SearchPalette chip tasks`,
      chipSelectors,
      () => app.hover("id:next-search-chip-tasks"),
    );
    await checkTransition(
      app,
      `${scheme}: press SearchPalette chip tasks`,
      chipSelectors,
      () => app.press("id:next-search-chip-tasks"),
    );
    await checkTransition(
      app,
      `${scheme}: restore SearchPalette chip all`,
      chipSelectors,
      () => app.press("id:next-search-chip-all"),
    );
    await app.waitFor("id:next-search-row-group:conv-design");
    const searchRowSelectors = [
      "id:next-search-row-group:conv-eta",
      "id:next-search-row-group:conv-design",
      "id:next-search-row-action:go-captain",
      "id:next-search-row-action:go-pending",
    ];
    await checkTransition(
      app,
      `${scheme}: hover SearchPalette row`,
      searchRowSelectors,
      () => app.hover("id:next-search-row-group:conv-design"),
    );
    await checkTransition(
      app,
      `${scheme}: arrowdown SearchPalette row`,
      searchRowSelectors,
      () => app.keyboard.press("down"),
    );
    await app.keyboard.press("escape");
    await app.waitFor("id:next-search-palette", { state: "gone" });

    // 5. NextInboxPage (SegControl, InboxListRow hover/press Open slot, InboxPreview options)
    await app.press("id:next-nav-pending");
    await app.waitFor("id:next-inbox-page");
    await app.waitFor("id:next-inbox-row-q:q-1");
    await app.waitFor("id:next-inbox-row-q:q-2");
    await app.waitFor("id:next-inbox-row-t:task-814");

    const inboxSegSelectors = [
      "role:tab[All 6]",
      "role:tab[Questions 2]",
      "role:tab[Proposals 1]",
      "role:tab[Tasks 2]",
      "role:tab[Routine reports 1]",
    ];
    await checkTransition(
      app,
      `${scheme}: hover Inbox SegControl tab`,
      inboxSegSelectors,
      () => app.hover("role:tab[Questions 2]"),
    );
    await checkTransition(
      app,
      `${scheme}: press Inbox SegControl tab`,
      inboxSegSelectors,
      () => app.press("role:tab[Questions 2]"),
    );
    await app.press("role:tab[All 6]");
    await app.waitFor("id:next-inbox-row-t:task-814");

    const inboxRowSelectors = [
      "id:next-inbox-row-q:q-1",
      "id:next-inbox-row-q:q-2",
      "id:next-inbox-row-t:task-814",
    ];
    await checkTransition(
      app,
      `${scheme}: hover InboxListRow q-2 (Open button visible)`,
      inboxRowSelectors,
      () => app.hover("id:next-inbox-row-q:q-2"),
    );
    await checkTransition(
      app,
      `${scheme}: press InboxListRow q-2`,
      inboxRowSelectors,
      () => app.press("id:next-inbox-row-q:q-2"),
    );
    await checkTransition(
      app,
      `${scheme}: press InboxListRow q-1`,
      inboxRowSelectors,
      () => app.press("id:next-inbox-row-q:q-1"),
    );

    await app.waitFor("id:next-inbox-opt-Ask author to split");
    const inboxOptionSelectors = [
      "id:next-inbox-opt-Ask author to split",
      "id:next-inbox-opt-Review as-is",
      "id:next-inbox-opt-Hold for CI",
      "id:next-inbox-reply-input",
      "id:next-inbox-submit-answer",
    ];
    await checkTransition(
      app,
      `${scheme}: select NextInboxPreview question option`,
      inboxOptionSelectors,
      () => app.press("id:next-inbox-opt-Ask author to split"),
    );

    // 6. NextTasksPage: Header tabs, agent avatar pills, Display button, Board cards & List rows
    await app.press("id:next-nav-tasks");
    await app.waitFor("id:next-tasks-page");
    await app.waitFor("id:next-tasks-list");

    const taskTabSelectors = [
      "id:next-tasks-tab-all",
      "id:next-tasks-tab-in_progress",
      "id:next-tasks-tab-in_review",
      "id:next-tasks-tab-blocked",
    ];
    await checkTransition(
      app,
      `${scheme}: hover TasksHeader status tab`,
      taskTabSelectors,
      () => app.hover("id:next-tasks-tab-in_progress"),
    );
    await checkTransition(
      app,
      `${scheme}: press TasksHeader status tab`,
      taskTabSelectors,
      () => app.press("id:next-tasks-tab-in_progress"),
    );
    await app.press("id:next-tasks-tab-all");

    const taskHeaderRightSelectors = [
      "id:next-tasks-av-neon",
      "id:next-tasks-av-hydrogen",
      "id:next-tasks-search",
      "id:next-tasks-display-btn",
      "id:next-tasks-create-btn",
    ];
    await checkTransition(
      app,
      `${scheme}: press TasksHeader avatar filter`,
      taskHeaderRightSelectors,
      () => app.press("id:next-tasks-av-neon"),
    );
    await app.press("id:next-tasks-av-neon");

    const displayTriggerSelectors = [
      "id:next-tasks-display-btn",
      "id:next-tasks-create-btn",
    ];
    await checkTransition(
      app,
      `${scheme}: open Tasks Display popover`,
      displayTriggerSelectors,
      () => app.press("id:next-tasks-display-btn"),
    );
    await app.waitFor("id:next-tasks-display-popover");
    await checkTransition(
      app,
      `${scheme}: switch Display Group SegControl`,
      ["role:tab[Status]", "role:tab[Parent task]"],
      () => app.press("role:tab[Parent task]"),
    );
    await app.press("role:tab[Status]");

    // Board View stacked cards
    await app.press("id:next-display-view-board");
    await app.press("id:next-tasks-display-btn");
    await app.waitFor("id:next-tasks-board");
    await app.waitFor("id:next-board-card-task-811");
    await app.waitFor("id:next-board-card-task-812");

    const boardCardSelectors = [
      "id:next-board-card-task-811",
      "id:next-board-card-task-812",
    ];
    await checkTransition(
      app,
      `${scheme}: hover BoardCard task-811`,
      boardCardSelectors,
      () => app.hover("id:next-board-card-task-811"),
    );
    await checkTransition(
      app,
      `${scheme}: press BoardCard task-812`,
      boardCardSelectors,
      () => app.press("id:next-board-card-task-812"),
    );
    await checkTransition(
      app,
      `${scheme}: press BoardCard task-811`,
      boardCardSelectors,
      () => app.press("id:next-board-card-task-811"),
    );

    // List View stacked rows
    await app.press("id:next-tasks-display-btn");
    await app.waitFor("id:next-display-view-list");
    await app.press("id:next-display-view-list");
    await app.press("id:next-tasks-display-btn");
    await app.waitFor("id:next-tasks-list");
    await app.waitFor("id:next-tasks-row-task-811");
    await app.waitFor("id:next-tasks-row-task-812");

    const listRowSelectors = [
      "id:next-tasks-row-task-811",
      "id:next-tasks-row-task-812",
    ];
    await checkTransition(
      app,
      `${scheme}: hover NextTasksList row task-812`,
      listRowSelectors,
      () => app.hover("id:next-tasks-row-task-812"),
    );
    await checkTransition(
      app,
      `${scheme}: press NextTasksList row task-812`,
      listRowSelectors,
      () => app.press("id:next-tasks-row-task-812"),
    );
    await checkTransition(
      app,
      `${scheme}: press NextTasksList row task-811`,
      listRowSelectors,
      () => app.press("id:next-tasks-row-task-811"),
    );

    // 7. SettingsNav & Appearance SegControl
    await app.press("id:next-nav-settings");
    await app.waitFor("id:next-settings-page");
    await app.waitFor("id:next-settings-nav");

    const settingsNavSelectors = [
      "id:next-settings-nav-appearance",
      "id:next-settings-nav-models",
      "id:next-settings-nav-agents",
      "id:next-settings-nav-tasks",
    ];
    await checkTransition(
      app,
      `${scheme}: hover SettingsNav models`,
      settingsNavSelectors,
      () => app.hover("id:next-settings-nav-models"),
    );
    await checkTransition(
      app,
      `${scheme}: press SettingsNav models`,
      settingsNavSelectors,
      () => app.press("id:next-settings-nav-models"),
    );
    await checkTransition(
      app,
      `${scheme}: press SettingsNav appearance`,
      settingsNavSelectors,
      () => app.press("id:next-settings-nav-appearance"),
    );
    await app.waitFor("id:next-settings-ui-version-seg");
    await checkTransition(
      app,
      `${scheme}: hover SettingsAppearance SegControl Minimalist`,
      ["id:next-settings-ui-version-seg", "role:tab[Minimalist]"],
      () => app.hover("role:tab[Minimalist]"),
    );
  });
}
