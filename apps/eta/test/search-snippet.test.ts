import type { SearchHit } from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import { openSearch, searchWorld } from "./support/search-world";

function hitOf(text: string, query: string): SearchHit | undefined {
  const world = searchWorld();
  try {
    const conversationId = world.group("snippets");
    const row = world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text,
    });
    const search = openSearch(world);
    try {
      search.writer.sync({ full: true });
      return search.reader
        .search({ query })
        .hits.find((hit) => hit.messageId === row.id);
    } finally {
      search.close();
    }
  } finally {
    world.close();
  }
}

function codePoints(text: string, from: number, to: number): string {
  return [...text].slice(from, to).join("");
}

describe("snippets", () => {
  it("starts 30 code points before a hit that is past the start of the text, and runs 120", () => {
    const text = `${"甲".repeat(100)}目标${"乙".repeat(100)}`;
    expect(hitOf(text, "目标")?.snippet).toEqual({
      text: `${"甲".repeat(30)}目标${"乙".repeat(88)}`,
      before: true,
      after: true,
    });
  });

  it("takes the first 120 when the hit is in the first 30, with text after it", () => {
    const text = `目标${"字".repeat(200)}`;
    expect(hitOf(text, "目标")?.snippet).toEqual({
      text: `目标${"字".repeat(118)}`,
      before: false,
      after: true,
    });
  });

  it("takes the last text when the hit is at the end, with text before it", () => {
    const text = `${"字".repeat(200)}目标`;
    expect(hitOf(text, "目标")?.snippet).toEqual({
      text: `${"字".repeat(30)}目标`,
      before: true,
      after: false,
    });
  });

  it("takes the whole text, and says nothing is before or after it, when it is shorter than 120", () => {
    expect(hitOf("甲目标乙", "目标")?.snippet).toEqual({
      text: "甲目标乙",
      before: false,
      after: false,
    });
  });

  it("turns each run of white space around a hit into one space", () => {
    expect(hitOf("甲乙\n目标\n丙丁", "目标")?.snippet).toEqual({
      text: "甲乙 目标 丙丁",
      before: false,
      after: false,
    });
    expect(hitOf("甲\n\n乙   目标", "目标")?.snippet).toEqual({
      text: "甲 乙 目标",
      before: false,
      after: false,
    });
  });

  it("finds the hit where the folded text has it, past a character that folds to more than one", () => {
    const text = `ﬁ${"甲".repeat(40)}目标${"乙".repeat(200)}`;
    const snippet = hitOf(text, "目标")?.snippet;
    expect(snippet?.text).toBe(codePoints(text, 11, 131));
    expect(snippet).toMatchObject({ before: true, after: true });
  });

  it("maps a hit that is only in the folded form back to where the original has it", () => {
    const text = `${"甲".repeat(40)}ﬁle${"乙".repeat(200)}`;
    const snippet = hitOf(text, "file")?.snippet;
    expect(snippet?.text).toBe(codePoints(text, 10, 130));
    expect(snippet).toMatchObject({ before: true, after: true });
  });

  it("counts code points, not UTF-16 units", () => {
    const text = `${"😀".repeat(40)}目标`;
    expect(hitOf(text, "目标")?.snippet).toEqual({
      text: codePoints(text, 10, 42),
      before: true,
      after: false,
    });
  });

  it("uses the first hit when the query is in the text more than once", () => {
    const text = `目标${"甲".repeat(98)}目标${"乙".repeat(20)}`;
    expect(hitOf(text, "目标")?.snippet).toEqual({
      text: codePoints(text, 0, 120),
      before: false,
      after: true,
    });
  });
});
