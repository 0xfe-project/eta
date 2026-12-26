import type { SearchResult } from "@eta/client-contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSearch } from "../../src/ext/palette/search";
import { hit } from "./world";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function session(supported = true) {
  const calls: {
    query: string;
    cursor: string | undefined;
    answer: (result: SearchResult) => void;
    fail: (error: Error) => void;
  }[] = [];
  const search = createSearch({
    supported: () => supported,
    search: (args) =>
      new Promise((answer, fail) =>
        calls.push({ query: args.query, cursor: args.cursor, answer, fail }),
      ),
    changed: () => {},
    errorText: (error) =>
      error instanceof Error ? error.message : String(error),
  });
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const ids = () => search.state().hits.map((one) => one.messageId);
  return { search, calls, settle, ids };
}

const found = (seq: number, nextCursor?: string): SearchResult => ({
  hits: [hit(seq, "abc", "abc")],
  ...(nextCursor === undefined ? {} : { nextCursor }),
});

describe("the message search", () => {
  it("asks from two characters on, 200 ms after the last one", async () => {
    const { search, calls } = session();
    search.setQuery("发");
    await vi.advanceTimersByTimeAsync(1000);
    expect(search.state().phase).toBe("idle");
    search.setQuery("发布");
    await vi.advanceTimersByTimeAsync(199);
    search.setQuery("发布会");
    await vi.advanceTimersByTimeAsync(199);
    search.setQuery("发布");
    await vi.advanceTimersByTimeAsync(199);
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls.map((call) => call.query)).toEqual(["发布"]);
  });

  it("never asks for a command line or on a host that cannot search", async () => {
    const commands = session();
    commands.search.setQuery("/open release");
    const old = session(false);
    old.search.setQuery("release");
    await vi.advanceTimersByTimeAsync(1000);
    expect([...commands.calls, ...old.calls]).toEqual([]);
  });

  it("drops an answer that comes after the words changed", async () => {
    const { search, calls, settle, ids } = session();
    search.setQuery("first");
    await vi.advanceTimersByTimeAsync(200);
    search.setQuery("second");
    await vi.advanceTimersByTimeAsync(200);
    calls[1]!.answer(found(2));
    await settle();
    calls[0]!.answer(found(1));
    await settle();
    expect(ids()).toEqual(["m2"]);
    calls[1]!.answer(found(1));
    search.setQuery("third");
    expect(ids()).toEqual([]);
  });

  it("says why it failed and asks again for new words", async () => {
    const { search, calls, settle, ids } = session();
    search.setQuery("first");
    await vi.advanceTimersByTimeAsync(200);
    calls[0]!.fail(new Error("disconnected"));
    await settle();
    expect(search.state()).toMatchObject({
      phase: "failed",
      error: "disconnected",
    });
    search.setQuery("again");
    await vi.advanceTimersByTimeAsync(200);
    calls[1]!.answer(found(3));
    await settle();
    expect(search.state().phase).toBe("ready");
    expect(ids()).toEqual(["m3"]);
  });

  it("follows the cursor of an empty page, twenty times at most", async () => {
    const { search, calls, settle, ids } = session();
    search.setQuery("first");
    await vi.advanceTimersByTimeAsync(200);
    calls[0]!.answer({ hits: [], nextCursor: "next" });
    await settle();
    expect(calls[1]!.cursor).toBe("next");
    calls[1]!.answer(found(3, "more"));
    await settle();
    expect(ids()).toEqual(["m3"]);
    for (let at = 2; at < 40 && calls[at] !== undefined; at += 1) {
      calls[at]!.answer({ hits: [], nextCursor: "next" });
      await settle();
    }
    expect(calls).toHaveLength(20);
    expect(search.state().phase).toBe("ready");
  });

  it("asks again while the host is still indexing, until new words come", async () => {
    const { search, calls, settle, ids } = session();
    search.setQuery("first");
    await vi.advanceTimersByTimeAsync(200);
    calls[0]!.answer({ hits: [], indexing: { indexed: 0, total: 9 } });
    await settle();
    expect(search.state().indexing).toEqual({ indexed: 0, total: 9 });
    await vi.advanceTimersByTimeAsync(1500);
    expect(calls.map((call) => call.query)).toEqual(["first", "first"]);
    calls[1]!.answer(found(1));
    await settle();
    expect(ids()).toEqual(["m1"]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toHaveLength(2);
    search.setQuery("later");
    await vi.advanceTimersByTimeAsync(200);
    calls[2]!.answer({ hits: [], indexing: { indexed: 1, total: 9 } });
    await settle();
    search.setQuery("a");
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toHaveLength(3);
  });

  it("asks once more when nothing was found, for words said a moment ago", async () => {
    const { search, calls, settle, ids } = session();
    search.setQuery("first");
    await vi.advanceTimersByTimeAsync(200);
    calls[0]!.answer({ hits: [] });
    await settle();
    expect(search.state().phase).toBe("ready");
    await vi.advanceTimersByTimeAsync(1500);
    expect(calls).toHaveLength(2);
    calls[1]!.answer(found(1));
    await settle();
    expect(ids()).toEqual(["m1"]);
    search.setQuery("second");
    await vi.advanceTimersByTimeAsync(200);
    calls[2]!.answer({ hits: [] });
    await settle();
    await vi.advanceTimersByTimeAsync(1500);
    calls[3]!.answer({ hits: [] });
    await settle();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(4);
  });

  it("asks nothing once disposed", async () => {
    const { search, calls } = session();
    search.setQuery("first");
    search.dispose();
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(0);
  });
});
