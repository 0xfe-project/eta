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

describe("snippets", () => {
  it("starts 30 code points before a hit that is past the start of the text, and runs 120", () => {
    const text = `${"甲".repeat(100)}目标${"乙".repeat(100)}`;
    expect(hitOf(text, "目标")?.snippet).toEqual({
      text: `${"甲".repeat(30)}目标${"乙".repeat(88)}`,
      before: true,
      after: true,
    });
  });
});
