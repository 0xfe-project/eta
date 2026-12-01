import { Database } from "bun:sqlite";
import { describe, expect, it } from "vitest";
import { ensureSchema } from "../src/search/schema";
import { IndexTokens, queryTerms } from "../src/search/tokens";

describe("index tokens", () => {
  const tokens = new IndexTokens();

  it("writes a hexagram symbol as the rest, so it cuts a han run instead of joining it", () => {
    expect(tokens.tokensOf("甲䷀乙")).toBe("甲 qx4dc0 乙");
    expect(tokens.tokensOf("䷿")).toBe("qx4dff");
  });

  it("writes each position's fragment: a han character as itself, two at most in a han run", () => {
    expect(tokens.tokensOf("中文").split(" ")).toEqual(["中文", "文"]);
    expect(tokens.tokensOf("中文字").split(" ")).toEqual([
      "中文",
      "文字",
      "字",
    ]);
  });

  it("starts a new run at each change between han and the rest, and cuts the rest at three", () => {
    expect(tokens.tokensOf("中a").split(" ")).toEqual(["中", "a"]);
    expect(tokens.tokensOf("a q\n").split(" ")).toEqual([
      "aqsqq",
      "qsqqqn",
      "qqqn",
      "qn",
    ]);
  });

  it("encodes q doubled, space and newline as two letters, and any other unit as qx and four hex digits", () => {
    expect(tokens.tokensOf("q").split(" ")).toEqual(["qq"]);
    expect(tokens.tokensOf("é").split(" ")).toEqual(["qx00e9"]);
    expect(tokens.tokensOf("😀").split(" ")).toEqual([
      "qxd83dqxde00",
      "qxde00",
    ]);
    expect(tokens.tokensOf("100%").split(" ")).toEqual([
      "100",
      "00qx0025",
      "0qx0025",
      "qx0025",
    ]);
  });

  it("does not carry one message's tokens into the next, though the buffer is reused", () => {
    const long = `${"中文字测试".repeat(50)}hello world`;
    expect(tokens.tokensOf(long).length).toBeGreaterThan(
      tokens.tokensOf("x").length,
    );
    expect(tokens.tokensOf("x")).toBe("x");
    expect(tokens.tokensOf("中文")).toBe("中文 文");
  });
});

describe("query terms", () => {
  it("makes a whole han run of the exact length an exact word, and a shorter one a prefix word", () => {
    expect(queryTerms("中文")).toBe(`"中文"`);
    expect(queryTerms("中")).toBe(`"中"*`);
  });

  it("makes every window of the exact length of a longer run an exact word", () => {
    expect(queryTerms("中文字")).toBe(`"中文" AND "文字"`);
  });

  it("makes a non-han run exact in windows of three, and a shorter one a prefix", () => {
    expect(queryTerms("ab c")).toBe(`"abqs" AND "bqsc"`);
    expect(queryTerms("q")).toBe(`"qq"*`);
  });

  it("joins the runs of a query with AND", () => {
    expect(queryTerms("文hello")).toBe(`"文"* AND "hel" AND "ell" AND "llo"`);
  });

  it("makes a hexagram symbol a rest run, so a query across it is cut where the index cut it", () => {
    expect(queryTerms("甲䷀乙")).toBe(`"甲"* AND "qx4dc0"* AND "乙"*`);
  });
});

describe("the ends of the han ranges", () => {
  const tokens = new IndexTokens();

  it("writes 0x33ff as the rest and 0x3400 as han, at the start of extension A", () => {
    expect(tokens.tokensOf("㏿㐀")).toBe("qx33ff 㐀");
    expect(queryTerms("㏿㐀")).toBe(`"qx33ff"* AND "㐀"*`);
  });

  it("writes 0x4dbf as han and 0x4dc0 as the rest, at the end of extension A", () => {
    expect(tokens.tokensOf("䶿䷀")).toBe("䶿 qx4dc0");
    expect(queryTerms("䶿䷀")).toBe(`"䶿"* AND "qx4dc0"*`);
  });

  it("writes 0x4dff as the rest and 0x4e00 as han, at the start of the unified block", () => {
    expect(tokens.tokensOf("䷿一")).toBe("qx4dff 一");
    expect(queryTerms("䷿一")).toBe(`"qx4dff"* AND "一"*`);
  });

  it("writes 0x9fff as han and 0xa000 as the rest, at the end of the unified block", () => {
    expect(tokens.tokensOf("鿿ꀀ")).toBe("鿿 qxa000");
    expect(queryTerms("鿿ꀀ")).toBe(`"鿿"* AND "qxa000"*`);
  });
});

describe("every UTF-16 unit", () => {
  it("is found by its own query and by no other unit's, in a table set up the way the index sets it, for all 65536 units", () => {
    const db = new Database(":memory:");
    try {
      ensureSchema(db, "unit-test");
      const tokens = new IndexTokens();
      const insert = db.query("INSERT INTO f (rowid, t) VALUES (?, ?)");
      db.transaction(() => {
        for (let unit = 0; unit <= 0xffff; unit += 1)
          insert.run(unit, tokens.tokensOf(String.fromCharCode(unit)));
      })();
      const match = db.query<{ rowid: number }, [string]>(
        "SELECT rowid FROM f WHERE f MATCH ?",
      );
      const strays: string[] = [];
      for (let unit = 0; unit <= 0xffff; unit += 1) {
        const rowids = match
          .all(queryTerms(String.fromCharCode(unit)))
          .map((row) => row.rowid);
        if (rowids.length !== 1 || rowids[0] !== unit)
          strays.push(
            `${unit.toString(16).padStart(4, "0")}:${rowids.join(",")}`,
          );
      }
      expect(strays).toEqual([]);
    } finally {
      db.close();
    }
  });
});
