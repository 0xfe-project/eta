import type {
  SearchArgs,
  SearchHit,
  SearchResult,
} from "@eta/client-contracts";
import type { Signal } from "nsh";
import type { createHost } from "../services/host";
import { signal } from "nsh";

const maxQueryUnits = 200;
const pauseMs = 200;
const maxEmptyPages = 20;

export type SearchPhase =
  | "none"
  | "waiting"
  | "loading"
  | "ready"
  | "failed"
  | "long"
  | "off";

export interface SearchIndexing {
  indexed: number;
  total: number;
}

export interface SearchSessionOptions {
  search: (args: SearchArgs) => Promise<SearchResult>;
  supported: () => boolean;
  debounceMs?: number;
  maxContinuations?: number;
  schedule?: (run: () => void, ms: number) => () => void;
}

export interface SearchSession {
  open: Signal<boolean>;
  query: Signal<string>;
  hits: Signal<SearchHit[]>;
  phase: Signal<SearchPhase>;
  stalled: Signal<boolean>;
  indexing: Signal<SearchIndexing | undefined>;
  picked: Signal<string | undefined>;
  offset: () => number;
  show: () => void;
  hide: () => void;
  setQuery: (text: string) => void;
  more: () => void;
  retry: () => void;
  refresh: () => void;
  pick: (messageId: string) => void;
  rememberOffset: (y: number) => void;
  contentFits: (fits: boolean) => void;
  dispose: () => void;
}

interface Wish {
  args: SearchArgs;
  generation: number;
}

const defaultSchedule = (run: () => void, ms: number) => {
  const id = setTimeout(run, ms);
  return () => clearTimeout(id);
};

export function createSearchSession(
  options: SearchSessionOptions,
): SearchSession {
  const debounceMs = options.debounceMs ?? pauseMs;
  const maxContinuations = options.maxContinuations ?? maxEmptyPages;
  const schedule = options.schedule ?? defaultSchedule;
  const open = signal(false);
  const query = signal("");
  const hits = signal<SearchHit[]>([]);
  const phase = signal<SearchPhase>("none");
  const stalled = signal(false);
  const indexing = signal<SearchIndexing | undefined>(undefined);
  const picked = signal<string | undefined>(undefined);
  const seen = new Set<string>();
  let text = "";
  let generation = 0;
  let cancelPending: (() => void) | undefined;
  let busy = false;
  let queued: Wish | undefined;
  let cursor: string | undefined;
  let emptyPages = 0;
  let failure: Wish | undefined;
  let scrollOffset = 0;
  let lastFit: boolean | undefined;

  function cancelWaiting() {
    cancelPending?.();
    cancelPending = undefined;
  }

  function clearResults() {
    seen.clear();
    hits.set([]);
    indexing.set(undefined);
    stalled.set(false);
    cursor = undefined;
    emptyPages = 0;
    failure = undefined;
    queued = undefined;
    lastFit = undefined;
  }

  function fillIfFit() {
    if (lastFit !== true || busy || cursor === undefined) return;
    if (failure !== undefined || stalled()) return;
    dispatch({ args: { query: text, cursor }, generation });
  }

  function dispatch(wish: Wish) {
    if (busy) {
      queued = wish;
      return;
    }
    busy = true;
    phase.set("loading");
    new Promise<SearchResult>((resolve) =>
      resolve(options.search(wish.args)),
    ).then(
      (result) => answered(wish, result),
      () => failed(wish),
    );
  }

  function drain() {
    if (busy || !queued) return;
    const next = queued;
    queued = undefined;
    dispatch(next);
  }

  function answered(wish: Wish, result: SearchResult) {
    busy = false;
    if (wish.generation === generation) apply(wish, result);
    drain();
  }

  function failed(wish: Wish) {
    busy = false;
    if (wish.generation === generation) {
      failure = wish;
      phase.set("failed");
    }
    drain();
  }

  function apply(wish: Wish, result: SearchResult) {
    const fresh = result.hits.filter((item) => !seen.has(item.messageId));
    for (const item of fresh) seen.add(item.messageId);
    if (fresh.length > 0) {
      hits.set([...hits(), ...fresh]);
      lastFit = undefined;
      emptyPages = 0;
    }
    indexing.set(result.indexing);
    cursor = result.nextCursor;
    if (cursor !== undefined && fresh.length === 0) {
      if (emptyPages < maxContinuations) {
        emptyPages += 1;
        dispatch({
          args: { query: text, cursor },
          generation: wish.generation,
        });
        return;
      }
      stalled.set(true);
    }
    phase.set("ready");
    fillIfFit();
  }

  function start() {
    if (!options.supported()) {
      phase.set("off");
      return;
    }
    dispatch({ args: { query: text }, generation });
  }

  function setQuery(value: string) {
    query.set(value);
    const next = value.trim();
    if (next === text) return;
    text = next;
    generation += 1;
    cancelWaiting();
    clearResults();
    if (next === "") {
      phase.set("none");
      return;
    }
    if (!options.supported()) {
      phase.set("off");
      return;
    }
    if (next.length > maxQueryUnits) {
      phase.set("long");
      return;
    }
    phase.set("waiting");
    cancelPending = schedule(() => {
      cancelPending = undefined;
      start();
    }, debounceMs);
  }

  return {
    open,
    query,
    hits,
    phase,
    stalled,
    indexing,
    picked,
    offset: () => scrollOffset,
    show() {
      open.set(true);
    },
    hide() {
      open.set(false);
      setQuery("");
    },
    setQuery,
    more() {
      if (busy || cursor === undefined || failure !== undefined) return;
      emptyPages = 0;
      stalled.set(false);
      dispatch({ args: { query: text, cursor }, generation });
    },
    retry() {
      const wish = failure;
      if (!wish) return;
      failure = undefined;
      dispatch(wish);
    },
    refresh() {
      if (phase() !== "off" || !options.supported() || text === "") return;
      const value = query();
      text = "";
      setQuery(value);
    },
    pick(messageId) {
      picked.set(messageId);
    },
    rememberOffset(y) {
      scrollOffset = y;
    },
    contentFits(fits) {
      lastFit = fits;
      fillIfFit();
    },
    dispose() {
      cancelWaiting();
      generation += 1;
      queued = undefined;
    },
  };
}

export function chatSearchOf(
  host: ReturnType<typeof createHost>,
  options: Partial<
    Pick<SearchSessionOptions, "debounceMs" | "maxContinuations" | "schedule">
  > = {},
): SearchSession {
  return createSearchSession({
    search: (args) => host.call<SearchResult>("conversations", "search", args),
    supported: () => host.can("conversations.search"),
    ...options,
  });
}
