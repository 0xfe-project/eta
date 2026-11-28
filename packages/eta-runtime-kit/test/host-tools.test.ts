import type { KernelTool, RunDelegateContext } from "@eta/core";
import { describe, expect, it } from "vitest";
import { HostTools } from "../src/host-tools";

const dummyTool = {
  name: "list_tasks",
  description: "list tasks",
  parameters: { type: "object", properties: {} },
  execute: () => ({ content: [{ type: "text", text: "done" }] }),
} as unknown as KernelTool;

const fakeContext = (): RunDelegateContext =>
  ({
    tools: () => [dummyTool],
  }) as unknown as RunDelegateContext;

describe("host tools close lifecycle", () => {
  it("refuses to bind a listener after close and closes an in-flight serve", async () => {
    const host = new HostTools({
      offered: () => ["list_tasks"],
      call: () => Promise.resolve({ content: [{ type: "text", text: "ok" }] }),
    });
    const pendingServe = host.serve(fakeContext());
    const closing = host.close();
    const [server] = await Promise.all([pendingServe, closing]);

    if (server !== undefined) {
      await expect(fetch(server.url)).rejects.toThrow();
    }
    expect(await host.serve(fakeContext())).toBeUndefined();
  });
});
