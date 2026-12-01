import { describe, expect, it } from "vitest";
import { fold } from "../src/search/fold";
import { between, pick, seededRandom } from "./support/search-world";

const SAMPLE_RANGES: readonly [number, number][] = [
  [0x20, 0x7e],
  [0x3000, 0x30ff],
  [0xff00, 0xffef],
  [0xfb00, 0xfb06],
  [0x0300, 0x036f],
  [0x0130, 0x0130],
  [0x1e9e, 0x1e9e],
  [0x4e00, 0x4fff],
  [0x1f600, 0x1f64f],
];

function randomCodePoint(rng: () => number): string {
  const [low, high] = pick(rng, SAMPLE_RANGES);
  return String.fromCodePoint(between(rng, low, high));
}

describe("fold", () => {
  it("folds full-width letters, ligatures and punctuation to their NFKC forms, in lower case", () => {
    expect(fold("Ａ")).toBe("a");
    expect(fold("ＨＥＬＬＯ")).toBe("hello");
    expect(fold("ﬁ")).toBe("fi");
    expect(fold("，")).toBe(",");
    expect(fold("中文ABC")).toBe("中文abc");
  });

  it("lets a character expand into more than one character when its lower case does", () => {
    expect(fold("İ")).toBe("i̇");
    expect(fold("İstanbul")).toBe("i̇stanbul");
  });

  it("is the concatenation of each code point folded on its own", () => {
    const rng = seededRandom(7);
    for (let round = 0; round < 300; round++) {
      let text = "";
      const length = between(rng, 0, 40);
      for (let i = 0; i < length; i++) text += randomCodePoint(rng);
      const expected = [...text]
        .map((char) => char.normalize("NFKC").toLowerCase())
        .join("");
      expect(fold(text)).toBe(expected);
    }
  });

  it("leaves text alone when nothing in it folds", () => {
    expect(fold("中文 a1,.")).toBe("中文 a1,.");
    expect(fold("")).toBe("");
  });
});
