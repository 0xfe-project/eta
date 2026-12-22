import type { ActionName, TabRef, TuiState } from "../../config/types";
import type { LayerHandle, NoticeTone, View } from "../../extensions/types";
import type { TabsState } from "./tabs";
import { createStore } from "zustand/vanilla";
import { closeTab, goToTab, openTab, restoreTabs, stepTab } from "./tabs";

interface Layer {
  id: number;
  handle: LayerHandle;
  view: View;
}

export interface Binding {
  id: number;
  action: ActionName;
  handler: () => void;
}

/** What `openLayer` hands back for a shell that is gone: there is no layer to close. */
const NO_LAYER: LayerHandle = { close: () => {} };

export interface Notice {
  id: number;
  text: string;
  tone: NoticeTone;
}

export interface SessionState extends TabsState {
  /** Bottom first; the last one is on top and receives the keys. */
  layers: Layer[];
  bindings: Binding[];
  notice: Notice | undefined;
  /** The shell the layers belong to; undefined while there is none. */
  shell: number | undefined;
}

/** How long a notice stays, by tone. */
const NOTICE_MS: Record<NoticeTone, number> = {
  info: 5_000,
  warning: 8_000,
  error: 8_000,
};

/**
 * What the running interface holds beyond the connection: the tabs, the layers and the notice.
 * It outlives the screens, so the tabs survive the shell being replaced by another phase's screen.
 *
 * Layers belong to one shell. `followShell` names the wire the current shell is for; a different
 * wire (or none) ends that shell and closes its layers, and `openLayer` for a shell that has ended
 * opens nothing.
 */
export function createSession(saved: TuiState) {
  const store = createStore<SessionState>(() => ({
    ...restoreTabs(saved),
    layers: [],
    bindings: [],
    notice: undefined,
    shell: undefined,
  }));
  let nextId = 1;
  let shellWire: object | undefined;
  const tabViews = new Map<string, View>();
  const keyOf = (tab: TabRef) => JSON.stringify([tab.kind, tab.id]);
  const activeKey = ({ tabs, activeTab }: TabsState) => {
    const tab = activeTab === undefined ? undefined : tabs[activeTab];
    return tab && keyOf(tab);
  };
  const disposeAll = (views: readonly View[]) => {
    const failures: unknown[] = [];
    for (const view of views) {
      try {
        view.dispose();
      } catch (failure) {
        failures.push(failure);
      }
    }
    if (failures.length > 0) throw failures[0];
  };
  const setTabs = (change: (state: TabsState) => TabsState) => {
    const state = store.getState();
    const next = change(state);
    if (next.tabs === state.tabs && next.activeTab === state.activeTab) return;
    const existing = [...tabViews];
    store.setState({ tabs: next.tabs, activeTab: next.activeTab });
    const before = activeKey(state);
    const after = activeKey(next);
    const open = new Set(next.tabs.map(keyOf));
    const closed: View[] = [];
    for (const [key, view] of existing) {
      if (!open.has(key)) {
        tabViews.delete(key);
        closed.push(view);
      } else if (before !== after && (key === before || key === after))
        view.setVisible?.(key === after);
    }
    disposeAll(closed);
  };

  return {
    store,
    openTab: (tab: TabRef) => setTabs((s) => openTab(s, tab)),
    closeTab: (tab: TabRef) => setTabs((s) => closeTab(s, tab)),
    closeActiveTab: () =>
      setTabs((s) => {
        const active =
          s.activeTab === undefined ? undefined : s.tabs[s.activeTab];
        return active ? closeTab(s, active) : s;
      }),
    stepTab: (step: 1 | -1) => setTabs((s) => stepTab(s, step)),
    goToTab: (index: number) => setTabs((s) => goToTab(s, index)),

    /**
     * Starts a new shell when `wire` is not the one the current shell is for, closing every layer;
     * undefined ends the shell. Nothing changes for the same wire.
     */
    followShell: (wire: object | undefined) => {
      if (wire === shellWire) return;
      shellWire = wire;
      const views = [
        ...store
          .getState()
          .layers.map((layer) => layer.view)
          .reverse(),
        ...tabViews.values(),
      ];
      tabViews.clear();
      store.setState({
        layers: [],
        bindings: [],
        shell: wire === undefined ? undefined : nextId++,
      });
      disposeAll(views);
    },

    openLayer: (
      shell: number,
      create: (handle: LayerHandle) => View,
    ): LayerHandle => {
      if (shell !== store.getState().shell) return NO_LAYER;
      const id = nextId++;
      let closed = false;
      const handle: LayerHandle = {
        close: () => {
          closed = true;
          const layer = store.getState().layers.find((l) => l.id === id);
          if (layer === undefined) return;
          store.setState((s) => ({
            layers: s.layers.filter((l) => l.id !== id),
          }));
          layer.view.dispose();
        },
      };
      const view = create(handle);
      if (closed || shell !== store.getState().shell) view.dispose();
      else
        store.setState((s) => ({
          layers: [...s.layers, { id, handle, view }],
        }));
      return handle;
    },

    tabView: (tab: TabRef, create: () => View): View => {
      const key = keyOf(tab);
      let view = tabViews.get(key);
      if (view === undefined) {
        view = create();
        tabViews.set(key, view);
      }
      return view;
    },

    bindAction: (
      shell: number,
      action: ActionName,
      handler: () => void,
    ): (() => void) => {
      if (shell !== store.getState().shell) return () => {};
      const id = nextId++;
      store.setState((s) => ({
        bindings: [...s.bindings, { id, action, handler }],
      }));
      return () =>
        store.setState((s) => ({
          bindings: s.bindings.filter((b) => b.id !== id),
        }));
    },

    notify: (text: string, tone: NoticeTone = "info") => {
      const id = nextId++;
      store.setState({ notice: { id, text, tone } });
      setTimeout(() => {
        if (store.getState().notice?.id === id)
          store.setState({ notice: undefined });
      }, NOTICE_MS[tone]);
    },
  };
}

export type Session = ReturnType<typeof createSession>;
