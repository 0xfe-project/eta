import type {
  SearchArgs,
  SearchHit,
  SearchResult,
} from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { createSearchSession } from "../src/navigation/chat-search";

interface Pending {
  args: SearchArgs;
  resolve: (result: SearchResult) => void;
  reject: (problem: unknown) => void;
}

interface Timer {
  ms: number;
  run: () => void;
  cancelled: boolean;
}

const hit = (id: string, over: Partial<SearchHit> = {}): SearchHit => ({
  conversationId: "group",
  messageId: id,
  seq: Number(id.replace(/\D/g, "")) || 1,
  author: "user",
  agentId: undefined,
  createdAt: 1_000,
  archived: false,
  snippet: { text: `text of ${id}`, before: false, after: false },
  ...over,
});

const answer = (
  hits: SearchHit[],
  nextCursor?: string,
  indexing?: SearchResult["indexing"],
) => ({
  hits,
  ...(nextCursor === undefined ? {} : { nextCursor }),
  ...(indexing === undefined ? {} : { indexing }),
});

function harness(
  options: { debounceMs?: number; maxContinuations?: number } = {},
) {
  const calls: SearchArgs[] = [];
  const pending: Pending[] = [];
  const timers: Timer[] = [];
  let supported = true;
  const session = createSearchSession({
    search: (args) =>
      new Promise<SearchResult>((resolve, reject) => {
        calls.push(args);
        pending.push({ args, resolve, reject });
      }),
    supported: () => supported,
    debounceMs: options.debounceMs ?? 200,
    maxContinuations: options.maxContinuations ?? 20,
    schedule: (run, ms) => {
      const timer: Timer = { ms, run, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
  });
  const fire = () => {
    const live = timers.filter((timer) => !timer.cancelled);
    for (const timer of live) timer.cancelled = true;
    for (const timer of live) timer.run();
  };
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  const settle = async (index: number, result: SearchResult) => {
    pending[index]!.resolve(result);
    await flush();
  };
  const fail = async (index: number, problem: unknown) => {
    pending[index]!.reject(problem);
    await flush();
  };
  return {
    session,
    calls,
    pending,
    timers,
    fire,
    flush,
    settle,
    fail,
    unsupported: () => {
      supported = false;
    },
  };
}

test("a search waits for a 200 millisecond pause after the last keystroke", async () => {
  const h = harness();
  h.session.setQuery("s");
  h.session.setQuery("sh");
  h.session.setQuery("shi");
  h.session.setQuery("ship");
  await h.flush();
  expect(h.calls.length).toBe(0);
  expect(
    h.timers.filter((timer) => !timer.cancelled).map((timer) => timer.ms),
  ).toEqual([200]);
  h.fire();
  await h.flush();
  expect(h.calls).toEqual([{ query: "ship" }]);
});

test("a single character is searched", async () => {
  const h = harness();
  h.session.setQuery("a");
  h.fire();
  await h.flush();
  expect(h.calls).toEqual([{ query: "a" }]);
});

test("the pause length can be replaced", async () => {
  const h = harness({ debounceMs: 750 });
  h.session.setQuery("ship");
  expect(h.timers.map((timer) => timer.ms)).toEqual([750]);
});

test("a query that only differs in surrounding spaces is the same search", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  h.session.setQuery("ship  ");
  h.fire();
  await h.flush();
  expect(h.calls.length).toBe(1);
});

test("blank input searches nothing and shows no message state", async () => {
  const h = harness();
  h.session.setQuery("   ");
  h.fire();
  await h.flush();
  expect(h.calls.length).toBe(0);
  expect(h.session.phase()).toBe("none");
  expect(h.session.hits()).toEqual([]);
});

test("the query sent is trimmed of its surrounding spaces", async () => {
  const h = harness();
  h.session.setQuery("  ship it ");
  h.fire();
  await h.flush();
  expect(h.calls).toEqual([{ query: "ship it" }]);
});

test("a result for an earlier query is dropped once the input has changed", async () => {
  const h = harness();
  h.session.setQuery("a");
  h.fire();
  await h.flush();
  h.session.setQuery("ab");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")]));
  expect(h.session.hits()).toEqual([]);
  await h.settle(1, answer([hit("m2")]));
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m2"]);
});

test("a next page of an earlier query is dropped too", async () => {
  const h = harness();
  h.session.setQuery("a");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1"));
  h.session.more();
  await h.flush();
  expect(h.calls[1]).toEqual({ query: "a", cursor: "c1" });
  h.session.setQuery("b");
  await h.settle(1, answer([hit("m9")]));
  expect(h.session.hits()).toEqual([]);
});

test("changing the input clears the hits already shown and shows the search as under way", async () => {
  const h = harness();
  h.session.setQuery("a");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1"), hit("m2")]));
  expect(h.session.hits().length).toBe(2);
  h.session.setQuery("ab");
  expect(h.session.hits()).toEqual([]);
  expect(h.session.phase()).toBe("waiting");
});

test("while a request is in flight the next one waits for it, and the earlier answer is discarded", async () => {
  const h = harness();
  h.session.setQuery("a");
  h.fire();
  await h.flush();
  h.session.setQuery("ab");
  h.fire();
  await h.flush();
  expect(h.calls.length).toBe(1);
  await h.settle(0, answer([hit("m1")]));
  expect(h.calls.length).toBe(2);
  expect(h.calls[1]).toEqual({ query: "ab" });
  expect(h.session.hits()).toEqual([]);
});

test("more pages come with the cursor; one request at a time", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1"));
  expect(h.calls.length).toBe(1);
  h.session.more();
  h.session.more();
  await h.flush();
  expect(h.calls.length).toBe(2);
  expect(h.calls[1]).toEqual({ query: "ship", cursor: "c1" });
  await h.settle(1, answer([hit("m2")], "c2"));
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m1", "m2"]);
});

