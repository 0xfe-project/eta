import type {
  AgentRuntimeInfo,
  AgentView,
  ModelThinking,
  ThinkingLevel,
} from "@eta/client-contracts";
import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { Part } from "../../ui/components/layer-view";
import type { ListItem } from "../../ui/components/list";
import type { ModelChoice } from "./choices";
import { matchesKey } from "@earendil-works/pi-tui";
import { LayerView } from "../../ui/components/layer-view";
import { Lines } from "../../ui/components/lines";
import { List } from "../../ui/components/list";
import { Spinner } from "../../ui/components/spinner";
import { decisionGuard } from "../../ui/decision-guard";
import { findAgent } from "../kit/agents";
import { captainInFront } from "../kit/captain";
import { callErrorText } from "../kit/errors";
import { createHostCall } from "../kit/host-call";
import { kitMessages } from "../kit/messages";
import { usableModels } from "../kit/models";
import { reading } from "../kit/reading";
import { agentSource, agentsSource, modelsSource } from "../kit/wire-sources";
import {
  choicesOfModels,
  choicesOfRuntime,
  choiceText,
  levelNote,
  levelOfRow,
  levelRows,
  levelText,
  modelOfRow,
  modelRows,
  rowOfModel,
  thinkingOfChoice,
} from "./choices";
import { modelMessages } from "./messages";

interface Chosen {
  agent: AgentView;
  model: string | null;
  modelText: string;
  thinking: ModelThinking;
}

type Answer = { error: string } | { info: AgentRuntimeInfo | undefined };

function resolveQuery(
  agents: readonly AgentView[],
  query: string,
): { agent: AgentView } | { choose: readonly AgentView[]; missed: boolean } {
  if (query === "") return { choose: agents, missed: false };
  const found = findAgent(agents, query);
  if ("agent" in found) return found;
  if ("ambiguous" in found) return { choose: found.ambiguous, missed: false };
  return { choose: agents, missed: true };
}

