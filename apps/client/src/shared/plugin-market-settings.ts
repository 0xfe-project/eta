import type { MarketSettings } from "@eta/client-contracts";
import type { EmptyStatus } from "./pending";
import { cleanup, computed, effect, signal, untracked } from "nsh";
import { uiText } from "../i18n";
import { useHost } from "../services/host";
import { problemText } from "../services/problem-text";
import { clearClientMarketCache } from "./market-cache";
import {
  validateMarketProxyUrl,
  validateMarketSourceUrl,
} from "./settings-builders";

export type MarketLoadStatus = "loading" | "ready" | "error";

export type MarketPendingAction =
  | `toggle:${string}`
  | `remove:${string}`
  | "add"
  | "keySave"
  | "keyClear"
  | "proxySave"
  | "clearCache"
  | null;

export type MarketNoticeScope = "source" | "key" | "proxy" | "cache";

export interface MarketNotice {
  scope: MarketNoticeScope;
  text: string;
}

const NOTICE_MS = 3500;

/**
 * Shared controller for Settings → Plugins (used by both Next UI and Legacy UI).
 * Manages market sources, Composio API key state, GitHub proxy, and market cache invalidation.
 */
export function usePluginMarketSettings() {
  const host = useHost();

  const settings = signal<MarketSettings | undefined>(undefined);
  const loadStatus = signal<MarketLoadStatus>("loading");
  const loadError = signal("");
  const retrying = signal(false);

  /** Unknown (`undefined`) until `plugins.composioStatus` answers or a key mutation runs. */
  const hasKey = signal<boolean | undefined>(undefined);
  const pendingAction = signal<MarketPendingAction>(null);
  const clearingProxy = signal(false);

  const sourceName = signal("");
  const sourceUrl = signal("");
  const keyDraft = signal("");
  const proxyDraft = signal("");

  const sourceError = signal("");
  const keyError = signal("");
  const proxyError = signal("");
  const cacheError = signal("");
  const notice = signal<MarketNotice | undefined>(undefined);

  let alive = true;
  let loadSeq = 0;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;

  function clearNoticeTimer() {
    if (noticeTimer !== undefined) {
      clearTimeout(noticeTimer);
      noticeTimer = undefined;
    }
  }

  function clearNoticeFor(scope: MarketNoticeScope) {
    if (notice()?.scope === scope) {
      clearNoticeTimer();
      notice.set(undefined);
    }
  }

  function showNotice(scope: MarketNoticeScope, text: string) {
    clearNoticeTimer();
    notice.set({ scope, text });
    noticeTimer = setTimeout(() => {
      noticeTimer = undefined;
      if (alive) notice.set(undefined);
    }, NOTICE_MS);
  }

  cleanup(() => {
    alive = false;
    clearNoticeTimer();
  });

  const sources = () => settings()?.sources ?? [];
  const hasComposio = () => sources().some((s) => s.kind === "composio");
  const savedProxy = () => settings()?.proxy ?? "";
  const proxyDirty = () => proxyDraft().trim() !== savedProxy().trim();
  const isBusy = () => pendingAction() !== null;
  const canClearCache = () => host.can("plugins.marketClearCache");
  const emptyStatus = (): EmptyStatus => {
    const s = loadStatus();
    return s === "ready" ? "empty" : s;
  };
  const noticeFor = (scope: MarketNoticeScope): string => {
    const current = notice();
    return current?.scope === scope ? current.text : "";
  };

  async function readComposioKey(seq: number) {
    try {
      const res = await host.call<{ hasKey: boolean }>(
        "plugins",
        "composioStatus",
        {},
      );
      if (alive && seq === loadSeq && hasKey() === undefined) {
        hasKey.set(res.hasKey);
      }
    } catch {
      // Optional on hosts without composioStatus.
    }
  }

  async function loadSettings(options?: { retry?: boolean }): Promise<boolean> {
    const retry = Boolean(options?.retry);
    if (retry && retrying()) return false;
    const seq = ++loadSeq;
    loadError.set("");
    if (retry) {
      retrying.set(true);
    } else if (!settings()) {
      loadStatus.set("loading");
    }
    try {
      const result = await host.call<MarketSettings>(
        "plugins",
        "marketSettings",
        {},
      );
      if (!alive || seq !== loadSeq) return false;
      const wasDirty = settings() !== undefined && proxyDirty();
      settings.set(result);
      if (!wasDirty) {
        proxyDraft.set(result.proxy);
      }
      loadStatus.set("ready");
      if (result.sources.some((s) => s.kind === "composio")) {
        void readComposioKey(seq);
      }
      return true;
    } catch (cause) {
      if (!alive || seq !== loadSeq) return false;
      loadError.set(problemText(cause));
      if (!settings()) {
        loadStatus.set("error");
      }
      return false;
    } finally {
      if (alive && seq === loadSeq) {
        retrying.set(false);
      }
    }
  }

  const isOpen = computed(() => host.state().status === "open");
  let lastWire: unknown = Symbol("init");
  let wasOpen = false;

  effect(() => {
    const wire = host.subscriptionWire();
    const open = isOpen();
    untracked(() => {
      if (wire !== lastWire) {
        lastWire = wire;
        wasOpen = open;
        loadSeq++;
        hasKey.set(undefined);
        settings.set(undefined);
        proxyDraft.set("");
        loadError.set("");
        retrying.set(false);
        if (open) {
          void loadSettings();
        } else {
          loadStatus.set("loading");
        }
        return;
      }
      if (open && !wasOpen) {
        wasOpen = true;
        void loadSettings();
      } else if (!open) {
        wasOpen = false;
      }
    });
  });

  function reload(): Promise<boolean> {
    return loadSettings({ retry: loadStatus() === "error" });
  }

  function setSourceName(value: string) {
    sourceName.set(value);
  }

  function setSourceUrl(value: string) {
    sourceUrl.set(value);
    sourceError.set("");
    clearNoticeFor("source");
  }

  function setKeyDraft(value: string) {
    keyDraft.set(value);
    keyError.set("");
    clearNoticeFor("key");
  }

  function setProxyDraft(value: string) {
    proxyDraft.set(value);
    proxyError.set("");
    clearNoticeFor("proxy");
  }

  async function refreshSettingsAfterKeyChange() {
    try {
      const refreshed = await host.call<MarketSettings>(
        "plugins",
        "marketSettings",
        {},
      );
      if (!alive) return;
      const wasDirty = settings() !== undefined && proxyDirty();
      settings.set(refreshed);
      if (!wasDirty) {
        proxyDraft.set(refreshed.proxy);
      }
    } catch {
      // Key state is already updated; ignore follow-up list refresh failures.
    }
  }

  async function addSource(override?: {
    name?: string;
    url?: string;
  }): Promise<boolean> {
    const cleanUrl = (override?.url ?? sourceUrl()).trim();
    const problem = validateMarketSourceUrl(
      cleanUrl,
      sources().map((s) => s.url),
    );
    if (problem === "invalid") {
      sourceError.set(uiText("pluginsSourceInvalid"));
      return false;
    }
    if (problem === "duplicate") {
      sourceError.set(uiText("pluginsSourceDuplicate"));
      return false;
    }
    if (pendingAction() !== null) return false;
    pendingAction.set("add");
    sourceError.set("");
    clearNoticeFor("source");
    try {
      const cleanName = (override?.name ?? sourceName()).trim();
      const result = await host.call<MarketSettings>(
        "plugins",
        "marketAddSource",
        { url: cleanUrl, name: cleanName },
      );
      if (!alive) return false;
      const wasDirty = settings() !== undefined && proxyDirty();
      settings.set(result);
      if (!wasDirty) {
        proxyDraft.set(result.proxy);
      }
      sourceName.set("");
      sourceUrl.set("");
      clearClientMarketCache(host);
      showNotice("source", uiText("pluginsSourceAdded"));
      return true;
    } catch (cause) {
      if (alive) sourceError.set(problemText(cause));
      return false;
    } finally {
      if (alive) pendingAction.set(null);
    }
  }

  async function toggleSource(url: string, enabled: boolean): Promise<boolean> {
    if (pendingAction() !== null) return false;
    pendingAction.set(`toggle:${url}`);
    sourceError.set("");
    clearNoticeFor("source");
    try {
      const result = await host.call<MarketSettings>(
        "plugins",
        "marketSetSourceEnabled",
        { url, enabled },
      );
      if (!alive) return false;
      const wasDirty = settings() !== undefined && proxyDirty();
      settings.set(result);
      if (!wasDirty) {
        proxyDraft.set(result.proxy);
      }
      clearClientMarketCache(host);
      return true;
    } catch (cause) {
      if (alive) sourceError.set(problemText(cause));
      return false;
    } finally {
      if (alive) pendingAction.set(null);
    }
  }

  async function removeSource(url: string): Promise<boolean> {
    if (pendingAction() !== null) return false;
    pendingAction.set(`remove:${url}`);
    sourceError.set("");
    clearNoticeFor("source");
    try {
      const result = await host.call<MarketSettings>(
        "plugins",
        "marketRemoveSource",
        { url },
      );
      if (!alive) return false;
      const wasDirty = settings() !== undefined && proxyDirty();
      settings.set(result);
      if (!wasDirty) {
        proxyDraft.set(result.proxy);
      }
      clearClientMarketCache(host);
      showNotice("source", uiText("pluginsSourceRemoved"));
      return true;
    } catch (cause) {
      if (alive) sourceError.set(problemText(cause));
      return false;
    } finally {
      if (alive) pendingAction.set(null);
    }
  }

  async function saveComposioKey(override?: string): Promise<boolean> {
    const clean = (override ?? keyDraft()).trim();
    if (!clean) {
      keyError.set(uiText("composioKeyEmpty"));
      return false;
    }
    if (pendingAction() !== null) return false;
    pendingAction.set("keySave");
    keyError.set("");
    clearNoticeFor("key");
    try {
      const res = await host.call<{ hasKey: boolean }>(
        "plugins",
        "composioSetKey",
        { key: clean },
      );
      if (!alive) return false;
      hasKey.set(res.hasKey);
      keyDraft.set("");
      clearClientMarketCache(host);
      await refreshSettingsAfterKeyChange();
      if (!alive) return false;
      showNotice("key", uiText("composioKeySaved"));
      return true;
    } catch (cause) {
      if (alive) keyError.set(problemText(cause));
      return false;
    } finally {
      if (alive) pendingAction.set(null);
    }
  }

  async function clearComposioKey(): Promise<boolean> {
    if (pendingAction() !== null) return false;
    pendingAction.set("keyClear");
    keyError.set("");
    clearNoticeFor("key");
    try {
      const res = await host.call<{ hasKey: boolean }>(
        "plugins",
        "composioClearKey",
        {},
      );
      if (!alive) return false;
      hasKey.set(res.hasKey);
      keyDraft.set("");
      clearClientMarketCache(host);
      await refreshSettingsAfterKeyChange();
      if (!alive) return false;
      showNotice("key", uiText("composioKeyCleared"));
      return true;
    } catch (cause) {
      if (alive) keyError.set(problemText(cause));
      return false;
    } finally {
      if (alive) pendingAction.set(null);
    }
  }

  async function saveProxy(
    override?: string,
    options?: { clearing?: boolean },
  ): Promise<boolean> {
    const clean = (override ?? proxyDraft()).trim();
    if (!validateMarketProxyUrl(clean)) {
      proxyError.set(uiText("pluginsProxyInvalid"));
      return false;
    }
    if (pendingAction() !== null) return false;
    clearingProxy.set(Boolean(options?.clearing));
    pendingAction.set("proxySave");
    proxyError.set("");
    clearNoticeFor("proxy");
    try {
      const result = await host.call<MarketSettings>(
        "plugins",
        "marketSetProxy",
        { proxy: clean },
      );
      if (!alive) return false;
      settings.set(result);
      proxyDraft.set(result.proxy);
      clearClientMarketCache(host);
      showNotice(
        "proxy",
        result.proxy === ""
          ? uiText("pluginsProxyCleared")
          : uiText("pluginsProxySaved"),
      );
      return true;
    } catch (cause) {
      if (alive) proxyError.set(problemText(cause));
      return false;
    } finally {
      if (alive) {
        clearingProxy.set(false);
        pendingAction.set(null);
      }
    }
  }

  function clearProxy(): Promise<boolean> {
    return saveProxy("", { clearing: true });
  }

  async function clearCache(): Promise<boolean> {
    if (pendingAction() !== null || !host.can("plugins.marketClearCache")) {
      return false;
    }
    pendingAction.set("clearCache");
    cacheError.set("");
    clearNoticeFor("cache");
    try {
      await host.call<{ cleared: number; icons: number }>(
        "plugins",
        "marketClearCache",
        {},
      );
      if (!alive) return false;
      clearClientMarketCache(host);
      showNotice("cache", uiText("marketCacheCleared"));
      return true;
    } catch (cause) {
      if (alive) cacheError.set(problemText(cause));
      return false;
    } finally {
      if (alive) pendingAction.set(null);
    }
  }

  return {
    settings,
    loadStatus,
    loadError,
    retrying,
    hasKey,
    pendingAction,
    clearingProxy,
    isBusy,
    sources,
    hasComposio,
    savedProxy,
    proxyDirty,
    canClearCache,
    sourceName,
    sourceUrl,
    keyDraft,
    proxyDraft,
    emptyStatus,
    noticeFor,
    sourceError,
    keyError,
    proxyError,
    cacheError,
    notice,
    reload,
    setSourceName,
    setSourceUrl,
    setKeyDraft,
    setProxyDraft,
    addSource,
    toggleSource,
    removeSource,
    saveComposioKey,
    clearComposioKey,
    saveProxy,
    clearProxy,
    clearCache,
  };
}
