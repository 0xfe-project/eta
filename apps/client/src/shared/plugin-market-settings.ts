import type { MarketSettings } from "@eta/client-contracts";
import type { Signal } from "nsh";
import type { Submit } from "../api/use-submit";
import type { EmptyStatus } from "./pending";
import { cleanup, computed, effect, signal, untracked } from "nsh";
import { pluginsApi } from "../api/domains/plugins";
import { useSubmit } from "../api/use-submit";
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
      adopt(result);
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
      if (alive) adopt(refreshed);
    } catch {
      // Key state is already updated; ignore follow-up list refresh failures.
    }
  }

  /** `pendingAction` is the lock of every change below, so the submits themselves take none. */
  const open = { errorPolicy: "inline", lock: "open" } as const;
  const adding = useSubmit(pluginsApi.mutations.marketAddSource, open);
  const toggling = useSubmit(pluginsApi.mutations.marketSetSourceEnabled, open);
  const removing = useSubmit(pluginsApi.mutations.marketRemoveSource, open);
  const settingKey = useSubmit(pluginsApi.mutations.composioSetKey, open);
  const clearingKey = useSubmit(pluginsApi.mutations.composioClearKey, open);
  const settingProxy = useSubmit(pluginsApi.mutations.marketSetProxy, open);
  const dropping = useSubmit(pluginsApi.mutations.marketClearCache, open);

  const failures: Record<MarketNoticeScope, Signal<string>> = {
    source: sourceError,
    key: keyError,
    proxy: proxyError,
    cache: cacheError,
  };

  /** One change at a time. `done` runs only while the page is still there. */
  async function change<TData, TVariables>(
    action: NonNullable<MarketPendingAction>,
    scope: MarketNoticeScope,
    submit: Submit<TData, TVariables, never>,
    vars: TVariables,
    done: (data: TData) => void | Promise<void>,
  ): Promise<boolean> {
    if (pendingAction() !== null) return false;
    pendingAction.set(action);
    const failure = failures[scope];
    failure.set("");
    clearNoticeFor(scope);
    let answer: { data: TData } | undefined;
    try {
      await submit.run(vars, {
        onSuccess: (data) => {
          answer = { data };
        },
        onError: (cause) => {
          if (alive) failure.set(problemText(cause));
        },
      });
      if (!answer || !alive) return false;
      await done(answer.data);
      return alive;
    } finally {
      if (alive) pendingAction.set(null);
    }
  }

  function adopt(result: MarketSettings) {
    const wasDirty = settings() !== undefined && proxyDirty();
    settings.set(result);
    if (!wasDirty) {
      proxyDraft.set(result.proxy);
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
    const cleanName = (override?.name ?? sourceName()).trim();
    return change(
      "add",
      "source",
      adding,
      { url: cleanUrl, name: cleanName },
      (result) => {
        adopt(result);
        sourceName.set("");
        sourceUrl.set("");
        clearClientMarketCache(host);
        showNotice("source", uiText("pluginsSourceAdded"));
      },
    );
  }

  function toggleSource(url: string, enabled: boolean): Promise<boolean> {
    return change(
      `toggle:${url}`,
      "source",
      toggling,
      { url, enabled },
      (result) => {
        adopt(result);
        clearClientMarketCache(host);
      },
    );
  }

  function removeSource(url: string): Promise<boolean> {
    return change(`remove:${url}`, "source", removing, { url }, (result) => {
      adopt(result);
      clearClientMarketCache(host);
      showNotice("source", uiText("pluginsSourceRemoved"));
    });
  }

  async function keyChanged(result: { hasKey: boolean }, saidSo: string) {
    hasKey.set(result.hasKey);
    keyDraft.set("");
    clearClientMarketCache(host);
    await refreshSettingsAfterKeyChange();
    if (alive) showNotice("key", saidSo);
  }

  async function saveComposioKey(override?: string): Promise<boolean> {
    const clean = (override ?? keyDraft()).trim();
    if (!clean) {
      keyError.set(uiText("composioKeyEmpty"));
      return false;
    }
    return change("keySave", "key", settingKey, { key: clean }, (result) =>
      keyChanged(result, uiText("composioKeySaved")),
    );
  }

  function clearComposioKey(): Promise<boolean> {
    return change("keyClear", "key", clearingKey, {}, (result) =>
      keyChanged(result, uiText("composioKeyCleared")),
    );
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
    try {
      return await change(
        "proxySave",
        "proxy",
        settingProxy,
        { proxy: clean },
        (result) => {
          settings.set(result);
          proxyDraft.set(result.proxy);
          clearClientMarketCache(host);
          showNotice(
            "proxy",
            result.proxy === ""
              ? uiText("pluginsProxyCleared")
              : uiText("pluginsProxySaved"),
          );
        },
      );
    } finally {
      if (alive) clearingProxy.set(false);
    }
  }

  function clearProxy(): Promise<boolean> {
    return saveProxy("", { clearing: true });
  }

  async function clearCache(): Promise<boolean> {
    if (!host.can("plugins.marketClearCache")) return false;
    return change("clearCache", "cache", dropping, {}, () => {
      clearClientMarketCache(host);
      showNotice("cache", uiText("marketCacheCleared"));
    });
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
