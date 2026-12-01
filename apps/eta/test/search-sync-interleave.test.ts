import type { SearchWorld } from "./support/search-world";
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSearch, searchWorld } from "./support/search-world";

let world: SearchWorld;
let search: ReturnType<typeof openSearch>;

beforeEach(() => {
  world = searchWorld();
  search = openSearch(world, () => 0);
});

afterEach(() => {
  search.close();
  world.close();
});

function say(conversationId: string, text: string) {
  return world.timeline.append({
    conversationId,
    kind: "message",
    author: "user",
    text,
  });
}

function idsOf(query: string): string[] {
  return search.reader.search({ query }).hits.map((hit) => hit.messageId);
}

function indexExec(sql: string, params: number[]): void {
  const db = new Database(world.indexPath);
  try {
    db.run(sql, params);
  } finally {
    db.close();
  }
}

function deleteConversation(id: string): void {
  world.db.run("DELETE FROM conversation WHERE id = ?", [id]);
}

describe("a sync that runs while the host writes the main database", () => {
  it("keeps every new row when a deleted conversation's rows give their row numbers to new rows, on a built index with no pending row", () => {
    const y = world.group("y");
    const x = world.group("x");
    for (let i = 0; i < 5; i++) say(y, `filler ${i}`);
    for (let i = 0; i < 3; i++) say(x, `x row ${i}`);
    search.writer.sync({ full: true });
    say(x, "x row 3");

    const news: string[] = [];
    let fired = false;
    search.writer.sync({
      full: false,
      onBatch: () => {
        if (fired) return;
        fired = true;
        deleteConversation(x);
        for (let i = 0; i < 5; i++) news.push(say(y, `fresh${i}`).id);
      },
    });
    expect(fired).toBe(true);
    for (let i = 0; i < 3; i++) search.writer.sync({ full: false });
    expect(idsOf("fresh")).toEqual([...news].reverse());
  });

  it("keeps the messages that take the row numbers of a deleted conversation's queued reply, on a built index", () => {
    const y = world.group("y");
    const x = world.group("x");
    for (let i = 0; i < 5; i++) say(y, `filler ${i}`);
    search.writer.sync({ full: true });
    const asked = say(x, "old words in x");
    world.timeline.queueReply(x, "ada", asked);
    search.writer.sync({ full: false });
    say(x, "newer in x");

    let fired = false;
    let findme: string | undefined;
    search.writer.sync({
      full: false,
      onBatch: () => {
        if (fired) return;
        fired = true;
        deleteConversation(x);
        findme = say(y, "findme please").id;
        say(y, "second new");
        say(y, "third new");
      },
    });
    expect(fired).toBe(true);
    for (let i = 0; i < 3; i++) search.writer.sync({ full: false });
    expect(idsOf("findme")).toEqual([findme]);
    expect(idsOf("second")).toHaveLength(1);
    expect(idsOf("third")).toHaveLength(1);
  });

  it("keeps the messages that take the row numbers of a deleted conversation's queued reply, on the first build", () => {
    const y = world.group("y");
    const x = world.group("x");
    for (let i = 0; i < 5; i++) say(y, `filler ${i}`);
    const asked = say(x, "old words in x");
    world.timeline.queueReply(x, "ada", asked);

    let fired = false;
    let findme: string | undefined;
    search.writer.sync({
      full: false,
      onBatch: () => {
        if (fired) return;
        fired = true;
        deleteConversation(x);
        findme = say(y, "findme please").id;
        say(y, "second new");
      },
    });
    expect(fired).toBe(true);
    for (let i = 0; i < 3; i++) search.writer.sync({ full: false });
    expect(idsOf("findme")).toEqual([findme]);
    expect(idsOf("second")).toHaveLength(1);
  });

  it("keeps the messages that take the row numbers of a held message taken back and of its replies, with pending rows in the index", () => {
    const busy = world.group("busy");
    const g = world.group("g");
    for (let i = 0; i < 198; i++)
      world.timeline.append({
        conversationId: busy,
        kind: "message",
        author: "user",
        text: `waiting ${i}`,
        data: { held: true },
      });
    const held = world.timeline.append({
      conversationId: g,
      kind: "message",
      author: "user",
      text: "take me back",
      data: { held: true },
    });
    world.timeline.queueReply(g, "ada", held);
    world.timeline.queueReply(g, "bob", held);
    search.writer.sync({ full: true });
    world.timeline.queueReply(g, "cy", held);

    let calls = 0;
    let recalled: boolean | undefined;
    const fresh: string[] = [];
    search.writer.sync({
      full: false,
      onBatch: () => {
        calls += 1;
        if (calls === 1) recalled = world.timeline.recall(held.id);
        if (calls === 2)
          for (let i = 0; i < 4; i++) fresh.push(say(g, `fresh${i}`).id);
      },
    });
    expect(recalled).toBe(true);
    expect(fresh).toHaveLength(4);
    for (let i = 0; i < 3; i++) search.writer.sync({ full: false });
    expect(idsOf("fresh")).toEqual([...fresh].reverse());
  });

  it("keeps the messages written while a full check runs, when a row is missing from the index", () => {
    const sorted = [
      world.group("1"),
      world.group("2"),
      world.group("3"),
    ].sort();
    const a = sorted[0]!;
    const l = sorted[1]!;
    const u = sorted[2]!;
    const firstA = say(a, "a0");
    say(a, "a1");
    say(a, "a2");
    for (let i = 0; i < 250; i++) say(l, `l${i}`);
    for (let i = 0; i < 3; i++) say(u, `u${i}`);
    world.timeline.append({
      conversationId: u,
      kind: "message",
      author: "user",
      text: "held",
      data: { held: true },
    });
    search.writer.sync({ full: true });
    const holeRow = world.db
      .query<{ r: number }, [string]>(
        "SELECT rowid AS r FROM message WHERE id = ?",
      )
      .get(firstA.id)!.r;
    indexExec("DELETE FROM f WHERE rowid = ?", [holeRow]);
    indexExec("DELETE FROM doc WHERE rowid = ?", [holeRow]);

    let calls = 0;
    let lost: string | undefined;
    let later: string | undefined;
    search.writer.sync({
      full: true,
      onBatch: () => {
        calls += 1;
        if (calls === 2) {
          lost = say(a, "lostmessage").id;
          later = say(u, "laterinu").id;
        }
      },
    });
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(lost).toBeDefined();
    for (let i = 0; i < 3; i++) search.writer.sync({ full: false });
    expect(idsOf("lostmessage")).toEqual([lost]);
    expect(idsOf("laterinu")).toEqual([later]);
  });
});
