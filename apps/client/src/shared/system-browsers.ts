import type { BrowserInfo } from "nsh-browsers";
import { listBrowsers, openUrlWith } from "nsh-browsers";
import { Menu } from "nsh/desktop";

/**
 * Desktop browser discovery, launching, and one-off picker popup.
 * HarmonyOS packaging replaces this file: that target has neither
 * `nsh-browsers` nor `nsh/desktop`.
 */
export type { BrowserInfo };
export type BrowserMenuPopup = typeof Menu.popup;

export function listSystemBrowsers(): BrowserInfo[] {
  return listBrowsers();
}

export function openUrlWithBrowser(url: string, id: string): void {
  openUrlWith(url, id);
}

export const popupBrowserMenu: BrowserMenuPopup = (...args) =>
  Menu.popup(...args);