test("asking for more without a cursor sends nothing", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")]));
  h.session.more();
  await h.flush();
  expect(h.calls.length).toBe(1);
});

test("a page with no hits but a cursor is followed at once, without waiting for the user", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([], "c1"));
  expect(h.calls.length).toBe(2);
  expect(h.calls[1]).toEqual({ query: "ship", cursor: "c1" });
  await h.settle(1, answer([], "c2"));
  expect(h.calls[2]).toEqual({ query: "ship", cursor: "c2" });
  await h.settle(2, answer([hit("m5")]));
  expect(h.calls.length).toBe(3);
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m5"]);
});

test("empty pages are followed 20 times in a row and then the search stops", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  for (let i = 0; i < 21; i++) {
    await h.settle(i, answer([], `c${i + 1}`));
  }
  expect(h.calls.length).toBe(21);
  expect(h.session.stalled()).toBe(true);
  expect(h.session.hits()).toEqual([]);
  h.session.more();
  await h.flush();
  expect(h.calls.length).toBe(22);
});

test("a page with a hit starts the count of empty pages again", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  for (let i = 0; i < 10; i++) await h.settle(i, answer([], `c${i + 1}`));
  await h.settle(10, answer([hit("m1")], "c11"));
  h.session.more();
  await h.flush();
  for (let i = 11; i < 32; i++) await h.settle(i, answer([], `c${i + 1}`));
  expect(h.calls.length).toBe(32);
  expect(h.session.stalled()).toBe(true);
});

test("the empty-page limit can be replaced", async () => {
  const h = harness({ maxContinuations: 2 });
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([], "c1"));
  await h.settle(1, answer([], "c2"));
  await h.settle(2, answer([], "c3"));
  expect(h.calls.length).toBe(3);
  expect(h.session.stalled()).toBe(true);
});

