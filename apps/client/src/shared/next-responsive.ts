/**
 * Responsive layout solver for Next UI across desktop, tablet, and phone viewports (`SHELL-01`, `SHELL-02`).
 * Avoids mounting/unmounting Next UI on `<1200px` window resize by collapsing the right rail (`<1200px`)
 * into a drawer/sheet while keeping the left sidebar expanded by default on tablet and unfolded foldable
 * widths (`600px–1079px`, collapsible via toggle or Android Back).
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
  narrowSidebarExpanded?: boolean;
  narrowRightDrawerOpen: boolean;
}): NextResponsiveLayout {
  const phone = params.width < NEXT_PHONE_WIDTH;
  const narrowRightRail = params.width < NEXT_RIGHT_RAIL_AUTO_COLLAPSE_WIDTH;
  const narrowLeftSidebar =
    !phone && params.width < NEXT_LEFT_SIDEBAR_AUTO_COLLAPSE_WIDTH;
  const narrowSidebarExpanded = params.narrowSidebarExpanded ?? true;
  const sidebarCollapsed = phone
    ? true
    : narrowLeftSidebar
      ? !narrowSidebarExpanded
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
