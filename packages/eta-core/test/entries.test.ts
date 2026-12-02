import type { Entry, EntryType, MessageEntry } from "../src/types/entries";
import { describe, expect, it } from "xmas:test";

type AssertEqual<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : never;

describe("entry union", () => {
  it("the EntryType list and the Entry union name the same kinds", () => {
    // Two hand-kept lists in entries.ts: a kind added to one and not the other
    // fails typecheck here.
    const matches: AssertEqual<Entry["type"], EntryType> = true;
    expect(matches).toBe(true);
  });

  it("newEntry strips seq and timestamp", () => {
    type Created = import("../src/types/entries.ts").NewEntry<MessageEntry>;
    const noSeq: AssertEqual<Extract<keyof Created, "seq">, never> = true;
    const noTimestamp: AssertEqual<
      Extract<keyof Created, "timestamp">,
      never
    > = true;
    const hasType: AssertEqual<Extract<keyof Created, "type">, "type"> = true;
    expect(noSeq && noTimestamp && hasType).toBe(true);
  });
});
