import type { LlmModel, ProvidersView } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { uiText } from "../src/i18n";
import {
  buildCaptainModelSelectOptions,
  buildCaptainThinkingSelectOptions,
  captainModelThinking,
  captainThinkingHint,
  listAvailableEtaModels,
  resolveCaptainEffortLabel,
  resolveCaptainModelLabel,
} from "../src/shared/captain-model";

const sonnet: LlmModel = {
  id: "claude-sonnet",
  connector: "anthropic",
  name: "Claude Sonnet",
  reasoning: true,
  reasoningEfforts: ["low", "medium", "high"],
  thinkingMode: "both",
  status: "available",
  available: true,
};

const tiny: LlmModel = {
  id: "tiny",
  connector: "openai",
  name: "Tiny",
  reasoning: false,
  status: "available",
  available: true,
};

const disabledModel: LlmModel = {
  id: "offline",
  connector: "openai",
  name: "Offline",
  reasoning: false,
  status: "unavailable",
  available: false,
};

const providersConfig: ProvidersView = {
  providers: [
    {
      id: "llm",
      name: "Gateway",
      kind: "gateway",
      models: [{ id: "ignored", name: "Ignored" }],
    },
    {
      id: "custom",
      name: "My Custom",
      kind: "openai-compatible",
      models: [
        {
          id: "reasoner-1",
          name: "Reasoner 1",
          reasoning: true,
          reasoningEfforts: ["low", "high"],
          thinkingMode: "only",
        },
        {
          id: "unnamed",
        },
      ],
    },
  ],
} as unknown as ProvidersView;

test("listAvailableEtaModels merges available gateway models and custom providers", () => {
  const models = listAvailableEtaModels(
    [sonnet, tiny, disabledModel],
    providersConfig,
  );

  expect(models.map((m) => [m.id, m.name, m.provider])).toEqual([
    ["llm:claude-sonnet", "Claude Sonnet", "Gateway"],
    ["llm:tiny", "Tiny", "Gateway"],
    ["custom:reasoner-1", "Reasoner 1", "My Custom"],
    ["custom:unnamed", "unnamed", "My Custom"],
  ]);
  expect(models[0]!.thinking.levels).toEqual(["off", "low", "medium", "high"]);
  expect(models[1]!.thinking).toEqual({ basis: "declared", levels: ["off"] });
  expect(models[2]!.thinking.levels).toEqual(["low", "high"]);
  expect(models[3]!.thinking).toEqual({ basis: "undeclared", levels: ["off"] });
});

test("captainModelThinking resolves known models and falls back for unknown IDs", () => {
  const models = listAvailableEtaModels([sonnet, tiny], providersConfig);

  expect(captainModelThinking(models, " llm:claude-sonnet ").levels).toEqual([
    "off",
    "low",
    "medium",
    "high",
  ]);
  expect(captainModelThinking(models, "llm:tiny")).toEqual({
    basis: "declared",
    levels: ["off"],
  });

  const unknown = captainModelThinking(models, "custom:unknown-model");
  expect(unknown.basis).toBe("unknown");
});

test("captainThinkingHint prioritizes cleared/unsupported warnings over basis notes", () => {
  const models = listAvailableEtaModels([sonnet, tiny], providersConfig);
  const tinyThinking = captainModelThinking(models, "llm:tiny");
  const sonnetThinking = captainModelThinking(models, "llm:claude-sonnet");
  const unnamedThinking = captainModelThinking(models, "custom:unnamed");
  const unknownThinking = captainModelThinking(models, "custom:unknown-model");

  expect(captainThinkingHint(tinyThinking, null, "high")).toEqual({
    kind: "warning",
    text: uiText("thinkingCleared", { level: "high" }),
  });

  expect(captainThinkingHint(tinyThinking, "high", undefined)).toEqual({
    kind: "warning",
    text: uiText("thinkingUnsupported", { level: "high" }),
  });

  expect(captainThinkingHint(tinyThinking, null, undefined)).toBeUndefined();

  expect(
    captainThinkingHint({ basis: "none", levels: [] }, null, undefined),
  ).toEqual({
    kind: "note",
    text: uiText("thinkingNone"),
  });

  expect(captainThinkingHint(unnamedThinking, null, undefined)).toEqual({
    kind: "note",
    text: uiText("thinkingUndeclared"),
  });

  expect(captainThinkingHint(unknownThinking, null, undefined)).toEqual({
    kind: "note",
    text: uiText("thinkingUnknown"),
  });

  expect(
    captainThinkingHint(sonnetThinking, "high", undefined),
  ).toBeUndefined();
});

test("buildCaptainModelSelectOptions maps provider badges and preserves unrecognized current model", () => {
  const models = listAvailableEtaModels([sonnet, tiny], providersConfig);

  expect(buildCaptainModelSelectOptions(models, "llm:claude-sonnet")).toEqual([
    { value: "llm:claude-sonnet", label: "Claude Sonnet", badge: "Gateway" },
    { value: "llm:tiny", label: "Tiny", badge: "Gateway" },
    { value: "custom:reasoner-1", label: "Reasoner 1", badge: "My Custom" },
    { value: "custom:unnamed", label: "unnamed", badge: "My Custom" },
  ]);

  expect(
    buildCaptainModelSelectOptions(models, "legacy:deleted-model")[0],
  ).toEqual({
    value: "legacy:deleted-model",
    label: "legacy:deleted-model",
  });
});

test("buildCaptainThinkingSelectOptions leads with modelDefault followed by declared levels", () => {
  const models = listAvailableEtaModels([sonnet, tiny], providersConfig);

  expect(
    buildCaptainThinkingSelectOptions(
      captainModelThinking(models, "llm:claude-sonnet"),
    ),
  ).toEqual([
    { value: "", label: uiText("modelDefault") },
    { value: "off", label: "off" },
    { value: "low", label: "low" },
    { value: "medium", label: "medium" },
    { value: "high", label: "high" },
  ]);

  expect(
    buildCaptainThinkingSelectOptions(captainModelThinking(models, "llm:tiny")),
  ).toEqual([
    { value: "", label: uiText("modelDefault") },
    { value: "off", label: "off" },
  ]);
});

test("resolveCaptainModelLabel and resolveCaptainEffortLabel format compact summary text", () => {
  const models = listAvailableEtaModels([sonnet, tiny], providersConfig);

  expect(resolveCaptainModelLabel(models, "llm:claude-sonnet")).toBe(
    "Claude Sonnet",
  );
  expect(resolveCaptainModelLabel(models, " custom:unknown ")).toBe(
    "custom:unknown",
  );
  expect(resolveCaptainModelLabel(models, "")).toBe(uiText("selectModel"));

  expect(resolveCaptainEffortLabel("high")).toBe("high");
  expect(resolveCaptainEffortLabel(null)).toBe(uiText("modelDefault"));
});
