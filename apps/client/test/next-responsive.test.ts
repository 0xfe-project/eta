import { expect, test } from "nsh/test";
import { resolveRightSidebarPushTravel } from "../src/next/pages/chat/right-sidebar";
import {
  NEXT_LEFT_SIDEBAR_AUTO_COLLAPSE_WIDTH,
  NEXT_PHONE_WIDTH,
  NEXT_RIGHT_RAIL_AUTO_COLLAPSE_WIDTH,
  resolveNextResponsiveLayout,
} from "../src/shared/next-responsive";

test("resolveNextResponsiveLayout keeps phone collapsed with narrowLeftSidebar false", () => {
  for (const width of [390, NEXT_PHONE_WIDTH - 1]) {
    expect(
      resolveNextResponsiveLayout({
        width,
        desktopSidebarCollapsed: false,
        desktopRightPanelOpen: true,
        narrowSidebarExpanded: true,
        narrowRightDrawerOpen: false,
      }),
    ).toEqual({
      phone: true,
      narrowRightRail: true,
      narrowLeftSidebar: false,
      sidebarCollapsed: true,
      rightSidebarInline: false,
      rightSidebarDrawer: false,
      rightSidebarVisible: false,
    });
  }
});

test("resolveNextResponsiveLayout defaults left sidebar expanded across tablet and unfolded foldable widths", () => {
  for (const width of [
    NEXT_PHONE_WIDTH,
    768,
    800,
    840,
    1024,
    NEXT_LEFT_SIDEBAR_AUTO_COLLAPSE_WIDTH - 1,
  ]) {
    expect(
      resolveNextResponsiveLayout({
        width,
        desktopSidebarCollapsed: true,
        desktopRightPanelOpen: true,
        narrowRightDrawerOpen: false,
      }),
    ).toEqual({
      phone: false,
      narrowRightRail: true,
      narrowLeftSidebar: true,
      sidebarCollapsed: false,
      rightSidebarInline: false,
      rightSidebarDrawer: false,
      rightSidebarVisible: false,
    });

    expect(
      resolveNextResponsiveLayout({
        width,
        desktopSidebarCollapsed: false,
        desktopRightPanelOpen: true,
        narrowSidebarExpanded: false,
        narrowRightDrawerOpen: true,
      }),
    ).toEqual({
      phone: false,
      narrowRightRail: true,
      narrowLeftSidebar: true,
      sidebarCollapsed: true,
      rightSidebarInline: false,
      rightSidebarDrawer: true,
      rightSidebarVisible: true,
    });
  }
});

test("resolveNextResponsiveLayout honors desktop breakpoints at >=1080px and >=1200px", () => {
  expect(
    resolveNextResponsiveLayout({
      width: 1150,
      desktopSidebarCollapsed: false,
      desktopRightPanelOpen: true,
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
      width: NEXT_RIGHT_RAIL_AUTO_COLLAPSE_WIDTH,
      desktopSidebarCollapsed: false,
      desktopRightPanelOpen: true,
      narrowRightDrawerOpen: false,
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

test("resolveRightSidebarPushTravel prefers measured width and falls back to phone viewport width in sheet mode", () => {
  expect(
    resolveRightSidebarPushTravel({
      measuredWidth: 412,
      sheet: true,
      viewportWidth: 412,
      panelWidth: 292,
    }),
  ).toBe(412);

  expect(
    resolveRightSidebarPushTravel({
      measuredWidth: 0,
      sheet: true,
      viewportWidth: 412,
      panelWidth: 292,
    }),
  ).toBe(412);

  expect(
    resolveRightSidebarPushTravel({
      measuredWidth: 320,
      sheet: false,
      viewportWidth: 840,
      panelWidth: 292,
    }),
  ).toBe(320);

  expect(
    resolveRightSidebarPushTravel({
      measuredWidth: 360,
      sheet: false,
      viewportWidth: 1280,
      panelWidth: 292,
    }),
  ).toBe(360);

  expect(
    resolveRightSidebarPushTravel({
      measuredWidth: 0,
      sheet: false,
      viewportWidth: 1280,
      panelWidth: 292,
    }),
  ).toBe(292);
});