test("a last page with a cursor that comes back empty ends the search", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1"));
  h.session.more();
  await h.flush();
  await h.settle(1, answer([]));
  expect(h.calls.length).toBe(2);
  expect(h.session.phase()).toBe("ready");
  expect(h.session.stalled()).toBe(false);
});

test("a failed request shows the failure, and retry sends the same request again", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.fail(0, new Error("unavailable"));
  expect(h.session.phase()).toBe("failed");
  expect(h.session.hits()).toEqual([]);
  h.session.retry();
  await h.flush();
  expect(h.calls.length).toBe(2);
  expect(h.calls[1]).toEqual({ query: "ship" });
  await h.settle(1, answer([hit("m1")]));
  expect(h.session.phase()).toBe("ready");
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m1"]);
});

test("a failed next page keeps the hits before it and retries that page", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1"));
  h.session.more();
  await h.flush();
  await h.fail(1, new Error("unavailable"));
  expect(h.session.phase()).toBe("failed");
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m1"]);
  h.session.retry();
  await h.flush();
  expect(h.calls[2]).toEqual({ query: "ship", cursor: "c1" });
});

test("a query over 200 UTF-16 units is not sent and is marked too long", async () => {
  const h = harness();
  h.session.setQuery("a".repeat(201));
  h.fire();
  await h.flush();
  expect(h.calls.length).toBe(0);
  expect(h.timers.filter((timer) => !timer.cancelled).length).toBe(0);
  expect(h.session.phase()).toBe("long");
});

test("200 UTF-16 units is still sent, counted after the spaces are trimmed", async () => {
  const h = harness();
  h.session.setQuery(`  ${"😀".repeat(100)}  `);
  h.fire();
  await h.flush();
  expect(h.calls.length).toBe(1);
  h.session.setQuery(`${"😀".repeat(101)}`);
  expect(h.session.phase()).toBe("long");
});

test("a host that cannot search gets no request and no message state", async () => {
  const h = harness();
  h.unsupported();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  expect(h.calls.length).toBe(0);
  expect(h.session.phase()).toBe("off");
});

test("a result carrying the indexing progress shows it; a later result without it drops it", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1", { indexed: 5, total: 9 }));
  expect(h.session.indexing()).toEqual({ indexed: 5, total: 9 });
  h.session.more();
  await h.flush();
  await h.settle(1, answer([hit("m2")]));
  expect(h.session.indexing()).toBe(undefined);
});

test("a message the host gives twice is listed once", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1"), hit("m2")], "c1"));
  h.session.more();
  await h.flush();
  await h.settle(
    1,
    answer([hit("m2", { archived: true }), hit("m3", { archived: true })]),
  );
  expect(h.session.hits().map((item) => item.messageId)).toEqual([
    "m1",
    "m2",
    "m3",
  ]);
});

test("clearing the input cancels the pending search and any answer still coming", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  h.session.setQuery("sh");
  h.session.setQuery("");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")]));
  expect(h.calls.length).toBe(1);
  expect(h.session.hits()).toEqual([]);
  expect(h.session.phase()).toBe("none");
});

test("hiding the search clears its input and its results", async () => {
  const h = harness();
  h.session.show();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")]));
  h.session.hide();
  expect(h.session.open()).toBe(false);
  expect(h.session.query()).toBe("");
  expect(h.session.hits()).toEqual([]);
});

test("a picked message is remembered until another is picked", async () => {
  const h = harness();
  h.session.pick("m4");
  expect(h.session.picked()).toBe("m4");
  h.session.pick("m7");
  expect(h.session.picked()).toBe("m7");
});

test("the scroll position is kept for the list when it comes back", async () => {
  const h = harness();
  expect(h.session.offset()).toBe(0);
  h.session.rememberOffset(412);
  expect(h.session.offset()).toBe(412);
});

test("a first page that leaves the list short is followed by the next one once the layout says it fits, with no scroll", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1"));
  expect(h.calls.length).toBe(1);
  h.session.contentFits(true);
  await h.flush();
  expect(h.calls.length).toBe(2);
  expect(h.calls[1]).toEqual({ query: "ship", cursor: "c1" });
  await h.settle(1, answer([hit("m2")]));
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m1", "m2"]);
});