export function modelView(
  ctx: ShellContext,
  handle: LayerHandle,
  query: string,
): LayerView {
  const t = ctx.messages(modelMessages);
  const kit = ctx.messages(kitMessages);
  const { wire } = ctx;
  const captain = query === "" ? captainInFront(ctx) : undefined;
  const sought = captain?.agentId ?? query;
  const agentList =
    captain === undefined
      ? agentsSource(wire)
      : agentSource(wire, captain.agentId);
  const modelList = modelsSource(wire, () => ctx.locale);

  let closed = false;
  let redraw = () => {};
  let picked: AgentView | undefined;
  let chosen: Chosen | undefined;
  let initial: string | null | undefined;
  const call = createHostCall(
    () => ctx.locale,
    () => redraw(),
    (error) => ctx.notify(error, "error"),
  );

  let asked: string | undefined;
  let answer: Answer | undefined;
  let round = 0;
  const askRuntimes = (agent: AgentView) => {
    const question = `${agent.machineId ?? ""}\0${agent.runtime}`;
    if (question === asked) return;
    asked = question;
    answer = undefined;
    const mine = (round += 1);
    const settle = (next: Answer) => {
      if (mine !== round || closed) return;
      answer = next;
      redraw();
    };
    const run = async () => {
      const { runtimes } = await wire.call<{ runtimes: AgentRuntimeInfo[] }>(
        "agents",
        "runtimes",
        agent.machineId === null ? {} : { machineId: agent.machineId },
      );
      settle({ info: runtimes.find((info) => info.id === agent.runtime) });
    };
    run().catch((cause: unknown) =>
      settle({ error: callErrorText(cause, ctx.locale) }),
    );
  };

  const resolved = () => resolveQuery(agentList.get() ?? [], sought);
  const liveAgent = (): AgentView | undefined => {
    const agents = agentList.get();
    if (picked !== undefined)
      return agents?.find((agent) => agent.id === picked?.id) ?? picked;
    const found = resolved();
    return "agent" in found ? found.agent : undefined;
  };
  const candidates = (): readonly AgentView[] => {
    const found = resolved();
    return "choose" in found ? found.choose : [];
  };

  const createAgentList = () =>
    new List(ctx, {
      items: () =>
        candidates().map(
          (agent): ListItem => ({
            key: agent.id,
            label: agent.name,
            hint: agent.model ?? undefined,
          }),
        ),
      empty: () => t("noAgents"),
      onPick: (id) => {
        picked = candidates().find((agent) => agent.id === id);
        initial = undefined;
      },
    });
  let agentStep = createAgentList();

  const modelState = (agent: AgentView) => {
    let choices: ModelChoice[] = [];
    let waiting: string | undefined;
    let notice: string | undefined;
    let info: AgentRuntimeInfo | undefined;
    if (agent.runtime === "eta") {
      const models = modelList.get();
      if (models === undefined) waiting = t("modelsLoading");
      else {
        choices = choicesOfModels(usableModels(models));
        if (choices.length === 0) notice = t("noModels");
      }
    } else {
      askRuntimes(agent);
      if (answer === undefined) waiting = t("runtimesLoading");
      else if ("error" in answer) notice = answer.error;
      else {
        info = answer.info;
        if (info === undefined || info.models.length === 0)
          notice = t("noRuntimeModels", { runtime: agent.runtime });
        else if (info.status !== "available")
          notice = t("runtimeNotReady", {
            runtime: info.label,
            status: info.status,
          });
        else choices = choicesOfRuntime(info);
      }
    }
    return { choices, waiting, notice, info };
  };

  const rowsOf = (agent: AgentView, choices: readonly ModelChoice[]) =>
    modelRows(choices, agent.model, t, agent.runtime !== "eta");

  const save = (level: ThinkingLevel | null) => {
    const target = chosen;
    if (target === undefined) return;
    call.run(async () => {
      await (captain === undefined
        ? wire.call("agents", "update", {
            agentId: target.agent.id,
            model: target.model,
            thinkingLevel: level,
          })
        : wire.call("captain", "setModel", {
            model: target.model ?? "",
            thinkingLevel: level,
          }));
      ctx.notify(
        t("saved", {
          name: target.agent.name,
          model: target.modelText,
          level: levelText(level, t),
        }),
      );
      handle.close();
    });
  };

  const createLevelList = ({ agent, thinking }: Chosen) =>
    new List(ctx, {
      items: () => levelRows(agent.thinkingLevel, thinking, t).items,
      empty: () => "",
      initialKey: levelRows(agent.thinkingLevel, thinking, t).currentKey,
      onPick: (key) => save(levelOfRow(key)),
    });
  let levelStep: List | undefined;

  const pickModel = (key: string) => {
    const agent = liveAgent();
    if (agent === undefined) return;
    const { choices, info } = modelState(agent);
    const model = modelOfRow(key);
    const choice = choices.find((entry) => entry.id === model);
    picked = agent;
    initial = model;
    chosen = {
      agent,
      model,
      modelText:
        model === null
          ? t("runtimeDefaultModel")
          : choice === undefined
            ? model
            : choiceText(choice),
      thinking: thinkingOfChoice(agent.runtime, model, choices, info),
    };
    levelStep = createLevelList(chosen);
  };

  const createModelList = (agent: AgentView) => ({
    id: agent.id,
    list: new List(ctx, {
      items: () => {
        const now = liveAgent();
        return now === undefined
          ? []
          : rowsOf(now, modelState(now).choices).items;
      },
      empty: () => "",
      initialKey:
        initial === undefined
          ? agent.model === null && agent.runtime === "eta"
            ? undefined
            : rowOfModel(agent.model)
          : rowOfModel(initial),
      onPick: pickModel,
    }),
  });
  let modelStep: ReturnType<typeof createModelList> | undefined;
  const modelListFor = (agent: AgentView) => {
    if (modelStep?.id !== agent.id) modelStep = createModelList(agent);
    return modelStep.list;
  };

  const loading = new Spinner(
    ctx,
    reading(ctx, ["agents"], () =>
      agentList.get() === undefined ? kit("agentsLoading") : undefined,
    ),
  );
  const modelWaiting = new Spinner(
    ctx,
    reading(ctx, ["providers"], () => {
      const agent = liveAgent();
      return chosen === undefined && agent !== undefined
        ? modelState(agent).waiting
        : undefined;
    }),
  );
  const saving = new Spinner(ctx, () => (call.busy ? t("saving") : undefined));
  const missed = new Lines(() => {
    const found = resolved();
    return "missed" in found && found.missed
      ? ctx.styles.error(t("noAgent", { text: query }))
      : [];
  });
  const modelNotice = new Lines(() => {
    const agent = liveAgent();
    const notice = agent === undefined ? undefined : modelState(agent).notice;
    return notice === undefined ? [] : ctx.styles.muted(notice);
  });
  const about = new Lines(() => {
    if (chosen === undefined) return [];
    const note = levelNote(chosen.thinking, t);
    const lines = [chosen.modelText, ...(note === undefined ? [] : [note])];
    return `${lines.map(ctx.styles.muted).join("\n")}\n `;
  });
  const failure = new Lines(() =>
    call.error === undefined ? [] : ctx.styles.error(call.error),
  );

  type Stage = "loading" | "agent" | "model" | "thinking";
  const stage = (): Stage => {
    if (chosen !== undefined) return "thinking";
    if (agentList.get() === undefined) return "loading";
    return liveAgent() === undefined ? "agent" : "model";
  };

  const parts = (): readonly Part[] => {
    switch (stage()) {
      case "loading":
        return [loading];
      case "agent":
        return [missed, agentStep];
      case "model":
        return [modelListFor(liveAgent()!), modelWaiting, modelNotice];
      case "thinking":
        return [about, levelStep!, saving, failure];
    }
  };

  const escape = () => {
    if (stage() === "thinking" && !call.busy) {
      chosen = undefined;
      levelStep = undefined;
      modelStep = undefined;
      call.setError(undefined);
    } else if (
      stage() === "model" &&
      picked !== undefined &&
      !("agent" in resolved())
    ) {
      picked = undefined;
      modelStep = undefined;
      agentStep = createAgentList();
    } else handle.close();
  };

  const onKey = (data: string) => {
    if (matchesKey(data, "escape")) escape();
    else if (stage() === "agent") agentStep.handleInput(data);
    else if (stage() === "model") modelListFor(liveAgent()!).handleInput(data);
    else if (call.busy) decisionGuard(ctx.tui).unheard(data);
    else levelStep?.handleInput(data);
    redraw();
  };

  const view: LayerView = new LayerView(ctx, {
    title: () => {
      const now = stage();
      if (now === "thinking")
        return t("thinkingFor", { name: chosen!.agent.name });
      if (now === "model") return t("modelFor", { name: liveAgent()!.name });
      return t("whichAgent");
    },
    footer: () => {
      const now = stage();
      if (now === "loading") return t("savingFooter");
      if (now === "thinking")
        return t(call.busy ? "savingFooter" : "thinkingFooter");
      return t(now === "model" ? "modelFooter" : "agentFooter");
    },
    body: parts,
    onKey,
  });
  redraw = () => view.redraw();
  view.own(() => {
    closed = true;
    call.leave();
    loading.dispose();
    modelWaiting.dispose();
    saving.dispose();
  });
  view.watch(agentList, () => {});
  view.watch(modelList, () => {});
  return view;
}
