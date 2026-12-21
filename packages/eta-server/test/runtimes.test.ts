/**
 * Several sets of runtimes as one (`composeRuntimes`): each answers for its own ids, and the
 * catalog is every set's, one after another.
 */
import type { AgentRuntimeInfo } from "@eta/client-contracts";
import type { SessionRuntime, SessionRuntimeInput } from "../src/index";
import { describe, expect, it } from "vitest";
import {
  composeRuntimes,
  ETA_HARNESS_CAPABILITIES,
  resolvePluginDeliveryTier,
} from "../src/index";

const info = (id: string): AgentRuntimeInfo =>
  ({ id, label: id, status: "available", models: [] }) as AgentRuntimeInfo;

function part(ids: string[], list?: () => Promise<AgentRuntimeInfo[]>) {
  const opened: string[] = [];
  return {
    opened,
    open: (input: SessionRuntimeInput) => {
      if (!ids.includes(input.runtime)) return undefined;
      opened.push(input.runtime);
      return { dispose: async () => undefined } as unknown as SessionRuntime;
    },
    ...(list === undefined ? {} : { catalog: { list } }),
  };
}

const input = (runtime: string) => ({ runtime }) as SessionRuntimeInput;

describe("composeRuntimes", () => {
  it("asks each set in turn, and the first that answers takes the session", () => {
    const first = part(["claude", "both"]);
    const second = part(["acp.fake", "both"]);
    const runtimes = composeRuntimes([first, second]);
    expect(runtimes.open(input("claude"))).toBeDefined();
    expect(runtimes.open(input("acp.fake"))).toBeDefined();
    expect(runtimes.open(input("both"))).toBeDefined();
    expect(runtimes.open(input("nobody"))).toBeUndefined();
    expect(first.opened).toEqual(["claude", "both"]);
    expect(second.opened).toEqual(["acp.fake"]);
  });

  it("lists every set's runtimes in order, without the set whose listing failed", async () => {
    const asked: boolean[] = [];
    const runtimes = composeRuntimes([
      part([], async () => [info("claude"), info("codex")]),
      part([]),
      part([], async () => {
        throw new Error("down");
      }),
      {
        open: () => undefined,
        catalog: {
          list: async (fresh) => {
            asked.push(fresh === true);
            return [info("acp.fake")];
          },
        },
      },
    ]);
    expect((await runtimes.catalog.list()).map((entry) => entry.id)).toEqual([
      "claude",
      "codex",
      "acp.fake",
    ]);
    await runtimes.catalog.list(true);
    expect(asked).toEqual([false, true]);
  });

  it("forwards capabilities(runtime) and resolves Tier 1 vs Tier 2 from explicit metadata", () => {
    const first = {
      ...part(["codex"]),
      capabilities: (runtime: string) =>
        runtime === "codex"
          ? { nativeSkills: true, nativeMcp: true, supportsHttpMcp: true }
          : undefined,
    };
    const second = {
      ...part(["acp.stdio"]),
      capabilities: (runtime: string) =>
        runtime === "acp.stdio"
          ? { nativeSkills: false, nativeMcp: false, supportsHttpMcp: false }
          : undefined,
    };
    const runtimes = composeRuntimes([first, second]);
    expect(runtimes.capabilities?.("codex")).toEqual({
      nativeSkills: true,
      nativeMcp: true,
      supportsHttpMcp: true,
    });
    expect(runtimes.capabilities?.("acp.stdio")).toEqual({
      nativeSkills: false,
      nativeMcp: false,
      supportsHttpMcp: false,
    });
    expect(runtimes.capabilities?.("missing")).toBeUndefined();

    expect(
      resolvePluginDeliveryTier({ capabilities: ETA_HARNESS_CAPABILITIES }),
    ).toBe("tier1");
    expect(
      resolvePluginDeliveryTier({
        capabilities: {
          nativeSkills: true,
          nativeMcp: true,
          supportsHttpMcp: false,
        },
      }),
    ).toBe("tier1");
    expect(
      resolvePluginDeliveryTier({
        capabilities: {
          nativeSkills: false,
          nativeMcp: true,
          supportsHttpMcp: true,
        },
      }),
    ).toBe("tier2");
    expect(
      resolvePluginDeliveryTier({
        capabilities: {
          nativeSkills: true,
          nativeMcp: false,
          supportsHttpMcp: false,
        },
      }),
    ).toBe("tier2");
    expect(
      resolvePluginDeliveryTier({
        capabilities: ETA_HARNESS_CAPABILITIES,
        machineScope: "remote",
      }),
    ).toBe("tier2");
  });
});