test("the list is filled page after page while each layout still says it fits", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1"));
  h.session.contentFits(true);
  await h.flush();
  await h.settle(1, answer([hit("m2")], "c2"));
  h.session.contentFits(true);
  await h.flush();
  await h.settle(2, answer([hit("m3")]));
  expect(h.calls.length).toBe(3);
  expect(h.calls[2]).toEqual({ query: "ship", cursor: "c2" });
  expect(h.session.hits().map((item) => item.messageId)).toEqual([
    "m1",
    "m2",
    "m3",
  ]);
});

test("a page that makes the list taller than the screen stops the filling, and the next page waits for a scroll", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1"));
  h.session.contentFits(true);
  await h.flush();
  await h.settle(1, answer([hit("m2"), hit("m3")], "c2"));
  expect(h.calls.length).toBe(2);
  h.session.contentFits(false);
  await h.flush();
  expect(h.calls.length).toBe(2);
  h.session.more();
  await h.flush();
  expect(h.calls.length).toBe(3);
  expect(h.calls[2]).toEqual({ query: "ship", cursor: "c2" });
});

test("a fit reported before a page lands does not send the page after it; the layout of that page decides", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1"));
  h.session.contentFits(true);
  await h.flush();
  expect(h.calls.length).toBe(2);
  h.session.contentFits(true);
  await h.settle(1, answer([hit("m2"), hit("m3")], "c2"));
  expect(h.calls.length).toBe(2);
  h.session.contentFits(true);
  await h.flush();
  expect(h.calls.length).toBe(3);
  expect(h.calls[2]).toEqual({ query: "ship", cursor: "c2" });
});

test("a page whose hits were all given before adds no height, so the fit reported for the list still stands", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1"));
  h.session.contentFits(true);
  await h.flush();
  await h.settle(1, answer([hit("m1")], "c2"));
  expect(h.calls.length).toBe(3);
  expect(h.calls[2]).toEqual({ query: "ship", cursor: "c2" });
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m1"]);
});

test("a list that fits with no cursor asks for nothing more", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")]));
  h.session.contentFits(true);
  await h.flush();
  expect(h.calls.length).toBe(1);
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m1"]);
});

test("a list that fits follows empty pages only up to the limit, then stops though the layout keeps saying it fits", async () => {
  const h = harness({ maxContinuations: 2 });
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1"));
  h.session.contentFits(true);
  await h.flush();
  await h.settle(1, answer([], "c2"));
  await h.settle(2, answer([], "c3"));
  await h.settle(3, answer([], "c4"));
  expect(h.calls.length).toBe(4);
  expect(h.session.stalled()).toBe(true);
  h.session.contentFits(true);
  await h.flush();
  expect(h.calls.length).toBe(4);
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m1"]);
});

test("a fill in flight is dropped when the input changes, and the new input is not filled from the old cursor", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1"));
  h.session.contentFits(true);
  await h.flush();
  expect(h.calls.length).toBe(2);
  h.session.setQuery("shipping");
  h.fire();
  await h.flush();
  h.session.contentFits(true);
  await h.settle(1, answer([hit("m2")], "c2"));
  expect(h.calls.length).toBe(3);
  expect(h.calls[2]).toEqual({ query: "shipping" });
  expect(h.session.hits()).toEqual([]);
  await h.settle(2, answer([hit("m9")]));
  h.session.contentFits(true);
  await h.flush();
  expect(h.calls.length).toBe(3);
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m9"]);
});

