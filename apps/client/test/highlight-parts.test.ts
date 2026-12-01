import { expect, test } from "nsh/test";
import { highlightParts } from "../src/pages/chat/artifacts/filter";

test("a query is folded one code point at a time, as the host folds a message", () => {
  expect(highlightParts("café au lait", "café")).toEqual([
    { text: "café au lait", match: false },
  ]);
});

test("a decomposed title matches a decomposed query", () => {
  expect(highlightParts("café au lait", "café")).toEqual([
    { text: "café", match: true },
    { text: " au lait", match: false },
  ]);
});

test("full-width letters match an ASCII query, and an ASCII title a full-width query", () => {
  expect(highlightParts("Ｓｈｉｐ it", "ship")).toEqual([
    { text: "Ｓｈｉｐ", match: true },
    { text: " it", match: false },
  ]);
  expect(highlightParts("Ship it", "Ｓｈｉｐ")).toEqual([
    { text: "Ship", match: true },
    { text: " it", match: false },
  ]);
});

test("a character that folds to several letters is highlighted once, however often the query falls in it", () => {
  expect(highlightParts("第Ⅲ章 introduction", "i")).toEqual([
    { text: "第", match: false },
    { text: "Ⅲ", match: true },
    { text: "章 ", match: false },
    { text: "i", match: true },
    { text: "ntroduct", match: false },
    { text: "i", match: true },
    { text: "on", match: false },
  ]);
});

test("an ellipsis that folds to three dots is highlighted whole, once", () => {
  expect(highlightParts("等等……好", ".")).toEqual([
    { text: "等等", match: false },
    { text: "…", match: true },
    { text: "…", match: true },
    { text: "好", match: false },
  ]);
});

test("a unit that folds to two letters is highlighted once, and the plain letters after it are marked one by one", () => {
  expect(highlightParts("长 5㎜ mm", "m")).toEqual([
    { text: "长 5", match: false },
    { text: "㎜", match: true },
    { text: " ", match: false },
    { text: "m", match: true },
    { text: "m", match: true },
  ]);
});

test("a highlight never splits a surrogate pair, even when the query ends inside its folding", () => {
  expect(highlightParts("🄀 zero", "0")).toEqual([
    { text: "🄀", match: true },
    { text: " zero", match: false },
  ]);
});

const loneSurrogate =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const titlePieces = [
  "a",
  "i",
  "m",
  "e",
  " ",
  "Ⅲ",
  "Ⅱ",
  "㎜",
  "…",
  ".",
  "ｉ",
  "Ｍ",
  "①",
  "ⓐ",
  "🄀",
  "𝐢",
  "ﬁ",
  "0",
  "章",
  "́",
];

const queryPieces = [
  "i",
  "m",
  ".",
  "0",
  "a",
  "e",
  "ｉ",
  "Ｍ",
  "ii",
  "mm",
  "…",
  "ﬁ",
  "fi",
  "🄀",
  " ",
  "ⅰ",
];

test("for a seeded batch of titles and queries, the parts read back to the title and never split a code point", () => {
  const next = seeded(20_260_501);
  const pick = (pieces: string[]) =>
    pieces[Math.floor(next() * pieces.length)]!;
  const cases = Array.from({ length: 600 }, () => {
    const title = Array.from({ length: 1 + Math.floor(next() * 12) }, () =>
      pick(titlePieces),
    ).join("");
    const query = Array.from({ length: 1 + Math.floor(next() * 3) }, () =>
      pick(queryPieces),
    ).join("");
    return { title, query };
  });
  const broken = cases.flatMap(({ title, query }) => {
    const parts = highlightParts(title, query);
    const readBack = parts.map((part) => part.text).join("");
    const splits = parts.some((part) => loneSurrogate.test(part.text));
    return readBack === title && !splits ? [] : [{ title, query, readBack }];
  });
  expect(broken).toEqual([]);
});
