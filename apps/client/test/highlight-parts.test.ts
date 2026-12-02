import { expect, test } from "nsh/test";
import { highlightParts } from "../src/pages/chat/artifacts/filter";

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

test("a highlight never splits a surrogate pair, even when the query ends inside its folding", () => {
  expect(highlightParts("🄀 zero", "0")).toEqual([
    { text: "🄀", match: true },
    { text: " zero", match: false },
  ]);
});
