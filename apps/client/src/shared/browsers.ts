import type { BrowserInfo, BrowserMenuPopup } from "./system-browsers";
import { openUrl, platform, signal, Storage } from "nsh";
import { uiText } from "../i18n";
import {
  listSystemBrowsers,
  openUrlWithBrowser,
  popupBrowserMenu,
} from "./system-browsers";

export type { BrowserInfo };

export const SYSTEM_BROWSER_ID = "system";
export const PREFERRED_BROWSER_STORAGE_KEY = "eta.preferredBrowser";

const FALLBACK_ERROR_CODES = new Set([
  "ERR_NSH_BROWSERS_NOT_INSTALLED",
  "ERR_NSH_BROWSERS_UNKNOWN_ID",
  "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM",
]);

export interface BrowserPreferenceStorage {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
}

export interface BrowserModifiers {
  platform?: boolean;
  control?: boolean;
  shift?: boolean;
  alt?: boolean;
}

export interface OpenExternalLinkOptions {
  /** Override the saved preferred browser for this open without persisting. */
  browserId?: string;
  /** Override `platform.os` (for tests). */
  os?: string;
  /** Override `nsh-browsers` `openUrlWith` (for tests). */
  openWith?: (url: string, id: string) => void;
  /** Override `nsh` `openUrl` (for tests). */
  openDefault?: (url: string) => Promise<{ opened: boolean }>;
}

function isNativeDesktop(os: string = platform.os): boolean {
  return os === "macos" || os === "windows" || os === "linux";
}

export function createPreferredBrowser(
  storage: BrowserPreferenceStorage = Storage,
) {
  const value = signal<string>(SYSTEM_BROWSER_ID);
  let changed = false;

  void storage
    .getItem(PREFERRED_BROWSER_STORAGE_KEY)
    .then((stored) => {
      if (!changed && stored && stored.trim()) {
        value.set(stored.trim());
      }
    })
    .catch(() => {});

  return {
    id: () => value(),
    set(next: string) {
      changed = true;
      const normalized = next.trim() || SYSTEM_BROWSER_ID;
      value.set(normalized);
      void storage
        .setItem(PREFERRED_BROWSER_STORAGE_KEY, normalized)
        .catch(() => {});
    },
  };
}

const defaultBrowserPreference = createPreferredBrowser();

export function preferredBrowser(): string {
  return defaultBrowserPreference.id();
}

export function setPreferredBrowser(id: string): void {
  defaultBrowserPreference.set(id);
}

/**
 * Lists installed desktop browsers via `nsh-browsers`.
 * Returns an empty array on non-desktop platforms or when discovery fails.
 */
