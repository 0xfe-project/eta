/** Which reply's steps the toggle key folds or unfolds. */
import type { TranscriptItem } from "../../src/ext/conversation/contract";
import { describe, expect, it } from "vitest";
import { turnToToggle } from "../../src/ext/conversation/transcript/turns";

const stepsItem = (row: string, steps: string[] = []): TranscriptItem => ({
  kind: "steps",
  key: `${row}:steps`,
  replying: false,
  keepsSentence: false,
  steps: steps.map((key) => ({
    kind: "thinking",
    key,
    text: "t",
    streaming: false,
  })),
});
const text = (key: string): TranscriptItem => ({
  kind: "text",
  key,
  text: key,
  streaming: false,
});

describe("the toggle key", () => {
  it("takes the lowest steps line on screen over a newer one below the screen", () => {
    const items = [stepsItem("a"), text("x"), stepsItem("b")];
    expect(turnToToggle(items, [0, 1])).toBe("a:steps");
    expect(turnToToggle(items, [0, 1, 2])).toBe("b:steps");
  });

  it("takes the reply whose unfolded step is on screen when no steps line is", () => {
    const items = [stepsItem("a", ["a:t1"]), text("a:t1"), stepsItem("b")];
    expect(turnToToggle(items, [1])).toBe("a:steps");
  });

  it("takes the newest steps line with neither on screen, and none without any", () => {
    const items = [stepsItem("a"), stepsItem("b"), text("x")];
    expect(turnToToggle(items, [2])).toBe("b:steps");
    expect(turnToToggle([text("x")], [0])).toBeUndefined();
  });
});
