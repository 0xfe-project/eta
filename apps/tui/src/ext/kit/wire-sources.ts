import type {
  AgentView,
  LlmAccounts,
  LlmModel,
  ProvidersView,
} from "@eta/client-contracts";
import type { Locale } from "../../config/types";
import type { TargetState, WireClient } from "../../connection/types";
import type { Source } from "../../extensions/source";
import type { Model } from "./models";
import { LLM_PROVIDER_ID } from "@eta/client-contracts";
import { select } from "../../extensions/source";
import { translatorFor } from "../../i18n/messages";
import { ordinaryAgents } from "./captain";
import { kitMessages } from "./messages";
import { buildModels } from "./models";

const PROVIDERS = "providers";

export function targetSource(
  wire: WireClient,
  target: string,
): Source<TargetState | undefined> {
  const state = select(wire.store, (s) => s.targets[target]);
  return {
    get: state.get,
    subscribe: (listener) => {
      const release = wire.subscribe(target);
      const stop = state.subscribe(listener);
      return () => {
        stop();
        release();
      };
    },
  };
}

export function mountedSource(
  wire: WireClient,
  name: string,
): Source<{ mounted: boolean; error: string | undefined }> {
  return select(
    wire.store,
    (state) => {
      const plugin = state.mounted.find((entry) => entry.name === name);
      return { mounted: plugin !== undefined, error: plugin?.error };
    },
    (a, b) => a.mounted === b.mounted && a.error === b.error,
  );
}

function sameList<T>(a: readonly T[] | undefined, b: readonly T[] | undefined) {
  return (
    a === b ||
    (a !== undefined &&
      b !== undefined &&
      a.length === b.length &&
      a.every((item, i) => item === b[i]))
  );
}

export function agentsSource(
  wire: WireClient,
): Source<AgentView[] | undefined> {
  const target = targetSource(wire, "agents");
  return select(
    { getState: target.get, subscribe: target.subscribe },
    (state) => {
      const list = state?.sections.list as AgentView[] | undefined;
      return list === undefined ? undefined : ordinaryAgents(list);
    },
    sameList,
  );
}

export function agentSource(
  wire: WireClient,
  agentId: string,
): Source<AgentView[] | undefined> {
  const target = targetSource(wire, "agents");
  return select(
    { getState: target.get, subscribe: target.subscribe },
    (state) => {
      const own = (state?.sections.list as AgentView[] | undefined)?.filter(
        (agent) => agent.id === agentId,
      );
      return own === undefined || own.length === 0 ? undefined : own;
    },
    sameList,
  );
}

export function modelsSource(
  wire: WireClient,
  locale: () => Locale,
): Source<Model[] | undefined> {
  const providers = targetSource(wire, PROVIDERS);
  const gateway = mountedSource(wire, LLM_PROVIDER_ID);
  const llm = targetSource(wire, LLM_PROVIDER_ID);
  const usable = () => {
    const { mounted, error } = gateway.get();
    return mounted && error === undefined;
  };
  let built: { inputs: unknown[]; models: Model[] | undefined } | undefined;
  return {
    get: () => {
      const config = providers.get()?.sections.config as
        | ProvidersView
        | undefined;
      const state = usable() ? llm.get() : undefined;
      const inputs = [config, state, locale()];
      if (built === undefined || !sameList(built.inputs, inputs))
        built = {
          inputs,
          models: buildModels({
            providers: config,
            llm:
              state === undefined
                ? undefined
                : {
                    accounts: state.sections.accounts as
                      | LlmAccounts
                      | undefined,
                    models: state.sections.models as LlmModel[] | undefined,
                  },
            locale: locale(),
          }),
        };
      return built.models;
    },
    subscribe: (listener) => {
      let releaseLlm: (() => void) | undefined;
      const follow = () => {
        if (usable()) releaseLlm ??= llm.subscribe(listener);
        else {
          releaseLlm?.();
          releaseLlm = undefined;
        }
      };
      const releases = [
        providers.subscribe(listener),
        gateway.subscribe(() => {
          follow();
          listener();
        }),
      ];
      follow();
      return () => {
        for (const release of releases) release();
        releaseLlm?.();
      };
    },
  };
}

export function providersProblemSource(
  wire: WireClient,
  locale: () => Locale,
): Source<string | undefined> {
  return select(wire.store, (state) => {
    if (state.status !== "open") return undefined;
    const plugin = state.mounted.find((entry) => entry.name === PROVIDERS);
    return plugin === undefined
      ? translatorFor(kitMessages, locale())("providersMissing")
      : plugin.error;
  });
}
