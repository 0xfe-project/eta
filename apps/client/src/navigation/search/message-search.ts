import type {
  SearchArgs,
  SearchHit,
  SearchResult,
} from "@eta/client-contracts";
import type { Signal } from "nsh";
import type { createHost } from "../../services/host";
import { signal } from "nsh";

const maxQueryUnits = 200;
const pauseMs = 200;
const maxEmptyPages = 20;

/**
 * Where the message search is: `none` with no query, `short` for a query of one character that
 * is not a Han character (it would match most messages: the palette asks for one more),
 * `waiting` for the pause after typing, `loading`, `ready`, `failed`, `long` past 200 UTF-16
 * units, `off` when the host cannot search.
 */
export type SearchPhase =
  | "none"
  | "short"
  | "waiting"
  | "loading"
  | "ready"
  | "failed"
  | "long"
  | "off";

interface SearchIndexing {
  indexed: number;
  total: number;
}

export interface SearchSessionOptions {
  search: (args: SearchArgs) => Promise<SearchResult>;
  supported: () => boolean;
  /** Code points a snippet keeps before its hit (the host's default when absent). */
  snippetBefore?: number;
  debounceMs?: number;
  maxContinuations?: number;
  schedule?: (run: () => void, ms: number) => () => void;
}

export interface SearchSession {
  query: Signal<string>;
  hits: Signal<SearchHit[]>;
  phase: Signal<SearchPhase>;
  /** Pages of no new hit came back one after another, and the search stopped asking for more. */
  stalled: Signal<boolean>;
  /** There may be more hits than `hits`: the host gave a cursor for the next page. */
  more: Signal<boolean>;
  indexing: Signal<SearchIndexing | undefined>;
  setQuery: (text: string) => void;
  /** Asks for the next page, when there is one and none is on its way. */
  next: () => void;
  retry: () => void;
  refresh: () => void;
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

/** The Han characters the host indexes two at a time (`HAN_RANGES` in apps/eta/src/search/rules.ts). */
const hanRanges = [
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
] as const;

/** One character, not a Han character: too short to search the messages for. */
export function tooShort(query: string): boolean {
  const points = [...query.trim()];
  if (points.length !== 1) return false;
  const point = points[0]!.codePointAt(0)!;
  return !hanRanges.some(([low, high]) => point >= low && point <= high);
}

/**
 * The messages that match a query, page by page: a pause after typing before the first call, only
 * the newest query's answers kept, a run of empty pages followed up to twenty times.
 */
export function createSearchSession(
  options: SearchSessionOptions,
): SearchSession {
  const debounceMs = options.debounceMs ?? pauseMs;
  const maxContinuations = options.maxContinuations ?? maxEmptyPages;
  const schedule = options.schedule ?? defaultSchedule;
  const query = signal("");
  const hits = signal<SearchHit[]>([]);
  const phase = signal<SearchPhase>("none");
  const stalled = signal(false);
  const more = signal(false);
  const indexing = signal<SearchIndexing | undefined>(undefined);
  const seen = new Set<string>();
  let text = "";
  let generation = 0;
  let cancelPending: (() => void) | undefined;
  let busy = false;
  let queued: Wish | undefined;
  let cursor: string | undefined;
  let emptyPages = 0;
  let failure: Wish | undefined;

  const argsOf = (next?: string): SearchArgs => ({
    query: text,
    ...(next === undefined ? {} : { cursor: next }),
    ...(options.snippetBefore === undefined
      ? {}
      : { snippetBefore: options.snippetBefore }),
  });

  function cancelWaiting() {
    cancelPending?.();
    cancelPending = undefined;
  }

  function clearResults() {
    seen.clear();
    hits.set([]);
    indexing.set(undefined);
    stalled.set(false);
    more.set(false);
    cursor = undefined;
    emptyPages = 0;
    failure = undefined;
    queued = undefined;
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
      emptyPages = 0;
    }
    indexing.set(result.indexing);
    cursor = result.nextCursor;
    more.set(cursor !== undefined);
    if (cursor !== undefined && fresh.length === 0) {
      if (emptyPages < maxContinuations) {
        emptyPages += 1;
        dispatch({ args: argsOf(cursor), generation: wish.generation });
        return;
      }
      stalled.set(true);
    }
    phase.set("ready");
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
    if (tooShort(next)) {
      phase.set("short");
      return;
    }
    phase.set("waiting");
    const wish = generation;
    cancelPending = schedule(() => {
      cancelPending = undefined;
      dispatch({ args: argsOf(), generation: wish });
    }, debounceMs);
  }

  return {
    query,
    hits,
    phase,
    stalled,
    more,
    indexing,
    setQuery,
    next() {
      if (busy || cursor === undefined || failure !== undefined) return;
      emptyPages = 0;
      stalled.set(false);
      dispatch({ args: argsOf(cursor), generation });
    },
    retry() {
      const wish = failure;
      if (!wish) return;
      failure = undefined;
      dispatch(wish);
    },
    /** Asks again once the host can search, when it could not before. */
    refresh() {
      if (phase() !== "off" || !options.supported() || text === "") return;
      const value = query();
      text = "";
      setQuery(value);
    },
    dispose() {
      cancelWaiting();
      generation += 1;
      queued = undefined;
    },
  };
}

export function messageSearchOf(
  host: ReturnType<typeof createHost>,
  options: Partial<
    Pick<
      SearchSessionOptions,
      "snippetBefore" | "debounceMs" | "maxContinuations" | "schedule"
    >
  > = {},
): SearchSession {
  return createSearchSession({
    search: (args) => host.call<SearchResult>("conversations", "search", args),
    supported: () => host.can("conversations.search"),
    ...options,
  });
}
