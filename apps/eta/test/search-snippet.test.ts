import type { SearchHit } from "@eta/client-contracts";
import type { SearchWorld } from "./support/search-world";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openSearch, searchWorld } from "./support/search-world";

let world: SearchWorld;
let search: ReturnType<typeof openSearch>;
let conversationId: string;

beforeAll(() => {
  world = searchWorld();
  search = openSearch(world);
  conversationId = world.group("snippets");
});

afterAll(() => {
  search.close();
  world.close();
});

function hitOf(
  text: string,
  query: string,
  snippetBefore?: number,
): SearchHit | undefined {
  const row = world.timeline.append({
    conversationId,
    kind: "message",
    author: "user",
    text,
  });
  search.writer.sync({ full: false });
  return search.reader
    .search({ query, snippetBefore })
    .hits.find((hit) => hit.messageId === row.id);
}

describe("snippets", () => {
  it("starts 30 code points before a hit that is past the start of the text, and runs 120", () => {
    const text = `${"甲".repeat(100)}目标${"乙".repeat(100)}`;
    expect(hitOf(text, "目标")?.snippet).toEqual({
      text: `${"甲".repeat(30)}目标${"乙".repeat(88)}`,
      before: true,
      after: true,
      match: [30, 32],
    });
  });

  it("keeps as few code points before the hit as asked, and says where the hit is", () => {
    const text = `${"甲".repeat(100)}目标${"乙".repeat(100)}`;
    expect(hitOf(text, "目标", 8)?.snippet).toEqual({
      text: `${"甲".repeat(8)}目标${"乙".repeat(100)}`,
      before: true,
      after: false,
      match: [8, 10],
    });
  });

  it("marks the text the query matched, white space in the message collapsed", () => {
    const snippet = hitOf(
      "Release\n\n  notes go out TONIGHT",
      "tonight",
    )?.snippet;
    expect(snippet?.text).toBe("Release notes go out TONIGHT");
    const [start, end] = snippet!.match!;
    expect(snippet!.text.slice(start, end)).toBe("TONIGHT");
  });
});
