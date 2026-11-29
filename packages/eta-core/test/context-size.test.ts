import type { ContextPartStats } from "../src/types/events";
import { assistantMessage, fakeModels } from "@eta/core/testing";
import { describe, expect, it, vi } from "vitest";
import { Kernel, Runner } from "../src/index";
import { kernelOn } from "../src/types/events";

describe("context estimation", () => {
  it("does not serialize the image data during estimation", async () => {
    const content = [
      {
        type: "image" as const,
        data: "A".repeat(10000),
        mimeType: "image/png",
      },
    ];
    const kernel = Kernel.create();
    const runner = new Runner(kernel, {
      models: fakeModels([assistantMessage()]),
      initialTranscript: [{ role: "user", content, timestamp: 0 }],
    });
    const stringify = vi.spyOn(JSON, "stringify");
    try {
      await runner.run();
      expect(
        stringify.mock.calls.some(
          ([value]) =>
            Array.isArray(value) &&
            value.some((part) => part?.data === content[0]!.data),
        ),
      ).toBe(false);
    } finally {
      stringify.mockRestore();
      await kernel.dispose();
    }
  });

  it("matches JSON lengths after content changes, including escaped image data", async () => {
    const content = [
      { type: "text", text: "hello" },
      { type: "image", data: "A".repeat(10000), mimeType: "image/png" },
    ];
    const message = {
      role: "user" as const,
      content: content as never,
      timestamp: 0,
    };
    const kernel = Kernel.create();
    const runner = new Runner(kernel, {
      models: fakeModels([
        assistantMessage(),
        assistantMessage(),
        assistantMessage(),
      ]),
      initialTranscript: [message],
    });
    const estimates: ContextPartStats[] = [];
    const off = kernelOn(kernel.ctx)("turn:start", (event) =>
      estimates.push(event.contextParts),
    );
    for (const data of ["A".repeat(10000), "short", 'escaped"\\\n']) {
      content[1]!.data = data;
      await runner.run();
      expect(estimates.at(-1)!.user).toBe(
        Math.ceil(JSON.stringify(content).length / 4),
      );
    }
    off();
    await kernel.dispose();
  });
});