export function listInstalledBrowsers(deps?: {
  os?: string;
  list?: () => BrowserInfo[];
}): BrowserInfo[] {
  const os = deps?.os ?? platform.os;
  if (!isNativeDesktop(os)) return [];
  try {
    const items = (deps?.list ?? listSystemBrowsers)();
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

function browserFamilyKey(id: string): string {
  const idx = id.indexOf("-");
  return idx === -1 ? id : id.slice(0, idx);
}

/**
 * True when multiple channels of the same browser family are present in `browsers`.
 */
function hasMultipleBrowserChannels(
  browser: BrowserInfo,
  browsers: readonly BrowserInfo[],
): boolean {
  const family = browserFamilyKey(browser.id);
  let count = 0;
  for (const item of browsers) {
    if (browserFamilyKey(item.id) === family) {
      count += 1;
      if (count > 1) return true;
    }
  }
  return false;
}

/**
 * Formats a browser's display label, appending its channel when multiple
 * channels of the same browser family are installed and the name does not
 * already include it.
 */
export function formatBrowserName(
  browser: BrowserInfo,
  browsers: readonly BrowserInfo[],
): string {
  if (!hasMultipleBrowserChannels(browser, browsers)) return browser.name;
  const channel = browser.channel.trim();
  if (!channel || channel === "default") return browser.name;
  if (browser.name.toLowerCase().includes(channel.toLowerCase())) {
    return browser.name;
  }
  return `${browser.name} (${channel})`;
}

/**
 * Opens an external URL using the selected (or saved preferred) browser on
 * native desktop, falling back gracefully to `nsh`'s `openUrl` on `"system"`,
 * non-desktop platforms, or when `nsh-browsers` reports an unknown/uninstalled
 * browser or unsupported platform.
 */
export async function openExternalLink(
  url: string,
  opts?: OpenExternalLinkOptions,
): Promise<{ opened: boolean }> {
  const os = opts?.os ?? platform.os;
  const targetId = opts?.browserId ?? preferredBrowser();
  const openWith = opts?.openWith ?? openUrlWithBrowser;
  const openDefault = opts?.openDefault ?? openUrl;

  if (
    isNativeDesktop(os) &&
    targetId &&
    targetId !== SYSTEM_BROWSER_ID &&
    /^(?:https?|mailto):/i.test(url)
  ) {
    try {
      openWith(url, targetId);
      return { opened: true };
    } catch (error) {
      const code =
        error && typeof error === "object" && "code" in error
          ? String((error as { code?: unknown }).code)
          : "";
      if (!FALLBACK_ERROR_CODES.has(code)) {
        throw error;
      }
    }
  }

  return await openDefault(url);
}

/**
 * Returns true when the user held the one-off browser picker shortcut
 * (`Option + Click` on macOS, `Alt + Click` or `Ctrl + Shift + Click` on Windows/Linux).
 */
export function isBrowserPickerModifier(
  modifiers?: BrowserModifiers | null,
  os: string = platform.os,
): boolean {
  if (!modifiers || !isNativeDesktop(os)) return false;
  if (modifiers.alt && !modifiers.shift) return true;
  if (os === "macos") return false;
  return Boolean(
    !modifiers.alt &&
      modifiers.shift &&
      (modifiers.control || modifiers.platform),
  );
}

export interface BrowserPickerEvent {
  modifiers?: BrowserModifiers | null;
  pagePosition?: { x: number; y: number };
}

/**
 * Opens `url` with the saved browser, or—when the user holds `Option` (macOS)
 * or `Alt` / `Ctrl + Shift` (Windows/Linux) on desktop and at least one browser
 * is installed—pops up a lightweight one-off browser picker without altering
 * the saved preference.
 */
export async function openLinkOrPickBrowser(
  url: string,
  event?: BrowserPickerEvent,
  opts?: OpenExternalLinkOptions & {
    list?: () => BrowserInfo[];
    popup?: BrowserMenuPopup;
  },
): Promise<{ opened: boolean }> {
  const os = opts?.os ?? platform.os;
  if (
    isNativeDesktop(os) &&
    isBrowserPickerModifier(event?.modifiers, os) &&
    /^(?:https?|mailto):/i.test(url)
  ) {
    const browsers = listInstalledBrowsers({ os, list: opts?.list });
    if (browsers.length > 0) {
      const current = preferredBrowser();
      const defaultLabel = uiText("browserDefaultBadge");
      const items = [
        {
          label: uiText("browserSystemDefault"),
          checked: current === SYSTEM_BROWSER_ID,
          onSelect: () => {
            void openExternalLink(url, {
              ...opts,
              browserId: SYSTEM_BROWSER_ID,
            });
          },
        },
        { type: "separator" as const },
        ...browsers.map((browser) => {
          const name = formatBrowserName(browser, browsers);
          const label = browser.isDefault ? `${name} · ${defaultLabel}` : name;
          return {
            label,
            checked: current === browser.id,
            onSelect: () => {
              void openExternalLink(url, { ...opts, browserId: browser.id });
            },
          };
        }),
      ];
      const popup = opts?.popup ?? popupBrowserMenu;
      await popup(items, event?.pagePosition);
      return { opened: true };
    }
  }
  return await openExternalLink(url, opts);
}
