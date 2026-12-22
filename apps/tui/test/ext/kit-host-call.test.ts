import { describe, expect, it } from "vitest";
import { createHostCall } from "../../src/ext/kit/host-call";
import { flush } from "../ui-support/render";

describe("createHostCall", () => {
  it("runs one call at a time and keeps its failure in the current language", async () => {
    let locale: "en" | "zh" = "en";
    let changes = 0;
    const call = createHostCall(
      () => locale,
      () => {
        changes += 1;
      },
      () => {},
    );
    let fail: (error: Error) => void = () => {};
    const started = call.run(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    );
    expect(started).toBe(true);
    expect(call.busy).toBe(true);
    expect(call.run(async () => 1)).toBe(false);
    locale = "zh";
    fail(new Error("no"));
    await flush();
    expect(call.busy).toBe(false);
    expect(call.error).toBe("Error: no");
    expect(changes).toBeGreaterThanOrEqual(2);
  });

  it("clears the error when the next call starts, and hands the answer to onDone", async () => {
    const call = createHostCall(
      () => "en",
      () => {},
      () => {},
    );
    call.run(() => {
      throw new Error("at once");
    });
    await flush();
    expect(call.error).toBe("Error: at once");
    const answers: number[] = [];
    call.run(
      async () => 7,
      (value) => answers.push(value),
    );
    expect(call.error).toBeUndefined();
    await flush();
    expect(answers).toEqual([7]);
  });

  it("hands the failure of a call the user left to the notice, and keeps it off the screen", async () => {
    const told: string[] = [];
    const call = createHostCall(
      () => "en",
      () => {},
      (error) => told.push(error),
    );
    let fail: (error: Error) => void = () => {};
    const held = () =>
      new Promise((_, reject) => {
        fail = reject;
      });
    call.leave();
    call.run(held);
    expect(call.left).toBe(false);
    call.leave();
    expect(call.left).toBe(true);
    fail(new Error("gone"));
    await flush();
    expect(told).toEqual(["Error: gone"]);
    expect(call.error).toBeUndefined();
    expect(call.busy).toBe(false);

    call.run(held);
    expect(call.left).toBe(false);
    fail(new Error("seen"));
    await flush();
    expect(call.error).toBe("Error: seen");
    expect(told).toEqual(["Error: gone"]);
  });
});