test("a fill that fails is retried by retry, and a fit reported meanwhile sends nothing", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1"));
  h.session.contentFits(true);
  await h.flush();
  await h.fail(1, new Error("unavailable"));
  expect(h.session.phase()).toBe("failed");
  h.session.contentFits(true);
  await h.flush();
  expect(h.calls.length).toBe(2);
  h.session.retry();
  await h.flush();
  expect(h.calls.length).toBe(3);
  expect(h.calls[2]).toEqual({ query: "ship", cursor: "c1" });
  await h.settle(2, answer([hit("m2")]));
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m1", "m2"]);
});

test("a page whose hits were all given before counts as an empty page, so the fill stops after twenty of them", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1"));
  h.session.contentFits(true);
  await h.flush();
  for (let i = 1; i <= 20; i++) {
    await h.settle(i, answer([hit("m1")], `c${i + 1}`));
    expect(h.session.stalled()).toBe(false);
  }
  expect(h.calls.length).toBe(22);
  await h.settle(21, answer([hit("m1")], "c22"));
  expect(h.calls.length).toBe(22);
  expect(h.session.stalled()).toBe(true);
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m1"]);
});

test("only a page that brings a new hit starts the count of empty pages again; a page of hits already shown does not", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1"));
  h.session.contentFits(true);
  await h.flush();
  for (let i = 1; i <= 10; i++) await h.settle(i, answer([], `c${i + 1}`));
  await h.settle(11, answer([hit("m1")], "c13"));
  for (let i = 12; i <= 20; i++) {
    await h.settle(i, answer([], `c${i + 1}`));
    expect(h.session.stalled()).toBe(false);
  }
  await h.settle(21, answer([], "c23"));
  expect(h.session.stalled()).toBe(true);
});

test("a page with a new hit starts the count of empty pages again, with no call to more", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  for (let i = 0; i < 10; i++) await h.settle(i, answer([], `c${i + 1}`));
  await h.settle(10, answer([hit("m1")], "c11"));
  h.session.contentFits(true);
  await h.flush();
  for (let i = 11; i < 31; i++) {
    await h.settle(i, answer([], `c${i + 1}`));
    expect(h.session.stalled()).toBe(false);
  }
  expect(h.calls.length).toBe(32);
  await h.settle(31, answer([], "c32"));
  expect(h.session.stalled()).toBe(true);
  expect(h.calls.length).toBe(32);
});

test("asking for more after the search stopped sends the next page at once, and the search is not stalled while it goes", async () => {
  const h = harness({ maxContinuations: 1 });
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([], "c1"));
  await h.settle(1, answer([], "c2"));
  expect(h.session.stalled()).toBe(true);
  h.session.more();
  expect(h.session.stalled()).toBe(false);
  await h.flush();
  expect(h.calls.length).toBe(3);
  expect(h.calls[2]).toEqual({ query: "ship", cursor: "c2" });
});

test("the hits already shown are forgotten when the input changes, so a new query shows the same message again", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")]));
  h.session.setQuery("shipping");
  h.fire();
  await h.flush();
  await h.settle(1, answer([hit("m1")]));
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m1"]);
});

test("a failure of a request the input has since left is not reported for the new input, and the new input still goes out", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  h.session.setQuery("shipping");
  h.fire();
  await h.flush();
  expect(h.calls.length).toBe(1);
  await h.fail(0, new Error("unavailable"));
  expect(h.calls.length).toBe(2);
  expect(h.calls[1]).toEqual({ query: "shipping" });
  await h.settle(1, answer([hit("m2")], "c2"));
  expect(h.session.phase()).toBe("ready");
  h.session.more();
  await h.flush();
  expect(h.calls.length).toBe(3);
  expect(h.calls[2]).toEqual({ query: "shipping", cursor: "c2" });
});

test("after a retry succeeds the list goes on from the cursor, so the next page can be asked for", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.fail(0, new Error("unavailable"));
  h.session.retry();
  await h.flush();
  await h.settle(1, answer([hit("m1")], "c1"));
  h.session.more();
  await h.flush();
  expect(h.calls.length).toBe(3);
  expect(h.calls[2]).toEqual({ query: "ship", cursor: "c1" });
});
