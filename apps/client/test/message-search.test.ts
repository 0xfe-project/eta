import type {
  SearchArgs,
  SearchHit,
  SearchResult,
} from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  createSearchSession,
  tooShort,
} from "../src/navigation/search/message-search";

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
  const supported = true;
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
    fire,
    flush,
    settle,
    fail,
  };
}

test("a result for an earlier query is dropped once the input has changed", async () => {
  const h = harness();
  h.session.setQuery("ab");
  h.fire();
  await h.flush();
  h.session.setQuery("abc");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")]));
  expect(h.session.hits()).toEqual([]);
  await h.settle(1, answer([hit("m2")]));
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m2"]);
});

test("a failed next page keeps the hits before it and retries that page", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1"));
  h.session.next();
  await h.flush();
  await h.fail(1, new Error("unavailable"));
  expect(h.session.phase()).toBe("failed");
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m1"]);
  h.session.retry();
  await h.flush();
  expect(h.calls[2]).toEqual({ query: "ship", cursor: "c1" });
});

test("a result carrying the indexing progress shows it; a later result without it drops it", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1", { indexed: 5, total: 9 }));
  expect(h.session.indexing()).toEqual({ indexed: 5, total: 9 });
  h.session.next();
  await h.flush();
  await h.settle(1, answer([hit("m2")]));
  expect(h.session.indexing()).toBe(undefined);
});

test("while the host is indexing, the first page is asked again, its hits in place of the shown ones, until indexing is done", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], undefined, { indexed: 5, total: 9 }));
  h.fire();
  await h.flush();
  expect(h.calls[1]).toEqual({ query: "ship" });
  expect(h.session.phase()).toBe("ready");
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m1"]);
  await h.settle(
    1,
    answer([hit("m3"), hit("m1")], undefined, { indexed: 8, total: 9 }),
  );
  expect(h.session.indexing()).toEqual({ indexed: 8, total: 9 });
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m3", "m1"]);
  h.fire();
  await h.flush();
  await h.settle(2, answer([hit("m3"), hit("m2"), hit("m1")]));
  expect(h.session.indexing()).toBe(undefined);
  h.fire();
  await h.flush();
  expect(h.calls.length).toBe(3);
});

test("a new query stops asking the old one again", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([], undefined, { indexed: 5, total: 9 }));
  h.session.setQuery("");
  h.fire();
  await h.flush();
  expect(h.calls.length).toBe(1);
});

test("a page whose hits were all given before counts as an empty page, so the fill stops after twenty of them", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1"));
  h.session.next();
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

test("a page with a new hit starts the count of empty pages again, with no call to more", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  for (let i = 0; i < 10; i++) await h.settle(i, answer([], `c${i + 1}`));
  await h.settle(10, answer([hit("m1")], "c11"));
  h.session.next();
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
  h.session.next();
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
  h.session.next();
  await h.flush();
  expect(h.calls.length).toBe(3);
  expect(h.calls[2]).toEqual({ query: "ship", cursor: "c1" });
});

test("one letter does not search the messages, one Han character does", async () => {
  const h = harness();
  h.session.setQuery("r");
  h.fire();
  await h.flush();
  expect(h.session.phase()).toBe("short");
  expect(h.calls).toEqual([]);
  h.session.setQuery("搜");
  h.fire();
  await h.flush();
  expect(h.calls).toEqual([{ query: "搜" }]);
  expect(tooShort("re")).toBe(false);
  expect(tooShort(" 7 ")).toBe(true);
});

test("a page with a cursor says there may be more, the last page says there is not", async () => {
  const h = harness();
  h.session.setQuery("ship");
  h.fire();
  await h.flush();
  await h.settle(0, answer([hit("m1")], "c1"));
  expect(h.session.more()).toBe(true);
  h.session.next();
  await h.flush();
  await h.settle(1, answer([hit("m2")]));
  expect(h.session.more()).toBe(false);
  expect(h.session.hits().map((item) => item.messageId)).toEqual(["m1", "m2"]);
});
