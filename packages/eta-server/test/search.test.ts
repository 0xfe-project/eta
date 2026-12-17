/**
 * Search and history (S27).
 *
 * Both walk a session's *branch*, not its file: an entry the branch does not include is history the
 * user rewound past, and showing it would be showing something the session no longer says.
 *
 * The paging rule is the one worth being careful about — the cursor is a sequence number, exclusive,
 * and a page has to be the `limit` messages *before* it. An off-by-one there shows a duplicate row
 * at every page boundary, which is the kind of bug a reader notices and cannot explain.
 */
import type { Entry } from "@eta/core/session";
import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import {
  branchMessages,
  firstHit,
  historyOf,
  historyPageOf,
  messageText,
} from "../src/search";

/** A message entry, in the shape the journal holds. */
function message(
  id: string,
  seq: number,
  text: string,
  parentId: string | null,
): Entry {
  return {
    id,
    seq,
    parentId,
    timestamp: 1_000 + seq,
    type: "message",
    message: {
      role: "user",
      content: [{ type: "text", text }],
      timestamp: 1_000 + seq,
    },
  } as Entry;
}

/** A chain of message entries with the given ids and texts, oldest first. */
function chain(texts: string[]): Entry[] {
  return texts.map((text, index) =>
    message(`m${index}`, index + 1, text, index === 0 ? null : `m${index - 1}`),
  );
}

describe("what a message says", () => {
  it("reads text blocks, and nothing else", () => {
    expect(messageText({ content: "plain" })).toBe("plain");
    expect(
      messageText({
        content: [
          { type: "text", text: "a" },
          { type: "image", data: "x" },
        ],
      }),
    ).toBe("a");
    // A tool call's arguments are JSON that would match every query about anything.
    expect(
      messageText({
        content: [{ type: "toolCall", arguments: { query: "hello" } }],
      }),
    ).toBe("");
    expect(messageText({})).toBe("");
  });
});

describe("paging through history", () => {
  const entries = chain(["one", "two", "three", "four", "five"]);

  it("gives the newest page when there is no cursor", () => {
    const page = historyOf(entries, { limit: 2 });
    expect(page.map((row) => messageText(row.message))).toEqual([
      "four",
      "five",
    ]);
  });

  it("gives the messages just before the cursor, exclusive", () => {
    // The cursor is the oldest sequence the client holds; the page is what precedes it.
    const page = historyOf(entries, { beforeSeq: 4, limit: 2 });
    expect(page.map((row) => messageText(row.message))).toEqual([
      "two",
      "three",
    ]);
    expect(page.map((row) => row.seq)).toEqual([2, 3]);
  });

  it("does not repeat or skip a row across page boundaries", () => {
    // Page backwards to the beginning, the way a client that keeps scrolling does, and check
    // every message is seen exactly once and in order.
    const seen: string[] = [];
    let cursor: number | undefined;
    for (;;) {
      const page = historyOf(entries, { beforeSeq: cursor, limit: 2 });
      if (page.length === 0) break;
      seen.unshift(...page.map((row) => messageText(row.message)));
      cursor = page[0]?.seq;
      if (page.length < 2) break;
    }
    expect(seen).toEqual(["one", "two", "three", "four", "five"]);
  });

  it("gives everything older than the cursor when the page is bigger than what is left", () => {
    const page = historyOf(entries, { beforeSeq: 3, limit: 100 });
    expect(page.map((row) => messageText(row.message))).toEqual(["one", "two"]);
  });

  it("gives nothing when asked for a page before the beginning", () => {
    expect(historyOf(entries, { beforeSeq: 1, limit: 10 })).toEqual([]);
  });

  it("skips entries that are not messages, without letting them break a page", () => {
    const withNote: Entry[] = [
      message("m1", 1, "first", null),
      {
        id: "g1",
        seq: 2,
        parentId: "m1",
        timestamp: 1_002,
        type: "btw",
        payload: { note: "aside" },
      } as Entry,
      message("m2", 3, "second", "g1"),
    ];
    // The page is two messages, and the non-message entry between them is not one of them.
    expect(
      historyOf(withNote, { limit: 2 }).map((row) => messageText(row.message)),
    ).toEqual(["first", "second"]);
    expect(branchMessages(withNote)).toHaveLength(2);
  });
});

