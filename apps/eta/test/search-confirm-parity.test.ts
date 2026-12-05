import { describe, expect, it } from "xmas:test";
import { fold } from "../src/search/fold";

function referencePiece(char: string): string {
  if (char.length === 1 && char.charCodeAt(0) < 0x80) return char.toLowerCase();
  return char.normalize("NFKC").toLowerCase();
}

function referenceFold(text: string): string {
  let out = "";
  for (const char of text) out += referencePiece(char);
  return out;
}

describe("fold agrees with the per-code-point rule it replaced", () => {
  it("agrees on every code point, lone surrogates included", () => {
    const mismatches: number[] = [];
    for (let codePoint = 0; codePoint <= 0x10ffff; codePoint += 1) {
      const char = String.fromCodePoint(codePoint);
      if (fold(char) !== referenceFold(char)) mismatches.push(codePoint);
    }
    expect(mismatches).toEqual([]);
  });
});
