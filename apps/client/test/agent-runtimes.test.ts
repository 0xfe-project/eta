import type { AgentRuntimeInfo, MachineView } from "@eta/client-contracts";
import { describe, expect, test } from "nsh/test";
import {
  externalModelDisplayValue,
  externalModelPickerState,
  normalizeRuntimeMachineId,
  preferredMachineId,
  runtimeLabelFor,
  runtimeListFor,
  runtimeReason,
} from "../src/shared/agent-runtimes";

const now = Date.now();
const machine = (
  id: string,
  name: string,
  kind: MachineView["kind"],
): MachineView => ({
  id,
  name,
  kind,
  status: "online",
  fingerprint: null,
  home: null,
  os: "linux",
  maxActiveRuns: 2,
  createdAt: now,
  lastSeenAt: now,
  version: null,
  platform: "linux-x64",
  install: null,
  protocol: null,
  updateError: null,
  tailnetNode: null,
  build: null,
});

const claudeWithModels: AgentRuntimeInfo = {
  id: "claude",
  label: "Claude Code",
  status: "available",
  models: [
    { id: "sonnet", name: "Sonnet", default: true, efforts: ["low", "high"] },
    { id: "opus", name: "Opus", default: false, efforts: [] },
  ],
};

const opencodeEmpty: AgentRuntimeInfo = {
  id: "opencode",
  label: "OpenCode",
  status: "available",
  models: [],
};

const piMissing: AgentRuntimeInfo = {
  id: "pi",
  label: "Pi",
  status: "missing",
  models: [],
};

describe("shared/agent-runtimes", () => {
  test("externalModelPickerState distinguishes loading, error, select, and input", () => {
    expect(externalModelPickerState(undefined, false, "claude")).toBe(
      "loading",
    );
    expect(externalModelPickerState([claudeWithModels], true, "claude")).toBe(
      "loading",
    );
    expect(externalModelPickerState(null, false, "claude")).toBe("error");
    expect(externalModelPickerState([claudeWithModels], false, "claude")).toBe(
      "select",
    );
    expect(externalModelPickerState([opencodeEmpty], false, "opencode")).toBe(
      "input",
    );
    expect(externalModelPickerState([], false, "claude")).toBe("input");
  });

  test("preferredMachineId prefers primary machine then first available", () => {
    expect(
      preferredMachineId([
        machine("m-daemon", "gpu", "daemon"),
        machine("m-primary", "studio", "primary"),
      ]),
    ).toBe("m-primary");
    expect(preferredMachineId([machine("m-daemon", "gpu", "daemon")])).toBe(
      "m-daemon",
    );
    expect(preferredMachineId([])).toBeNull();
  });

  test("normalizeRuntimeMachineId maps empty and primary machine IDs to null", () => {
    const list = [
      machine("m-primary", "studio", "primary"),
      machine("m-daemon", "gpu", "daemon"),
    ];
    expect(normalizeRuntimeMachineId("", list)).toBeNull();
    expect(normalizeRuntimeMachineId(null, list)).toBeNull();
    expect(normalizeRuntimeMachineId(undefined, list)).toBeNull();
    expect(normalizeRuntimeMachineId("m-primary", list)).toBeNull();
    expect(normalizeRuntimeMachineId("m-daemon", list)).toBe("m-daemon");
    expect(normalizeRuntimeMachineId("m-daemon", [])).toBe("m-daemon");
  });

  test("runtimeListFor places available runtimes before unavailable ones", () => {
    const list = runtimeListFor([piMissing, claudeWithModels], "eta");
    expect(list.indexOf("claude")).toBeLessThan(list.indexOf("pi"));
    expect(list).toContain("minimax-code");
    expect(list).toContain("muse");
    expect(list).toContain("omp");
    expect(list).toContain("vibe");
    expect(runtimeReason(piMissing)).toBe("missing");
    expect(runtimeLabelFor("claude", [claudeWithModels], "Built-in")).toBe(
      "Claude Code",
    );
    expect(runtimeLabelFor("minimax-code", [], "Built-in")).toBe(
      "MiniMax Code",
    );
    expect(runtimeLabelFor("eta", [claudeWithModels], "Built-in")).toBe(
      "Built-in",
    );
  });

  test("externalModelDisplayValue resolves friendly model name or falls back", () => {
    expect(
      externalModelDisplayValue(
        "claude",
        "claude:opus",
        claudeWithModels.models,
        "Runtime default",
      ),
    ).toBe("Opus");
    expect(
      externalModelDisplayValue(
        "claude",
        "",
        claudeWithModels.models,
        "Runtime default",
      ),
    ).toBe("Runtime default");
  });
});
