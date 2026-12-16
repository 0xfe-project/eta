import type { ConversationSummary } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { runningReplies } from "../src/shared/conversation-actions";
import {
  NEXT_LEFT_SIDEBAR_AUTO_COLLAPSE_WIDTH,
  NEXT_RIGHT_RAIL_AUTO_COLLAPSE_WIDTH,
  resolveNextResponsiveLayout,
} from "../src/shared/next-responsive";
import {
  parseNotificationTarget,
  SYSTEM_NOTIFICATION_CAPTAIN_PREFIX,
  SYSTEM_NOTIFICATION_TARGET_PREFIX,
} from "../src/shared/system-notifications";

test("resolveNextResponsiveLayout keeps both rails expandable at >=1200px", () => {
  expect(
    resolveNextResponsiveLayout({
      width: NEXT_RIGHT_RAIL_AUTO_COLLAPSE_WIDTH,
      desktopSidebarCollapsed: false,
      desktopRightPanelOpen: true,
      narrowSidebarExpanded: false,
      narrowRightDrawerOpen: true,
    }),
  ).toEqual({
    phone: false,
    narrowRightRail: false,
    narrowLeftSidebar: false,
    sidebarCollapsed: false,
    rightSidebarInline: true,
    rightSidebarDrawer: false,
    rightSidebarVisible: true,
  });

  expect(
    resolveNextResponsiveLayout({
      width: 1440,
      desktopSidebarCollapsed: true,
      desktopRightPanelOpen: false,
      narrowSidebarExpanded: true,
      narrowRightDrawerOpen: true,
    }),
  ).toEqual({
    phone: false,
    narrowRightRail: false,
    narrowLeftSidebar: false,
    sidebarCollapsed: true,
    rightSidebarInline: false,
    rightSidebarDrawer: false,
    rightSidebarVisible: false,
  });
});

test("resolveNextResponsiveLayout auto-collapses inline right rail below 1200px while keeping left rail >=1080px", () => {
  expect(
    resolveNextResponsiveLayout({
      width: 1199,
      desktopSidebarCollapsed: false,
      desktopRightPanelOpen: true,
      narrowSidebarExpanded: false,
      narrowRightDrawerOpen: false,
    }),
  ).toEqual({
    phone: false,
    narrowRightRail: true,
    narrowLeftSidebar: false,
    sidebarCollapsed: false,
    rightSidebarInline: false,
    rightSidebarDrawer: false,
    rightSidebarVisible: false,
  });

  expect(
    resolveNextResponsiveLayout({
      width: NEXT_LEFT_SIDEBAR_AUTO_COLLAPSE_WIDTH,
      desktopSidebarCollapsed: false,
      desktopRightPanelOpen: true,
      narrowSidebarExpanded: false,
      narrowRightDrawerOpen: true,
    }),
  ).toEqual({
    phone: false,
    narrowRightRail: true,
    narrowLeftSidebar: false,
    sidebarCollapsed: false,
    rightSidebarInline: false,
    rightSidebarDrawer: true,
    rightSidebarVisible: true,
  });
});

test("resolveNextResponsiveLayout auto-collapses both rails below 1080px unless user explicitly expands narrow controls", () => {
  expect(
    resolveNextResponsiveLayout({
      width: 1024,
      desktopSidebarCollapsed: false,
      desktopRightPanelOpen: true,
      narrowSidebarExpanded: false,
      narrowRightDrawerOpen: false,
    }),
  ).toEqual({
    phone: false,
    narrowRightRail: true,
    narrowLeftSidebar: true,
    sidebarCollapsed: true,
    rightSidebarInline: false,
    rightSidebarDrawer: false,
    rightSidebarVisible: false,
  });

  expect(
    resolveNextResponsiveLayout({
      width: 768,
      desktopSidebarCollapsed: true,
      desktopRightPanelOpen: false,
      narrowSidebarExpanded: true,
      narrowRightDrawerOpen: true,
    }),
  ).toEqual({
    phone: false,
    narrowRightRail: true,
    narrowLeftSidebar: true,
    sidebarCollapsed: false,
    rightSidebarInline: false,
    rightSidebarDrawer: true,
    rightSidebarVisible: true,
  });
});

test("parseNotificationTarget extracts decoded waiting and captain conversation ids and rejects invalid inputs", () => {
  expect(
    parseNotificationTarget(
      `${SYSTEM_NOTIFICATION_TARGET_PREFIX}conv%2Falpha%201`,
    ),
  ).toBe("conv/alpha 1");
  expect(
    parseNotificationTarget(`${SYSTEM_NOTIFICATION_CAPTAIN_PREFIX}cap%3Amain`),
  ).toBe("cap:main");
  expect(parseNotificationTarget("other:conv-1")).toBeUndefined();
  expect(
    parseNotificationTarget(`${SYSTEM_NOTIFICATION_TARGET_PREFIX}%E0%A4%A`),
  ).toBeUndefined();
});

test("runningReplies counts queued, working, and waiting_for_input participants", () => {
  const base: ConversationSummary = {
    id: "c1",
    projectId: "p1",
    kind: "group",
    name: "Group",
    archived: false,
    stewardId: "a1",
    participants: [
      { agentId: "a1", sessionId: null, lastSeq: 1, status: "idle" },
      { agentId: "a2", sessionId: null, lastSeq: 1, status: "queued" },
      { agentId: "a3", sessionId: null, lastSeq: 1, status: "working" },
      {
        agentId: "a4",
        sessionId: null,
        lastSeq: 1,
        status: "waiting_for_input",
      },
    ],
    lastSeq: 4,
    readSeq: 4,
    unread: 0,
    preview: "",
    lastMessageAt: 1000,
    createdAt: 1000,
    updatedAt: 1000,
  };
  expect(runningReplies(base)).toBe(3);
  expect(
    runningReplies({
      ...base,
      participants: base.participants.map((p) => ({
        ...p,
        status: "idle",
      })),
    }),
  ).toBe(0);
});
