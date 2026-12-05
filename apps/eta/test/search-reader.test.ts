import type { SearchResult } from "@eta/client-contracts";
import type { SearchWorld } from "./support/search-world";
import { Database } from "xmas:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "xmas:test";
import { SearchIndexReader } from "../src/search/reader";
import { SearchIndexWriter } from "../src/search/writer";
import { trackingOpener } from "./support/search-fakes";
import { searchWorld } from "./support/search-world";

let world: SearchWorld;
let readers: SearchIndexReader[];

beforeEach(() => {
  world = searchWorld();
  readers = [];
});

afterEach(() => {
  for (const search of readers) search.close();
  world.close();
});

function track(search: SearchIndexReader): SearchIndexReader {
  readers.push(search);
  return search;
}

function rebuild(): void {
  const writer = new SearchIndexWriter(world.indexPath, world.mainPath);
  try {
    writer.sync({ full: true });
  } finally {
    writer.close();
  }
}

function say(text: string): string {
  return world.timeline.append({
    conversationId: world.group("读取"),
    kind: "message",
    author: "user",
    text,
  }).id;
}

function messageCount(): number {
  return world.db
    .query<{ n: number }, []>("SELECT count(*) AS n FROM message")
    .get()!.n;
}

function unavailable(): SearchResult {
  return { hits: [], indexing: { indexed: 0, total: messageCount() } };
}

function hitIds(result: SearchResult): string[] {
  return result.hits.map((hit) => hit.messageId);
}

function reportingReader() {
  const opener = trackingOpener();
  let reports = 0;
  return {
    search: track(
      new SearchIndexReader(
        world.indexPath,
        world.db,
        () => 0,
        opener.open,
        () => {
          reports += 1;
        },
      ),
    ),
    opened: opener.opened,
    damaged: () => reports,
  };
}

describe("an index file another connection holds locked", () => {
  it("answers as if there were no index file, without reporting damage, and reads the file again once the lock is gone", () => {
    const sent = say("甲 lockedword");
    rebuild();
    const holder = new Database(world.indexPath);
    holder.run("PRAGMA locking_mode = EXCLUSIVE");
    holder.run("BEGIN EXCLUSIVE");
    const { search, damaged } = reportingReader();
    try {
      expect(search.search({ query: "lockedword" })).toEqual(unavailable());
      expect(damaged()).toBe(0);
    } finally {
      holder.run("ROLLBACK");
      holder.close();
    }
    expect(hitIds(search.search({ query: "lockedword" }))).toEqual([sent]);
  });
});

describe("an error the reader does not know", () => {
  it("is thrown when the index opener throws it", () => {
    say("甲 openerword");
    rebuild();
    const search = track(
      new SearchIndexReader(
        world.indexPath,
        world.db,
        () => 0,
        () => {
          throw new Error("opener broke");
        },
      ),
    );
    expect(() => search.search({ query: "openerword" })).toThrow(
      "opener broke",
    );
  });
});
