import type { AgentRuntime, AgentView } from "@eta/client-contracts";
import { signal } from "nsh";
import { uiText } from "../i18n";
import { runtimeLabelFor } from "./agent-runtimes";

const modelKey = (model: AgentView["model"]) =>
  model ? `model:${model}` : "unconfigured";

export function shortAgentModelLabel(modelId: string): string {
  const slash = modelId.lastIndexOf("/");
  return slash >= 0 ? modelId.slice(slash + 1) : modelId;
}

export function createAgentFilters(agents: () => readonly AgentView[]) {
  const search = signal("");
  const runtime = signal<AgentRuntime | "">("");
  const model = signal("");
  const query = () => search().trim().toLowerCase();

  const runtimeOptions = () => {
    const ids = new Set(agents().map((agent) => agent.runtime));
    const selected = runtime();
    if (selected) ids.add(selected);
    return [
      { value: "" as const, label: uiText("agentFilterAllRuntimes") },
      ...[...ids].map((id) => ({
        value: id,
        label: runtimeLabelFor(id, undefined, uiText("etaBuiltIn")),
      })),
    ];
  };

  const modelOptions = () => {
    const selected = model();
    const models = new Set(agents().map((agent) => agent.model || null));
    if (selected)
      models.add(
        selected === modelKey(null) ? null : selected.slice("model:".length),
      );
    return [
      { value: "", label: uiText("agentFilterAllModels") },
      ...[...models].map((id) => ({
        value: modelKey(id),
        label: id ?? uiText("agentFilterNoModel"),
      })),
    ];
  };

  const matches = () => {
    const name = query();
    const selectedRuntime = runtime();
    const selectedModel = model();
    return agents().filter(
      (agent) =>
        (!name || agent.name.toLowerCase().includes(name)) &&
        (!selectedRuntime || agent.runtime === selectedRuntime) &&
        (!selectedModel || modelKey(agent.model) === selectedModel),
    );
  };

  const runtimeTriggerLabel = () => {
    const selected = runtime();
    if (!selected) return uiText("agentFilterRuntimePill");
    return (
      runtimeOptions().find((option) => option.value === selected)?.label ??
      selected
    );
  };

  const modelTriggerLabel = () => {
    const selected = model();
    if (!selected) return uiText("model");
    if (selected === modelKey(null)) return uiText("agentFilterNoModel");
    return shortAgentModelLabel(selected.slice("model:".length));
  };

  return {
    search,
    runtime,
    model,
    runtimeOptions,
    modelOptions,
    runtimeTriggerLabel,
    modelTriggerLabel,
    matches,
    active: () => Boolean(search() || runtime() || model()),
    clear() {
      search.set("");
      runtime.set("");
      model.set("");
    },
  };
}
