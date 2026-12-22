/**
 * The reasoning level an ACP agent is asked for (`models.ts`): a level it offers goes as it is,
 * `ultra` included and never turned into `max`; one it does not offer goes as nothing. Per-model
 * efforts stay scoped to the model they were observed on.
 */
import type { AcpChoices } from "../src/models";
import { thinkingLevelsFor } from "@eta/core";
import { describe, expect, it } from "vitest";
import {
  acpModels,
  effortFor,
  mergeLearnedModels,
  modelsOf,
} from "../src/models";

describe("effortFor on an ACP agent", () => {
  it("passes `ultra` to an agent that offers it", () => {
    expect(effortFor("ultra", ["low", "high", "max", "ultra"])).toBe("ultra");
  });

  it("passes nothing for `ultra` to an agent that does not offer it, never `max`", () => {
    expect(effortFor("ultra", ["low", "high", "max"])).toBeUndefined();
  });

  it("asks for the agent's off switch at `off`, and nothing where it has none", () => {
    expect(effortFor("off", ["none", "low"])).toBe("none");
    expect(effortFor("off", ["off", "high"])).toBe("off");
    expect(effortFor("off", ["low", "high"])).toBeUndefined();
  });

  it("offers `ultra` as a thinking level only where the agent lists it", () => {
    const levels = (efforts: string[]) =>
      thinkingLevelsFor(
        acpModels("acp.probe", () => [
          { id: "m", name: "M", default: true, efforts },
        ]).getModel("acp.probe", "m"),
      );
    expect(levels(["low", "max", "ultra"])).toContain("ultra");
    expect(levels(["low", "max"])).not.toContain("ultra");
  });
});

describe("per-model efforts in modelsOf, mergeLearnedModels, and acpModels", () => {
  const modelChoices = (
    current: string,
    effortValues?: readonly string[],
  ): AcpChoices => ({
    model: {
      configId: "model",
      current,
      values: [
        { value: "plain", name: "Plain" },
        { value: "flash", name: "Flash" },
        { value: "pro", name: "Pro" },
      ],
    },
    ...(effortValues === undefined
      ? {}
      : {
          effort: {
            configId: "reasoning_effort",
            current: effortValues[0] ?? "",
            values: effortValues.map((value) => ({ value, name: value })),
          },
        }),
  });

  it("attaches single-snapshot efforts only to the active model and marks others unknown", () => {
    expect(modelsOf(modelChoices("plain"))).toEqual([
      { id: "plain", name: "Plain", default: true, efforts: [] },
      {
        id: "flash",
        name: "Flash",
        default: false,
        efforts: [],
        effortsUnknown: true,
      },
      {
        id: "pro",
        name: "Pro",
        default: false,
        efforts: [],
        effortsUnknown: true,
      },
    ]);
  });

  it("uses the probed per-model map and marks only unprobed models unknown", () => {
    const observed = new Map<string, readonly string[]>([
      ["plain", []],
      ["flash", ["low", "medium", "high", "max"]],
    ]);
    expect(modelsOf(modelChoices("plain"), observed)).toEqual([
      { id: "plain", name: "Plain", default: true, efforts: [] },
      {
        id: "flash",
        name: "Flash",
        default: false,
        efforts: ["low", "medium", "high", "max"],
      },
      {
        id: "pro",
        name: "Pro",
        default: false,
        efforts: [],
        effortsUnknown: true,
      },
    ]);
  });

  it("merges live session observations without clobbering other models or the default flag", () => {
    const probed = modelsOf(
      modelChoices("plain"),
      new Map<string, readonly string[]>([
        ["plain", []],
        ["flash", ["low", "medium", "high", "max"]],
        ["pro", ["low", "high"]],
      ]),
    );
    // Switching a live session to `flash` updates `flash` only and keeps `plain` as default.
    const afterFlash = mergeLearnedModels(
      probed,
      modelChoices("flash", ["low", "high", "max"]),
    );
    expect(afterFlash).toEqual([
      { id: "plain", name: "Plain", default: true, efforts: [] },
      {
        id: "flash",
        name: "Flash",
        default: false,
        efforts: ["low", "high", "max"],
      },
      { id: "pro", name: "Pro", default: false, efforts: ["low", "high"] },
    ]);
    // A session opening on `plain` (no thought_level) does not wipe out `flash` or `pro`.
    const afterPlain = mergeLearnedModels(afterFlash, modelChoices("plain"));
    expect(afterPlain).toEqual(afterFlash);
    // An update without a `model` choice leaves cached models untouched.
    expect(mergeLearnedModels(afterFlash, {})).toEqual(afterFlash);
  });

  it("resolves `default` and treats `effortsUnknown` as unconstrained in acpModels", () => {
    const layer = acpModels("acp.probe", () => [
      { id: "plain", name: "Plain", default: true, efforts: [] },
      {
        id: "unprobed",
        name: "Unprobed",
        default: false,
        efforts: [],
        effortsUnknown: true,
      },
    ]);
    expect(thinkingLevelsFor(layer.getModel("acp.probe", "default"))).toEqual([
      "off",
    ]);
    expect(
      thinkingLevelsFor(layer.getModel("acp.probe", "unprobed")),
    ).toContain("high");
  });
});
