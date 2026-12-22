import type {
  LlmAccounts,
  ProviderDiscoverResult,
  ProviderKind,
  ProvidersView,
} from "@eta/client-contracts";
import type { SourcePreset } from "./model-sources";
import { signal } from "nsh";
import { providersApi, reloadIfConfigChanged } from "../api/domains/providers";
import { useSubmit } from "../api/use-submit";
import { useHost } from "../services/host";
import {
  discoveryErrorText,
  endpointName,
  presetName,
  recommended,
  saveErrorText,
  uniqueId,
} from "./model-sources";

export interface Listing extends ProviderDiscoverResult {
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
}

const endpointOf = (preset: SourcePreset | undefined) =>
  preset === undefined || "connector" in preset
    ? { baseUrl: "", kind: "openai-compatible" as const }
    : { baseUrl: preset.baseUrl, kind: preset.kind };

/** The steps of adding a model source: the chosen preset, its form, and the two submits of an API source. */
export function useSourceSetup(options: {
  initial: SourcePreset | undefined;
  onClose: () => void;
}) {
  const host = useHost();
  const discover = useSubmit(providersApi.mutations.discover, {
    errorPolicy: "inline",
  });
  const save = useSubmit(providersApi.mutations.save, {
    errorPolicy: "inline",
  });

  const step = signal(options.initial === undefined ? 0 : 1);
  const preset = signal<SourcePreset | undefined>(options.initial);
  const baseUrl = signal(endpointOf(options.initial).baseUrl);
  const kind = signal<ProviderKind>(endpointOf(options.initial).kind);
  const apiKey = signal("");
  const error = signal<string | undefined>(undefined);
  const listing = signal<Listing | undefined>(undefined);
  const selected = signal<ReadonlySet<string>>(new Set());
  const signingIn = signal(false);

  const connecting = () => discover.pending() || signingIn();
  const saving = () => save.pending();
  const custom = () => {
    const current = preset();
    return current !== undefined && "custom" in current
      ? current.custom
      : undefined;
  };
  const name = () => {
    const current = preset();
    if (current === undefined) return "";
    const own = custom();
    return own === undefined
      ? presetName(
          current,
          host.section<LlmAccounts>("llm", "accounts")?.connectors ?? [],
        )
      : endpointName(listing()?.baseUrl ?? baseUrl(), own === "local");
  };
  const keyRequired = () => {
    const current = preset();
    return (
      current !== undefined &&
      !("connector" in current) &&
      custom() === undefined
    );
  };

  function pick(next: SourcePreset) {
    preset.set(next);
    baseUrl.set(endpointOf(next).baseUrl);
    kind.set(endpointOf(next).kind);
    apiKey.set("");
    error.set(undefined);
    listing.set(undefined);
    step.set(1);
  }

  function connect() {
    const current = preset();
    if (current === undefined || "connector" in current || connecting()) return;
    if (keyRequired() && apiKey().trim().length === 0) return;
    if (baseUrl().trim().length === 0) return;
    error.set(undefined);
    const endpoint = {
      kind: kind(),
      baseUrl: baseUrl().trim(),
      apiKey: apiKey().trim(),
    };
    void discover.run(
      {
        kind: endpoint.kind,
        baseUrl: endpoint.baseUrl,
        ...(endpoint.apiKey.length > 0 ? { apiKey: endpoint.apiKey } : {}),
      },
      {
        onSuccess: (result) => {
          listing.set({ ...result, ...endpoint });
          selected.set(
            new Set(recommended(result.models, custom() !== undefined)),
          );
          step.set(2);
        },
        onError: (cause) => error.set(discoveryErrorText(cause)),
      },
    );
  }

  function finish() {
    const list = listing();
    const config = host.section<ProvidersView>("providers", "config");
    if (list === undefined || config === undefined) {
      options.onClose();
      return;
    }
    if (saving() || selected().size === 0) return;
    error.set(undefined);
    const chosenName = name();
    const chosen = selected();
    const id = uniqueId(
      chosenName,
      config.providers.map((provider) => provider.id),
    );
    void save.run(
      {
        revision: config.revision,
        provider: {
          id,
          name: chosenName,
          kind: list.kind,
          baseUrl: list.baseUrl,
          ...(list.apiKey.length > 0 ? { apiKey: list.apiKey } : {}),
          models: list.models.filter((model) => chosen.has(model.id)),
        },
      },
      {
        onSuccess: () => {
          // The list was the check; recording it is one more look with the saved key.
          void host
            .call("providers", "check", { id }, { silent: true })
            .catch(() => undefined);
          options.onClose();
        },
        onError: (cause) => {
          reloadIfConfigChanged(host, cause);
          error.set(saveErrorText(cause));
        },
      },
    );
  }

  function back() {
    error.set(undefined);
    step.set(step() - 1);
  }

  return {
    step,
    preset,
    baseUrl,
    kind,
    apiKey,
    error,
    listing,
    selected,
    signingIn,
    custom,
    name,
    keyRequired,
    connecting,
    saving,
    busy: () => connecting() || saving(),
    pick,
    connect,
    finish,
    back,
  };
}
