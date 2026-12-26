/** What a draft with folded pastes is sent as. */
import { describe, expect, it } from "vitest";
import { outgoing } from "../../src/ext/conversation/composer/paste";

const marker = (id: number, lines: number) => `[paste #${id} +${lines} lines]`;
const block = (lines: number) =>
  Array.from({ length: lines }, (_, i) => `row ${i + 1}`).join("\n");

describe("expanding for sending", () => {
  const first = block(11);
  const second = block(12);

  it("puts every paste back and says where each sits, in UTF-16 offsets", () => {
    const sent = outgoing(
      `中${marker(1, 11)}👍🏽 and ${marker(2, 12)}end`,
      new Map([
        [1, first],
        [2, second],
      ]),
    );
    expect(sent.text).toBe(`中${first}👍🏽 and ${second}end`);
    const secondStart = 1 + first.length + 4 + 5;
    expect(sent.pastes).toEqual([
      [1, 1 + first.length],
      [secondStart, secondStart + second.length],
    ]);
  });

  it("trims the text as the host stores it, and the ranges with it", () => {
    const sent = outgoing(`  \n ${marker(1, 11)}  `, new Map([[1, first]]));
    expect(sent).toEqual({ text: first, pastes: [[0, first.length]] });
  });

  it("cuts a range to the trimmed text when the paste itself starts or ends in spaces", () => {
    const padded = `  ${first}\n  `;
    const sent = outgoing(marker(1, 13), new Map([[1, padded]]));
    expect(sent).toEqual({
      text: padded.trim(),
      pastes: [[0, padded.trim().length]],
    });
  });

  it("counts characters in a marker, and leaves a marker nothing was pasted for as typed", () => {
    const long = "x".repeat(1200);
    expect(outgoing("[paste #1 1200 chars]", new Map([[1, long]]))).toEqual({
      text: long,
      pastes: [[0, long.length]],
    });
    expect(outgoing(marker(7, 3), new Map())).toEqual({
      text: marker(7, 3),
      pastes: [],
    });
  });
});
