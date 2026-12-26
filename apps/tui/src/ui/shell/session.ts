import type { ActionName, TabRef, TuiState } from "../../config/types";
import type { LayerHandle, NoticeTone, View } from "../../extensions/types";
import type { Subject } from "./above-input";
import type { TabsState } from "./tabs";
import { createStore } from "zustand/vanilla";
import { createAboveInput, subjectKey } from "./above-input";
import {
  closeTab,
  goToTab,
  openTab,
  restoreTabs,
  stepTab,
  viewed,
} from "./tabs";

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
  keyHint?: true;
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
export function createSession(
  saved: TuiState,
  elsewhere: (about: TabRef, text: string) => string = (_, text) => text,
) {
  const restored = restoreTabs(saved);
  const store = createStore<SessionState>(() => ({
    ...restored,
    recent: viewed(saved.recent ?? [], restored) ?? saved.recent ?? [],
    layers: [],
    bindings: [],
    notice: undefined,
    shell: undefined,
  }));
  let nextId = 1;
  const aboveInput = createAboveInput();
  const front = (): Subject => {
    const { tabs, activeTab } = store.getState();
    return activeTab === undefined ? undefined : tabs[activeTab];
  };
  const passingNotice = (text: string, tone: NoticeTone, keyHint?: true) => {
    const id = nextId++;
    store.setState({ notice: { id, text, tone, ...(keyHint && { keyHint }) } });
    setTimeout(() => {
      if (store.getState().notice?.id === id)
        store.setState({ notice: undefined });
    }, NOTICE_MS[tone]);
  };
  const fail = (text: string, about: Subject) => {
    const { tabs, layers } = store.getState();
    const open =
      about !== undefined &&
      tabs.some((tab) => subjectKey(tab) === subjectKey(about));
    if (!open) {
      const told = about === undefined ? text : elsewhere(about, text);
      aboveInput.fail(told, front(), layers.at(-1)?.id);
      return;
    }
    aboveInput.fail(text, about);
    if (subjectKey(about) !== subjectKey(front()))
      passingNotice(elsewhere(about, text), "error");
  };
  let shellWire: object | undefined;
  const tabViews = new Map<string, View>();
  const activeKey = ({ tabs, activeTab }: TabsState) => {
    const tab = activeTab === undefined ? undefined : tabs[activeTab];
    return tab && subjectKey(tab);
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
    const recent = viewed(state.recent ?? [], next);
    store.setState({
      tabs: next.tabs,
      activeTab: next.activeTab,
      ...(recent === undefined ? {} : { recent }),
    });
    const before = activeKey(state);
    const after = activeKey(next);
    const open = new Set(next.tabs.map(subjectKey));
    const closed: View[] = [];
    for (const [key, view] of existing) {
      if (!open.has(key)) {
        tabViews.delete(key);
        closed.push(view);
      } else if (before !== after && (key === before || key === after))
        view.setVisible?.(key === after);
    }
    for (const tab of state.tabs)
      if (!open.has(subjectKey(tab))) aboveInput.dismiss(tab);
    disposeAll(closed);
  };

  return {
    store,
    aboveInput,
    front,
    openTab: (tab: TabRef) => setTabs((s) => openTab(s, tab)),
    closeTab: (tab: TabRef) => setTabs((s) => closeTab(s, tab)),
    closeActiveTab: () =>
      setTabs((s) => {
        const active =
          s.activeTab === undefined ? undefined : s.tabs[s.activeTab];
        return active ? closeTab(s, active) : s;
      }),
    watchTabs: (listener: () => void) =>
      store.subscribe((state, previous) => {
        if (
          state.tabs !== previous.tabs ||
          state.activeTab !== previous.activeTab
        )
          listener();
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
      const layerIds = store.getState().layers.map((layer) => layer.id);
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
      for (const id of layerIds) aboveInput.layerClosed(id);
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
          aboveInput.layerClosed(id);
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
      const key = subjectKey(tab);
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

    dismissNotice: () => {
      if (store.getState().notice !== undefined)
        store.setState({ notice: undefined });
    },

    notify: (text: string, tone: NoticeTone = "info", about?: TabRef) => {
      if (tone === "error") fail(text, about);
      else passingNotice(text, tone);
    },

    keyHint: (text: string, tone: NoticeTone) =>
      passingNotice(text, tone, true),

    dismissKeyHint: () => {
      if (store.getState().notice?.keyHint)
        store.setState({ notice: undefined });
    },

    underway: (
      label: string,
      about?: TabRef,
      over?: () => boolean,
    ): (() => void) => aboveInput.underway(label, about ?? front(), over),
  };
}

export type Session = ReturnType<typeof createSession>;
