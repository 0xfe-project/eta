import type {
  ProvidersView,
  WebSearchMode,
  WebSearchProviderId,
} from "@eta/client-contracts";
import { signal } from "nsh";
import { providersApi } from "../api/domains/providers";
import { queryErrorText } from "../api/eta-query";
import { useSubmit } from "../api/use-submit";
import { useHost } from "../services/host";
import {
  webSearchHasKeyFor,
  webSearchModeOf,
  webSearchProviderOf,
} from "./web-search";

function useProvidersConfig() {
  const host = useHost();
  return () => host.section<ProvidersView>("providers", "config");
}

/** Web search as the host keeps it, with the key being typed and the refusal of the last save. */
export function useWebSearchSettings() {
  const host = useHost();
  const config = useProvidersConfig();
  const submit = useSubmit(providersApi.mutations.setWebSearch, {
    errorPolicy: "inline",
  });
  const keyDraft = signal("");
  const saved = () => config()?.webSearch;
  const mode = () => webSearchModeOf(saved());
  const provider = () => webSearchProviderOf(saved());

  function save(
    change: {
      mode: WebSearchMode;
      provider?: WebSearchProviderId;
      apiKey?: string | null;
    },
    onSuccess?: () => void,
  ) {
    const state = config();
    if (!state) return;
    void submit.run({ revision: state.revision, ...change }, { onSuccess });
  }

  return {
    saved,
    mode,
    provider,
    hasKey: () => webSearchHasKeyFor(saved(), provider()),
    editable: () => host.can("providers.setWebSearch"),
    saving: () => submit.pending(),
    problem: () => queryErrorText(submit.error()),
    keyDraft,
    editKey(value: string) {
      keyDraft.set(value);
      submit.clearError();
    },
    save,
    saveKey() {
      const apiKey = keyDraft().trim();
      if (!apiKey) return;
      save({ mode: mode(), provider: provider(), apiKey }, () =>
        keyDraft.set(""),
      );
    },
  };
}

/** The private-network rules, with the entry being typed and what refused the last change. */
export function usePrivateNetworkSettings() {
  const host = useHost();
  const config = useProvidersConfig();
  const submit = useSubmit(providersApi.mutations.setPrivateNetwork, {
    errorPolicy: "inline",
  });
  const draft = signal("");
  const current = () => config()?.privateNetwork;
  const allow = () => current()?.allow ?? [];
  const loopback = () => current()?.loopback ?? false;

  function save(
    change: { allow: string[]; loopback: boolean },
    onSuccess?: () => void,
  ) {
    const state = config();
    if (!state) return;
    void submit.run({ revision: state.revision, ...change }, { onSuccess });
  }

  return {
    allow,
    loopback,
    invalidReason: (entry: string) =>
      current()?.invalid.find((item) => item.entry === entry)?.reason,
    editable: () => host.can("providers.setPrivateNetwork"),
    saving: () => submit.pending(),
    failure: submit.error,
    draft,
    editDraft(value: string) {
      draft.set(value);
      submit.clearError();
    },
    add() {
      const entry = draft().trim();
      if (!entry) return;
      if (allow().includes(entry)) {
        draft.set("");
        return;
      }
      save({ allow: [...allow(), entry], loopback: loopback() }, () =>
        draft.set(""),
      );
    },
    remove(entry: string) {
      save({
        allow: allow().filter((item) => item !== entry),
        loopback: loopback(),
      });
    },
    setLoopback(on: boolean) {
      save({ allow: allow(), loopback: on });
    },
  };
}
