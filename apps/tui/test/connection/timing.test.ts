/** A timing value not given, or written out as undefined, is the default. */
import { describe, expect, it } from "xmas:test";
import { DEFAULT_TIMING, resolveTiming } from "../../src/connection/controller";

describe("resolveTiming with values set to undefined", () => {
  it("keeps the default for a value given as undefined", () => {
    const timing = resolveTiming({ giveUpMs: undefined, maxRetryMs: 50 });
    // 15 seconds: the grace period the architecture document names.
    expect(timing.giveUpMs).toBe(15_000);
    expect(timing).toEqual({ ...DEFAULT_TIMING, maxRetryMs: 50 });
    expect(resolveTiming(undefined)).toEqual(DEFAULT_TIMING);
    expect(resolveTiming({})).toEqual(DEFAULT_TIMING);
  });
});
