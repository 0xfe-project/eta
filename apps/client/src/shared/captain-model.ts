import type {
  LlmModel,
  ModelThinking,
  ProvidersView,
  ThinkingLevel,
} from "@eta/client-contracts";
import {
  agentThinking,
  etaModelThinking,
  keptLevel,
  levelSupport,
} from "@eta/client-contracts";
import { signal } from "nsh";
import { uiText } from "../i18n";
import { useHost } from "../services/host";

interface EtaModelOption {
  id: string;
  name: string;
  provider: string;
  thinking: ModelThinking;
}

interface CaptainSelectOption {
  value: string;
  label: string;
  badge?: string;
}

interface CaptainThinkingHint {
  kind: "warning" | "note";
  text: string;
}

/**
 * Available models an `eta` agent can run on, combining Gateway (`llm:*`)
 * and configured custom provider models with their declared thinking levels.
 */
export function listAvailableEtaModels(
  llmModels: readonly LlmModel[],
  providersConfig?: ProvidersView,
): EtaModelOption[] {
  const configured = providersConfig?.providers ?? [];
  return [
    ...llmModels
      .filter((model) => model.available)
      .map((model) => ({
        id: `llm:${model.id}`,
        name: model.name,
        provider: "Gateway",
        thinking: etaModelThinking(model),
      })),
    ...configured
      .filter((provider) => provider.id !== "llm")
      .flatMap((provider) =>
        provider.models.map((model) => ({
          id: `${provider.id}:${model.id}`,
          name: model.name ?? model.id,
          provider: provider.name ?? provider.id,
          thinking: etaModelThinking(model),
        })),
      ),
  ];
}

/**
 * Resolves the thinking metadata declared for `chosen` via `models`,
 * falling back to `agentThinking("eta", chosen, {})` for custom or unknown IDs.
 */
export function captainModelThinking(
  models: readonly EtaModelOption[],
  chosen: string,
): ModelThinking {
  const found = models.find((entry) => entry.id === chosen.trim());
  if (found !== undefined) return found.thinking;
  return agentThinking("eta", chosen, {});
}

/**
 * Returns the warning or explanatory note beneath Captain's thinking-level picker:
 * a level cleared by the last model switch, a stored unsupported level, or the
 * model's thinking-capability note.
 */
export function captainThinkingHint(
  levels: ModelThinking,
  shownThinking: ThinkingLevel | null,
  thinkingCleared: ThinkingLevel | undefined,
): CaptainThinkingHint | undefined {
  if (thinkingCleared) {
    return {
      kind: "warning",
      text: uiText("thinkingCleared", { level: thinkingCleared }),
    };
  }
  if (shownThinking && levelSupport(levels, shownThinking) === "unsupported") {
    return {
      kind: "warning",
      text: uiText("thinkingUnsupported", { level: shownThinking }),
    };
  }
  switch (levels.basis) {
    case "unknown":
      return { kind: "note", text: uiText("thinkingUnknown") };
    case "undeclared":
      return { kind: "note", text: uiText("thinkingUndeclared") };
    case "none":
      return { kind: "note", text: uiText("thinkingNone") };
    default:
      return undefined;
  }
}

/**
 * Formats available `eta` models for `NextSelect`, preserving an unrecognized
 * `currentValue` as the first option so a saved model never disappears.
 */
export function buildCaptainModelSelectOptions(
  models: readonly EtaModelOption[],
  currentValue: string,
): CaptainSelectOption[] {
  const options: CaptainSelectOption[] = models.map((entry) => ({
    value: entry.id,
    label: entry.name,
    badge: entry.provider,
  }));
  if (currentValue && !options.some((opt) => opt.value === currentValue)) {
    options.unshift({ value: currentValue, label: currentValue });
  }
  return options;
}

/**
 * Formats thinking-level choices for `NextSelect`, leading with `Model default`.
 */
export function buildCaptainThinkingSelectOptions(
  levels: ModelThinking,
): CaptainSelectOption[] {
  return [
    { value: "", label: uiText("modelDefault") },
    ...levels.levels.map((level) => ({ value: level, label: level })),
  ];
}

/**
 * Resolves the compact summary label for Captain's saved model ID, falling back
 * to the raw ID when unlisted or `Select model` when empty.
 */
export function resolveCaptainModelLabel(
  models: readonly EtaModelOption[],
  modelId: string,
): string {
  const trimmed = modelId.trim();
  if (!trimmed) return uiText("selectModel");
  const found = models.find((entry) => entry.id === trimmed);
  return found ? found.name : trimmed;
}

/**
 * Resolves the compact summary badge label for Captain's saved thinking level.
 */
export function resolveCaptainEffortLabel(
  thinkingLevel: ThinkingLevel | null,
): string {
  return thinkingLevel ?? uiText("modelDefault");
}

/**
 * Reactive Captain model & thinking-level state controller shared across UIs.
 * Saving calls `captain.setModel` with both `model` and `thinkingLevel`.
 */
export function useCaptainModelControls() {
  const host = useHost();
  const model = signal("");
  const saving = signal(false);
  /** Undefined until touched: shows the stored level and saves that. */
  const thinking = signal<ThinkingLevel | null | undefined>(undefined);
  /** The level cleared by the last model change when unsupported by the new model. */
  const thinkingCleared = signal<ThinkingLevel | undefined>(undefined);

  const models = () =>
    listAvailableEtaModels(
      host.list<LlmModel>("llm", "models"),
      host.section<ProvidersView>("providers", "config"),
    );
  const savedModel = () => host.captain()?.model ?? "";
  const savedThinking = () => host.captain()?.thinkingLevel ?? null;
  const draftModel = () => model() || savedModel();
  const shownThinking = () =>
    thinking() === undefined ? savedThinking() : thinking()!;
  const levels = () => captainModelThinking(models(), draftModel());
  const thinkingDirty = () =>
    thinking() !== undefined && thinking() !== savedThinking();
  // A model pick (even the one already stored) or a level change. Nothing chosen stays disabled.
  const canSave = () =>
    Boolean(draftModel()) && (model() !== "" || thinkingDirty());
  const hint = () =>
    captainThinkingHint(levels(), shownThinking(), thinkingCleared());

  function chooseModel(next: string) {
    // The first pick of the model already stored still counts: saving pushes the model again.
    if (next === draftModel() && model() !== "") return;
    const level = shownThinking();
    model.set(next);
    const nextLevels = captainModelThinking(models(), next || savedModel());
    const kept = keptLevel(nextLevels, level);
    thinkingCleared.set(kept === level ? undefined : (level ?? undefined));
    thinking.set(kept);
  }

  function chooseThinking(next: ThinkingLevel | null) {
    thinkingCleared.set(undefined);
    thinking.set(next);
  }

  function reset() {
    model.set("");
    thinking.set(undefined);
    thinkingCleared.set(undefined);
  }

  function save(onSaved?: () => void) {
    if (saving() || !canSave()) return;
    saving.set(true);
    void host
      .action(async () => {
        await host.call("captain", "setModel", {
          model: draftModel(),
          thinkingLevel: shownThinking(),
        });
        reset();
        onSaved?.();
      })
      .finally(() => saving.set(false));
  }

  return {
    models,
    savedModel,
    savedThinking,
    draftModel,
    shownThinking,
    levels,
    hint,
    saving,
    canSave,
    chooseModel,
    chooseThinking,
    reset,
    save,
  };
}
