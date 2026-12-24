import { paneLimits, paneWidth } from "../app/pane-width";
import { NEXT_RIGHT_RAIL_AUTO_COLLAPSE_WIDTH } from "./next-responsive";

// design-value: collapsed Colorful left rail width without window controls
const collapsedOuterSidebarWidth = 56;
// design-value: minimum main/settings canvas width preserved beside the outer left sidebar on tablet viewports
const outerMinCanvasWidth = 420;
// design-value: minimum detail pane width preserved beside Plugins, Skills, and Pending list rails
const innerMinDetailWidth = 360;
// design-value: minimum Pending container width for side-by-side list + preview before stacking on narrow tablets
export const NEXT_INBOX_SPLIT_MIN_WIDTH = 620;
// design-value: compact minimum width for Automations RuleReportView timestamp rail on tight tablets
const automationsTabletMinWidth = 180;
// design-value: maximum width for Automations RuleReportView compact timestamp rail
const automationsRailMaxWidth = 340;
// design-value: minimum editorial reading column width beside the Automations run rail on desktop
const automationsDesktopMinEditorial = 440;
// design-value: minimum editorial reading column width beside the Automations run rail on tablet
const automationsTabletMinEditorial = 300;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export interface SidebarWidthLimits {
  min: number;
  max: number;
}

/** Allowed outer left-sidebar width range for `viewportWidth`, preserving room for the main/settings canvas. */
export function nextOuterSidebarLimits(
  viewportWidth: number,
): SidebarWidthLimits {
  const { min, max } = paneLimits.sidebar;
  const clampedMax = Math.max(
    min,
    Math.min(max, Math.round(viewportWidth - outerMinCanvasWidth)),
  );
  return { min, max: clampedMax };
}

/** Effective outer left-sidebar width shared by `NextSidebar`, `SettingsNav`, skeleton, and host switcher. */
export function nextOuterSidebarWidth(viewportWidth: number): number {
  const { min, max } = nextOuterSidebarLimits(viewportWidth);
  return clamp(paneWidth("sidebar"), min, max);
}

/** Conservative available inner-page width before the first `onLayout` measurement arrives. */
export function fallbackInnerAvailableWidth(
  viewportWidth: number,
  outerCollapsed = false,
): number {
  const outer = outerCollapsed
    ? collapsedOuterSidebarWidth
    : nextOuterSidebarWidth(viewportWidth);
  return Math.max(0, viewportWidth - outer);
}

/** Allowed inner list-rail width range for Plugins, Skills, and Pending views. */
export function nextInnerRailLimits(
  availableWidth: number,
): SidebarWidthLimits {
  const { min, max } = paneLimits.sidebar;
  const clampedMax = Math.max(
    min,
    Math.min(max, Math.round(availableWidth - innerMinDetailWidth)),
  );
  return { min, max: clampedMax };
}

/** Effective inner list-rail width inheriting `eta.sidebar.width` with per-container clamping. */
export function nextInnerRailWidth(availableWidth: number): number {
  const { min, max } = nextInnerRailLimits(availableWidth);
  return clamp(paneWidth("sidebar"), min, max);
}

/** Allowed Automations `RuleReportView` run-history rail bounds and whether dragging is meaningful. */
export function nextAutomationsRailLimits(
  availableWidth: number,
  viewportWidth: number,
): SidebarWidthLimits & { draggable: boolean } {
  const minEditorial =
    viewportWidth < NEXT_RIGHT_RAIL_AUTO_COLLAPSE_WIDTH
      ? automationsTabletMinEditorial
      : automationsDesktopMinEditorial;
  const room = Math.round(availableWidth - minEditorial);
  const baseMin = paneLimits.sidebar.min;
  if (room >= baseMin) {
    const max = Math.max(baseMin, Math.min(automationsRailMaxWidth, room));
    return { min: baseMin, max, draggable: max > baseMin };
  }
  const max = Math.max(
    automationsTabletMinWidth,
    Math.min(baseMin, Math.max(automationsTabletMinWidth, room)),
  );
  return { min: automationsTabletMinWidth, max, draggable: false };
}

/** Effective Automations run-history rail width inheriting `eta.sidebar.width` with safe bounds. */
export function nextAutomationsRailWidth(
  availableWidth: number,
  viewportWidth: number,
): number {
  const { min, max } = nextAutomationsRailLimits(availableWidth, viewportWidth);
  return clamp(paneWidth("sidebar"), min, max);
}
