import type {
  SearchArgs,
  SearchHit,
  SearchResult,
} from "@eta/client-contracts";

export interface SearchState {
  phase: "idle" | "waiting" | "ready" | "failed";
  hits: readonly SearchHit[];
  error?: string;
  indexing?: SearchResult["indexing"];
}

export interface SearchOptions {
  supported: () => boolean;
  search: (args: SearchArgs) => Promise<SearchResult>;
  changed: () => void;
  errorText: (error: unknown) => string;
}

const PAUSE_MS = 200;
const ASK_AGAIN_MS = 1500;
const FEWEST_CHARACTERS = 2;
const PAGE = 20;
const ENOUGH_HITS = 8;
const MOST_REQUESTS = 20;
const SNIPPET_BEFORE = 10;
const IDLE: SearchState = { phase: "idle", hits: [] };

export function createSearch(options: SearchOptions) {
  let state = IDLE;
  let text = "";
  let generation = 0;
  let askedAgain = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const publish = (next: SearchState) => {
    state = next;
    options.changed();
  };

  const ask = async (
    asked: number,
    hits: readonly SearchHit[],
    requests: number,
    cursor?: string,
  ): Promise<void> => {
    let result: SearchResult;
    try {
      result = await options.search({
        query: text,
        limit: PAGE,
        snippetBefore: SNIPPET_BEFORE,
        ...(cursor === undefined ? {} : { cursor }),
      });
    } catch (error) {
      if (asked !== generation) return;
      publish({ phase: "failed", hits, error: options.errorText(error) });
      return;
    }
    if (asked !== generation) return;
    const known = new Set(hits.map((hit) => hit.messageId));
    const all = [
      ...hits,
      ...result.hits.filter((hit) => !known.has(hit.messageId)),
    ];
    const { nextCursor, indexing } = result;
    const more =
      nextCursor !== undefined &&
      all.length < ENOUGH_HITS &&
      requests < MOST_REQUESTS;
    publish({
      phase: more ? "waiting" : "ready",
      hits: all,
      ...(indexing ? { indexing } : {}),
    });
    if (more) return ask(asked, all, requests + 1, nextCursor);
    if (!indexing && (all.length > 0 || askedAgain)) return;
    askedAgain = !indexing;
    timer = setTimeout(() => void ask(asked, [], 1), ASK_AGAIN_MS);
  };

  const stop = () => {
    generation += 1;
    clearTimeout(timer);
  };

  return {
    state: (): SearchState => state,
    setQuery(query: string): void {
      const next = query.trim();
      if (next === text) return;
      text = next;
      stop();
      if (
        next.startsWith("/") ||
        [...next].length < FEWEST_CHARACTERS ||
        !options.supported()
      ) {
        publish(IDLE);
        return;
      }
      publish({ phase: "waiting", hits: [] });
      askedAgain = false;
      const asked = generation;
      timer = setTimeout(() => void ask(asked, [], 1), PAUSE_MS);
    },
    dispose: stop,
  };
}