describe("system rows in a history page", () => {
  const failed = (id: string, seq: number, parentId: string): Entry =>
    ({
      id,
      seq,
      parentId,
      timestamp: 1_000 + seq,
      type: "run_failed",
      payload: { runId: `run-${id}`, error: `model_unavailable: ${id}` },
    }) as Entry;
  // m0 f1 m1 m2 f2 m3: two failed runs between the messages.
  const entries: Entry[] = [
    message("m0", 1, "one", null),
    failed("f1", 2, "m0"),
    message("m1", 3, "two", "f1"),
    message("m2", 4, "three", "m1"),
    failed("f2", 5, "m2"),
    message("m3", 6, "four", "f2"),
  ];

  it("carries the failed runs in the page's span, with why they failed", () => {
    const page = historyPageOf(entries, { limit: 2 });
    expect(page.rows.map((row) => row.seq)).toEqual([4, 6]);
    expect(page.systems).toEqual([
      {
        entryId: "f2",
        seq: 5,
        at: 1_005,
        kind: "run_failed",
        args: { runId: "run-f2", error: "model_unavailable: f2" },
      },
    ]);
  });

  it("hands every system row out exactly once while paging back", () => {
    const seen: string[] = [];
    let cursor: number | undefined;
    for (;;) {
      const page = historyPageOf(entries, { beforeSeq: cursor, limit: 1 });
      seen.unshift(...page.systems.map((row) => row.entryId));
      if (page.rows.length === 0) break;
      cursor = page.rows[0]?.seq;
    }
    expect(seen).toEqual(["f1", "f2"]);
  });

  it("a failure before any answer is on the first page", () => {
    const only = [message("m0", 1, "hello?", null), failed("f0", 2, "m0")];
    expect(
      historyPageOf(only, { limit: 10 }).systems.map((row) => row.entryId),
    ).toEqual(["f0"]);
  });
});

describe("pictures in a history page", () => {
  it("leaves the bytes out like the view does, and keeps the journal whole", () => {
    const data = Buffer.from("0123456789").toString("base64");
    const withPicture = {
      id: "m1",
      seq: 2,
      parentId: "m0",
      timestamp: 1_002,
      type: "message",
      message: {
        role: "toolResult",
        toolCallId: "t1",
        toolName: "read",
        content: [
          { type: "text", text: "a screenshot" },
          { type: "image", data, mimeType: "image/png" },
        ],
        isError: false,
        timestamp: 1_002,
      },
    } as Entry;
    const plain = message("m0", 1, "look", null);
    const page = historyPageOf([plain, withPicture], { limit: 10 });
    expect(page.rows[1]?.message).toMatchObject({
      content: [
        { type: "text", text: "a screenshot" },
        { type: "image", mimeType: "image/png", data: "", bytes: 10 },
      ],
    });
    expect(page.rows[0]?.message).toBe(
      (plain as Extract<Entry, { type: "message" }>).message,
    );
    expect(
      (withPicture as Extract<Entry, { type: "message" }>).message,
    ).toMatchObject({
      content: [
        { type: "text", text: "a screenshot" },
        { type: "image", data, mimeType: "image/png" },
      ],
    });
  });
});

describe("finding a session that mentions something", () => {
  const entries = chain([
    "the wire is four words",
    "and the ring is 512 events",
  ]);

  it("gives the first match with its surroundings", () => {
    const hit = firstHit("s1", entries, "ring");
    expect(hit).toMatchObject({ session: "s1", entryId: "m1", seq: 2 });
    expect(hit?.snippet).toContain("ring is 512 events");
  });

  it("is case-insensitive, and answers nothing for a query nobody says", () => {
    expect(firstHit("s1", entries, "WIRE")?.snippet).toContain(
      "wire is four words",
    );
    expect(firstHit("s1", entries, "nothing like this")).toBeUndefined();
    // An empty query is not a search: every message "matches".
    expect(firstHit("s1", entries, "   ")).toBeUndefined();
  });

  it("reports one hit per session, at the earliest match", () => {
    const options = chain(["the ring appears here", "and the ring again"]);
    expect(firstHit("s1", options, "ring")?.entryId).toBe("m0");
  });
});
