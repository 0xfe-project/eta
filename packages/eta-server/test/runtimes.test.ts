/**
 * Several sets of runtimes as one (`composeRuntimes`): each answers for its own ids, and the
 * catalog is every set's, one after another.
 */
import type { AgentRuntimeInfo } from "@eta/client-contracts";
import type { KernelTool } from "@eta/core";
import type { SessionRuntime, SessionRuntimeInput } from "../src/index";
import { assistantMessage, fakeModels } from "@eta/core/testing";
import { describe, expect, it } from "vitest";
import {
  composeRuntimes,
  ETA_HARNESS_CAPABILITIES,
  MemorySessionStore,
  resolvePluginDeliveryTier,
  SessionManager,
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

  it("keeps eta_plugin offered and omits extras.skills on machineScope remote even for capable runtimes", async () => {
    let captured: SessionRuntimeInput | undefined;
    let negotiatedTools: readonly string[] = [];
    let negotiatedPrompt: string | undefined;
    const manager = new SessionManager({
      store: new MemorySessionStore(),
      machineScope: "remote",
      modelsFor: () => fakeModels([assistantMessage({ content: [] })]),
      platformFor: () => ({
        cwd: "/remote/project",
        home: "/remote",
        memoryTarget: "/remote/project/.eta/MEMORY.md",
        memoryExists: false,
        etaPlatform: {
          baseline: ["Use Eta Platform rules."],
          skills: [{ name: "artifact-report", description: "HTML reports." }],
        },
      }),
      runtimeExtrasFor: async () => ({
        skills: "<available_skills>SHOULD-NOT-APPEAR</available_skills>",
      }),
      sessionTools: () => [
        {
          name: "eta_plugin",
          description: "Access Eta plugins.",
          parameters: { type: "object", properties: {} },
          execute: async () => ({ content: [{ type: "text", text: "ok" }] }),
        } as KernelTool,
      ],
      runtimes: {
        capabilities: () => ETA_HARNESS_CAPABILITIES,
        open: (runtimeInput) => {
          captured = runtimeInput;
          return {
            models: fakeModels([]),
            delegate: {
              run: async () => {
                await runtimeInput.onCapabilities?.(ETA_HARNESS_CAPABILITIES);
                negotiatedTools = runtimeInput.hostTools();
                negotiatedPrompt = runtimeInput.agentPrompt();
                return { status: "completed" as const };
              },
            },
            dispose: async () => undefined,
          };
        },
      },
    });

    const managed = await manager.create({
      cwd: "/remote/project",
      runtime: "claude",
    });
    expect(captured).toBeDefined();
    expect(captured!.hostTools()).toContain("eta_plugin");
    const promptBefore = captured!.agentPrompt() ?? "";
    expect(promptBefore).toContain("eta_plugin");
    expect(promptBefore).toContain("artifact-report");
    expect(promptBefore).not.toContain("SHOULD-NOT-APPEAR");

    await managed.session.runner.run();
    expect(negotiatedTools).toContain("eta_plugin");
    expect(negotiatedPrompt).toContain(
      "read the full `SKILL.md` on demand via `eta_plugin` `read_skill`",
    );
    expect(negotiatedPrompt).not.toContain("SHOULD-NOT-APPEAR");
    await manager.closeAll();
  });
});
