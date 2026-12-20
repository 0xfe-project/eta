/**
 * Responsive layout solver for Next UI across desktop and narrow (`<1200px`) windows (`SHELL-01`, `SHELL-02`).
 * Avoids mounting/unmounting Next UI on `<1200px` window resize by gracefully collapsing the
 * right rail (`<1200px`) and left sidebar (`<1080px`) instead.
 */

export const NEXT_RIGHT_RAIL_AUTO_COLLAPSE_WIDTH = 1200;
export const NEXT_LEFT_SIDEBAR_AUTO_COLLAPSE_WIDTH = 1080;
export const NEXT_DESKTOP_WIDTH = 1024;
export const NEXT_PHONE_WIDTH = 600;

export interface NextResponsiveLayout {
  phone: boolean;
  narrowRightRail: boolean;
  narrowLeftSidebar: boolean;
  sidebarCollapsed: boolean;
  rightSidebarInline: boolean;
  rightSidebarDrawer: boolean;
  rightSidebarVisible: boolean;
}

/** Computes effective left sidebar and right chat-rail visibility from viewport width and user overrides. */
export function resolveNextResponsiveLayout(params: {
  width: number;
  desktopSidebarCollapsed: boolean;
  desktopRightPanelOpen: boolean;
  narrowSidebarExpanded: boolean;
  narrowRightDrawerOpen: boolean;
}): NextResponsiveLayout {
  const phone = params.width < NEXT_PHONE_WIDTH;
  const narrowRightRail = params.width < NEXT_RIGHT_RAIL_AUTO_COLLAPSE_WIDTH;
  const narrowLeftSidebar =
    params.width < NEXT_LEFT_SIDEBAR_AUTO_COLLAPSE_WIDTH;
  const sidebarCollapsed = phone
    ? true
    : narrowLeftSidebar
      ? !params.narrowSidebarExpanded
      : params.desktopSidebarCollapsed;
  const rightSidebarInline =
    !phone && !narrowRightRail && params.desktopRightPanelOpen;
  const rightSidebarDrawer =
    (phone || narrowRightRail) && params.narrowRightDrawerOpen;
  const rightSidebarVisible = rightSidebarInline || rightSidebarDrawer;
  return {
    phone,
    narrowRightRail,
    narrowLeftSidebar,
    sidebarCollapsed,
    rightSidebarInline,
    rightSidebarDrawer,
    rightSidebarVisible,
  };
}
