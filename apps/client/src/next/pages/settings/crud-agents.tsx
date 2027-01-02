import type {
  AgentRuntime,
  AgentRuntimeInfo,
  AgentView,
  LlmModel,
  MachineView,
  PluginView,
  ProvidersView,
  ThinkingLevel,
} from "@eta/client-contracts";
import type { AgentWorkerGuardrails } from "../../../shared/settings-builders";
import {
  agentThinking,
  isExternalRuntime,
  keptLevel,
  levelSupport,
} from "@eta/client-contracts";
import { effect, signal, untracked, View } from "nsh";
import { useQuery, useQueryClientAccessor } from "tanstack-query-nsh";
import { agentsApi } from "../../../api/domains/agents";
import { useTransport } from "../../../api/transport";
import { createSubmitLock, useSubmit } from "../../../api/use-submit";
import { formatLocale, localizedText, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { problemText } from "../../../services/problem-text";
import { createAgentFilters } from "../../../shared/agent-filters";
import {
  externalModelPickerState,
  externalRuntimeInfo,
  LOGIN_COMMANDS,
  mergeProbedRuntimeModels,
  normalizeRuntimeMachineId,
  preferredMachineId,
  reasonText,
  runtimeLabelFor,
  runtimeListFor,
  runtimeReasonOf,
  unprobedAcpModelId,
} from "../../../shared/agent-runtimes";
import { createAvatarLook } from "../../../shared/avatar-look";
import { listAvailableEtaModels } from "../../../shared/captain-model";
import { avatarName, drawDistinctAvatarSeed } from "../../../shared/etavatar";
import {
  acpMachines,
  agentModelChosen,
  buildAgentPatch,
} from "../../../shared/settings-builders";
import { AGENT_WORKER_LIMITS } from "../../../shared/supervised-workers";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  avatar,
  border,
  control,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  Modal,
  NextEmptyState,
  NextListSkeleton,
  NextText,
  SegControl,
  WinkfoldAvatar,
} from "../../ui";
import { NextAgentFilterBar } from "../agent-filter-bar";
import { NextAgentPluginSetup } from "./agent-plugin-setup";
import { AvatarLookPicker } from "./avatar-look-picker";
import {
  SetButton,
  SetFormField,
  SetFormMessage,
  SetIconButton,
  SetInput,
  SetRow,
  SetSection,
  SetSectionIntro,
  SetSelect,
  SetStatusBanner,
  SetToggle,
} from "./settings-primitives";

const avatarSize = 28;
const avatarChipSize = 20;
const promptMinHeight = 140;
const modalWidth = 580;
const confirmModalWidth = 440;
/** Inputs in the agent modal sit on the same control line as the selects beside them. */
const controlLine = { height: control.md };

type AgentTab = "basic" | "prompt" | "plugins";

export function AgentsSection(props: {
  onTemplates?: () => void;
  /** The plugins tab's "browse market"; absent when the shell has no market to open. */
  onOpenMarket?: () => void;
  /** The basic tab's "go to model services" for a built-in runtime with nothing to pick. */
  onOpenModels?: () => void;
  /** Bumped when the market's "back to new agent" lands: the create form opens on its own. */
  newAgentIntent?: () => number;
}) {
  const host = useHost();
  const transport = useTransport();
  const queryClient = useQueryClientAccessor();
  const c = colors();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");

  const agents = () => host.people();
  const filters = createAgentFilters(agents);
  const agentsLoad = useLoadState({ targets: () => ["agents"] });
  const machines = () => acpMachines(host.list<MachineView>("machines"));
  const installedPlugins = () => host.list<PluginView>("plugins");
  const configuredModels = () =>
    listAvailableEtaModels(
      host.list<LlmModel>("llm", "models"),
      host.section<ProvidersView>("providers", "config"),
    ).map((m) => ({ id: m.id, label: `${m.name} (${m.provider})` }));

  const modalOpen = signal(false);
  const editingId = signal<string | undefined>(undefined);
  const tab = signal<AgentTab>("basic");
  const setupPlugin = signal("");
  const name = signal("");
  const runtime = signal<AgentRuntime>("eta");
  const machineId = signal<string>("");
  /** A machine still waiting to be let in runs nothing. */
  const runnableMachines = () =>
    machines().filter((m) => m.status !== "pending" || m.id === machineId());
  const model = signal("");
  const thinkingLevel = signal<ThinkingLevel | null>(null);
  const persona = signal("");
  const instructions = signal("");
  const selectedPlugins = signal<string[]>([]);
  const allowSpawnWorkers = signal(true);
  const maxConcurrentWorkers = signal<number>(
    AGENT_WORKER_LIMITS.maxConcurrent.default,
  );
  const maxWorkerDepth = signal<number>(AGENT_WORKER_LIMITS.maxDepth.default);
  const avatarPending = signal<string | undefined>(undefined);
  const deletingAgent = signal<AgentView | undefined>(undefined);
  const lock = createSubmitLock();
  const busy = () => lock.pending();
  const creation = useSubmit(agentsApi.mutations.create, {
    errorPolicy: "inline",
    lock,
  });
  const update = useSubmit(agentsApi.mutations.update, {
    errorPolicy: "inline",
    lock,
  });
  const removal = useSubmit(agentsApi.mutations.remove, {
    errorPolicy: "inline",
    lock,
  });
  const faceChange = useSubmit(agentsApi.mutations.update, {
    errorPolicy: "inline",
    lock: "open",
  });
  const error = signal("");
  const listError = signal("");
  const manualProbing = signal(false);
  const probingThinkingKey = signal<string | null>(null);
  const switchedModelSinceOpen = signal(false);
  const attemptedModelProbes = new Set<string>();

  // The market's "back to new agent" lands here: each bump past the one seen at mount
  // reopens the create form, the way the classic tree's showSettings("Agents", "new") did.
  let seenAgentIntent = props.newAgentIntent?.() ?? 0;
  effect(() => {
    const intent = props.newAgentIntent?.() ?? 0;
    if (intent === seenAgentIntent) return;
    seenAgentIntent = intent;
    if (intent > 0) untracked(() => openModal());
  });

  const runtimesQuery = useQuery(() =>
    agentsApi.queries.runtimes(transport, machineId(), {
      enabled: modalOpen(),
      machines: machines(),
    }),
  );

  const installed = (): AgentRuntimeInfo[] | null | undefined => {
    if (!host.can("agents.runtimes")) return [];
    if (runtimesQuery.isError()) return null;
    return runtimesQuery.data();
  };

  const probing = () =>
    manualProbing() ||
    (modalOpen() && host.can("agents.runtimes") && runtimesQuery.isFetching());

  const probeError = () =>
    runtimesQuery.isError() ? problemText(runtimesQuery.error()) : undefined;

  async function reprobe() {
    if (probing() || !host.can("agents.runtimes")) return;
    attemptedModelProbes.clear();
    manualProbing.set(true);
    try {
      await agentsApi.reprobeRuntimes(
        queryClient(),
        transport,
        machineId(),
        machines(),
      );
    } catch {
      // Error state is reflected via runtimesQuery.isError() / probeError().
    } finally {
      manualProbing.set(false);
    }
  }

  const editingAgent = (): AgentView | undefined =>
    editingId() ? host.agent(editingId()!) : undefined;

  const wornAvatarSeed = () => {
    const saved = editingAgent();
    if (!saved) return name().trim() || "agent";
    return avatarPending() ?? saved.avatarSeed ?? saved.id;
  };

  const avatarHistory = () => {
    const saved = editingAgent();
    if (!saved) return [];
    const base = saved.avatarSeeds?.length
      ? saved.avatarSeeds
      : [saved.avatarSeed ?? saved.id];
    const pending = avatarPending();
    if (!pending) return base;
    return [pending, ...base.filter((s) => s !== pending)].slice(0, 8);
  };

  const external = () => externalRuntimeInfo(installed(), runtime());
  const modelPickerState = () =>
    externalModelPickerState(installed(), probing(), runtime());
  const runtimeOptions = () =>
    runtimeListFor(installed(), runtime()).map((rt) => {
      const reason = runtimeReasonOf(rt, installed());
      return {
        value: rt,
        label: runtimeLabelFor(rt, installed(), uiText("etaBuiltIn")),
        badge: reason
          ? uiText(reasonText[reason])
          : installed() === undefined && isExternalRuntime(rt)
            ? uiText("checking")
            : undefined,
        disabled: !!reason && runtime() !== rt,
      };
    });
  const runtimeHint = () => {
    if (!isExternalRuntime(runtime())) return undefined;
    if (installed() === null) {
      return probeError() || uiText("runtimeUnreachable");
    }
    const info = external();
    if (!info) return undefined;
    if (info.status === "unauthenticated") {
      const command = LOGIN_COMMANDS[info.id];
      if (command) {
        return uiText("runtimeSignInHint", {
          runtime: info.label,
          command,
        });
      }
    }
    if (info.status === "missing") {
      return uiText("runtimeMissingHint", { runtime: info.label });
    }
    if (info.status === "error") {
      return uiText("runtimeErrorHint", { runtime: info.label });
    }
    return undefined;
  };

  /** What the levels an agent can be set to are read from: they are the chosen model's. */
  const thinkingCatalog = () => ({
    runtimes: installed(),
    llm: host.list<LlmModel>("llm", "models"),
    providers: host.section<ProvidersView>("providers", "config")?.providers,
  });
  const thinkingSpec = () =>
    agentThinking(runtime(), model(), thinkingCatalog());
  const pendingProbeModelId = () =>
    modalOpen() && host.can("agents.probeModel")
      ? unprobedAcpModelId(runtime(), model(), installed())
      : undefined;
  const currentProbeKey = () => {
    const mid = pendingProbeModelId();
    if (!mid) return null;
    const norm =
      normalizeRuntimeMachineId(machineId(), machines()) ?? "primary";
    return `${norm}:${runtime()}:${mid}`;
  };
  const probingThinking = () => {
    const key = probingThinkingKey();
    return key !== null && key === currentProbeKey();
  };

  effect(() => {
    const key = currentProbeKey();
    if (!key || attemptedModelProbes.has(key)) return;
    attemptedModelProbes.add(key);
    const shouldSettle = untracked(switchedModelSinceOpen);
    const rt = untracked(runtime);
    const mid = untracked(pendingProbeModelId)!;
    const mach = untracked(machineId);
    const machs = untracked(machines);
    const norm = normalizeRuntimeMachineId(mach, machs) ?? "primary";
    probingThinkingKey.set(key);
    void agentsApi
      .probeRuntimeModel(queryClient(), transport, {
        runtime: rt,
        modelId: mid,
        machineId: mach,
        machines: machs,
      })
      .then((result) => {
        if (!shouldSettle || !modalOpen() || runtime() !== rt) return;
        const curNorm =
          normalizeRuntimeMachineId(machineId(), machines()) ?? "primary";
        if (curNorm !== norm) return;
        const merged = mergeProbedRuntimeModels(installed() ?? [], rt, result);
        const raw = model().trim();
        const bare = raw.startsWith(`${rt}:`) ? raw.slice(rt.length + 1) : raw;
        const activeId =
          bare === ""
            ? externalRuntimeInfo(merged, rt)?.models.find(
                (item) => item.default,
              )?.id
            : bare;
        if (activeId !== mid) return;
        const nextSpec = agentThinking(rt, model(), {
          ...thinkingCatalog(),
          runtimes: merged,
        });
        thinkingLevel.set(keptLevel(nextSpec, thinkingLevel()));
      })
      .catch(() => undefined)
      .finally(() => {
        if (probingThinkingKey() === key) probingThinkingKey.set(null);
      });
  });

  const showThinking = () =>
    probingThinking() ||
    thinkingSpec().basis !== "none" ||
    thinkingLevel() !== null;
  const thinkingWarning = () => {
    if (probingThinking()) return undefined;
    const level = thinkingLevel();
    return level !== null &&
      levelSupport(thinkingSpec(), level) === "unsupported"
      ? uiText("thinkingUnsupported", { level })
      : undefined;
  };

  const modelsLoadFailed = () =>
    isExternalRuntime(runtime()) && modelPickerState() === "error";
  /** One message for the Runtime / Default Model pair, in a line that keeps its place: the
   *  models failing to load (the probe's error, red) over the runtime's hint. */
  const runtimeMessage = ():
    | { text: string; tone: "muted" | "red" }
    | undefined => {
    if (modelsLoadFailed()) {
      return {
        text: probeError() || uiText("runtimeModelsLoadFailed"),
        tone: "red",
      };
    }
    const hint = runtimeHint();
    return hint ? { text: hint, tone: "muted" } : undefined;
  };
  const externalModelOptions = () => {
    if (modelPickerState() === "loading") return [];
    const extModels = external()?.models ?? [];
    const known = extModels.some((m) => `${runtime()}:${m.id}` === model());
    return [
      { value: "", label: uiText("runtimeDefault") },
      ...extModels.map((m) => ({
        value: `${runtime()}:${m.id}`,
        label: m.name || m.id,
      })),
      ...(model() && !known ? [{ value: model(), label: model() }] : []),
    ];
  };

  function openModal(ag?: AgentView) {
    tab.set("basic");
    setupPlugin.set("");
    error.set("");
    avatarPending.set(undefined);
    attemptedModelProbes.clear();
    switchedModelSinceOpen.set(false);
    probingThinkingKey.set(null);
    if (ag) {
      const agWithWorkers = ag as AgentView & AgentWorkerGuardrails;
      editingId.set(ag.id);
      name.set(ag.name);
      runtime.set(ag.runtime);
      machineId.set(ag.machineId ?? "");
      model.set(ag.model ?? "");
      thinkingLevel.set(ag.thinkingLevel ?? null);
      persona.set(!isExternalRuntime(ag.runtime) ? ag.persona : "");
      instructions.set(ag.instructions ?? "");
      selectedPlugins.set([...ag.plugins]);
      allowSpawnWorkers.set(agWithWorkers.allowSpawnWorkers ?? true);
      maxConcurrentWorkers.set(
        agWithWorkers.maxConcurrentWorkers ??
          AGENT_WORKER_LIMITS.maxConcurrent.default,
      );
      maxWorkerDepth.set(
        agWithWorkers.maxWorkerDepth ?? AGENT_WORKER_LIMITS.maxDepth.default,
      );
    } else {
      editingId.set(undefined);
      name.set("");
      runtime.set("eta");
      machineId.set(preferredMachineId(machines()) ?? "");
      model.set("");
      thinkingLevel.set(null);
      persona.set("");
      instructions.set("");
      selectedPlugins.set([]);
      allowSpawnWorkers.set(true);
      maxConcurrentWorkers.set(AGENT_WORKER_LIMITS.maxConcurrent.default);
      maxWorkerDepth.set(AGENT_WORKER_LIMITS.maxDepth.default);
    }
    modalOpen.set(true);
  }

  function wearAvatarSeed(nextSeed: string) {
    const id = editingId();
    if (!id || busy() || nextSeed === wornAvatarSeed()) return;
    avatarPending.set(nextSeed);
    error.set("");
    void faceChange.run(
      { agentId: id, avatarSeed: nextSeed },
      {
        onError: (cause) => {
          avatarPending.set(undefined);
          error.set(problemText(cause));
        },
      },
    );
  }

  const look = createAvatarLook(wornAvatarSeed, (seed) => wearAvatarSeed(seed));
  const shownAvatarSeed = () =>
    look.changed() ? look.seed() : wornAvatarSeed();

  function drawNewAvatar() {
    look.reset();
    wearAvatarSeed(drawDistinctAvatarSeed(wornAvatarSeed()));
  }

  const personaOptions = () => {
    const cards = host.list<{ id: string; name: string }>("personas", "cards");
    const chosen = persona();
    return [
      {
        value: "",
        label: localizedText("Project default", "使用项目默认人设"),
      },
      ...cards.map((card) => ({ value: card.id, label: card.name })),
      ...(chosen && !cards.some((card) => card.id === chosen)
        ? [{ value: chosen, label: chosen }]
        : []),
    ];
  };

  function togglePlugin(pluginName: string) {
    selectedPlugins.update((list) =>
      list.includes(pluginName)
        ? list.filter((p) => p !== pluginName)
        : [...list, pluginName],
    );
  }

  const canSave = () => {
    if (busy() || !name().trim()) return false;
    if (isExternalRuntime(runtime()) && !machineId()) return false;
    return agentModelChosen(
      { runtime: runtime(), model: model() },
      editingAgent(),
    );
  };

  function saveAgent() {
    if (!canSave()) return;
    error.set("");
    const isCaptain = editingAgent()?.systemRole === "captain";
    const draft = {
      name: name(),
      instructions: instructions(),
      model: model(),
      runtime: runtime(),
      plugins: selectedPlugins(),
      persona: isExternalRuntime(runtime()) ? "" : persona(),
      machineId: machineId() || null,
      thinkingLevel: thinkingLevel(),
      ...(isCaptain
        ? {}
        : {
            allowSpawnWorkers: allowSpawnWorkers(),
            maxConcurrentWorkers: maxConcurrentWorkers(),
            maxWorkerDepth: maxWorkerDepth(),
          }),
    };
    const handlers = {
      onSuccess: () => modalOpen.set(false),
      onError: (cause: unknown) => error.set(problemText(cause)),
    };
    const agentId = editingId();
    if (agentId)
      void update.run(
        { agentId, ...buildAgentPatch(editingAgent(), draft) },
        handlers,
      );
    else void creation.run(buildAgentPatch(undefined, draft), handlers);
  }

  function deleteAgent(id: string) {
    if (busy()) return;
    error.set("");
    listError.set("");
    void removal.run(
      { agentId: id },
      {
        onSuccess: () => {
          deletingAgent.set(undefined);
          if (editingId() === id) modalOpen.set(false);
        },
        onError: (cause) => {
          const msg = problemText(cause);
          if (modalOpen()) error.set(msg);
          else listError.set(msg);
        },
      },
    );
  }

  const machineNameOf = (id: string | null | undefined) => {
    if (!id) return lang() === "zh" ? "默认机器" : "Default";
    return machines().find((m) => m.id === id)?.name ?? id;
  };

  /** The plugin being set up, by name from the live list. */
  const setupItem = () =>
    installedPlugins().find((pl) => pl.name === setupPlugin());
  /** A listed plugin that is enabled but no longer ready: its row gets a Configure button. */
  const needsSetup = (name: string) => {
    const item = installedPlugins().find((pl) => pl.name === name);
    return Boolean(item && item.enabled && item.state === "needs_config");
  };
  function openSetup(name: string) {
    const item = installedPlugins().find((pl) => pl.name === name);
    if (item) {
      tab.set("plugins");
      setupPlugin.set(item.name);
    }
  }

  return (
    <View testID="next-settings-agents" style={{ gap: space[20] }}>
      <SetSectionIntro
        description={
          lang() === "zh"
            ? "配置团队智能体的模型、运行机器、系统指令与可用插件"
            : "Configure team agents, models, target machines, instructions, and plugins"
        }
        action={
          <View style={{ ...row, gap: space[8] }}>
            <If when={props.onTemplates}>
              {(onTemplates) => (
                <SetButton
                  testID="next-agents-templates-btn"
                  label={localizedText("From templates", "从模版导入")}
                  icon="artifact"
                  onPress={() => onTemplates()()}
                />
              )}
            </If>
            <SetButton
              testID="next-agents-new-btn"
              label={uiText("newAgent")}
              tone="primary"
              icon="plus"
              onPress={() => openModal()}
            />
          </View>
        }
      />

      <SetSection
        searchRowId="agents-list"
        title={
          lang() === "zh"
            ? `团队成员 · ${agents().length}`
            : `Team Agents · ${agents().length}`
        }
      >
        <If
          when={agents().length}
          else={
            <NextEmptyState
              testID="next-settings-agents-empty"
              size="card"
              load={agentsLoad}
              loading={
                <NextListSkeleton
                  label={uiText("loadingAgents")}
                  compact
                  rows={3}
                />
              }
              empty={{ title: uiText("settingsNoAgents") }}
            />
          }
        >
          <View
            style={{
              paddingHorizontal: space[16],
              paddingTop: space[8],
              paddingBottom: space[4],
            }}
          >
            <NextAgentFilterBar filters={filters} />
          </View>
          <If when={filters.matches().length === 0}>
            <NextEmptyState
              testID="next-agent-filter-empty"
              size="row"
              loading={null}
              empty={{ title: uiText("agentFilterNoMatches") }}
              announce
            />
          </If>
          <Each of={filters.matches()} key={(ag) => ag.id}>
            {(ag, idx) => {
              const isSystem = () => ag().systemRole === "captain";
              return (
                <SetRow
                  testID={`next-agent-row-${ag().id}`}
                  divider={idx() > 0}
                  leading={<WinkfoldAvatar id={ag().id} size={avatarSize} />}
                  title={ag().name}
                  description={`${machineNameOf(ag().machineId)} · ${ag().model || ag().runtime} · ${ag().plugins.length} ${lang() === "zh" ? "个插件" : "plugins"}`}
                  descriptionMono
                  trailing={
                    <View style={{ ...row, gap: space[4] }}>
                      <SetIconButton
                        testID={`next-agent-edit-${ag().id}`}
                        icon="pencil"
                        label={uiText("edit")}
                        onPress={() => openModal(ag())}
                      />
                      <If when={!isSystem() && host.can("agents.delete")}>
                        <SetIconButton
                          testID={`next-agent-delete-${ag().id}`}
                          icon="close"
                          label={uiText("delete")}
                          onPress={() => deletingAgent.set(ag())}
                        />
                      </If>
                    </View>
                  }
                />
              );
            }}
          </Each>
        </If>
      </SetSection>

      <If when={listError()}>
        {(msg) => <SetStatusBanner tone="red" text={msg()} />}
      </If>

      <If when={modalOpen()}>
        <Modal
          testID="next-agent-modal"
          title={
            editingId()
              ? `${lang() === "zh" ? "编辑智能体" : "Edit Agent"} · ${name()}`
              : uiText("newAgent")
          }
          width={modalWidth}
          dismissible={!busy()}
          headerLeading={
            <WinkfoldAvatar seed={wornAvatarSeed()} size={avatarSize} />
          }
          headerTabs={
            <SegControl
              testID="next-agent-modal-tabs"
              value={tab()}
              options={[
                { value: "basic", label: lang() === "zh" ? "基本" : "Basic" },
                {
                  value: "prompt",
                  label: lang() === "zh" ? "系统指令" : "Instructions",
                },
                {
                  value: "plugins",
                  label: lang() === "zh" ? "插件" : "Plugins",
                },
              ]}
              onChange={tab.set}
            />
          }
          onClose={() => modalOpen.set(false)}
          footer={
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                flex: 1,
                gap: space[8],
              }}
            >
              <If
                when={
                  editingId() &&
                  editingAgent()?.systemRole !== "captain" &&
                  host.can("agents.delete")
                }
                else={<View />}
              >
                <SetButton
                  testID="next-agent-modal-delete"
                  label={uiText("delete")}
                  tone="danger"
                  disabled={busy()}
                  onPress={() => {
                    const current = editingAgent();
                    if (current) deletingAgent.set(current);
                  }}
                />
              </If>
              <View style={{ ...row, gap: space[8] }}>
                <SetButton
                  label={uiText("cancel")}
                  disabled={busy()}
                  onPress={() => modalOpen.set(false)}
                />
                <SetButton
                  testID="next-agent-modal-save"
                  label={
                    editingId()
                      ? uiText("save")
                      : localizedText("Create", "创建")
                  }
                  tone="primary"
                  disabled={!canSave()}
                  busy={busy()}
                  onPress={saveAgent}
                />
              </View>
            </View>
          }
        >
          <View style={{ gap: space[16] }}>
            <If when={tab() === "basic"}>
              <View
                style={{ ...row, gap: space[12], alignItems: "flex-start" }}
              >
                <SetFormField
                  label={lang() === "zh" ? "名称" : "Name"}
                  style={{ flex: 1 }}
                >
                  <SetInput
                    testID="next-agent-name-input"
                    label={lang() === "zh" ? "名称" : "Name"}
                    value={name()}
                    placeholder="Neon"
                    style={controlLine}
                    onChange={name.set}
                  />
                </SetFormField>
                <SetFormField
                  label={lang() === "zh" ? "运行机器" : "Machine"}
                  style={{ flex: 1 }}
                >
                  <SetSelect
                    testID="next-agent-machine-select"
                    label={lang() === "zh" ? "运行机器" : "Machine"}
                    value={machineId()}
                    fullWidth
                    options={[
                      {
                        value: "",
                        label:
                          lang() === "zh"
                            ? "默认（主节点）"
                            : "Default (Primary)",
                      },
                      ...runnableMachines().map((m) => ({
                        value: m.id,
                        label: m.name,
                      })),
                    ]}
                    onChange={machineId.set}
                  />
                </SetFormField>
              </View>

              <View style={{ gap: space[4] }}>
                <View
                  style={{ ...row, gap: space[12], alignItems: "flex-start" }}
                >
                  <SetFormField
                    label={lang() === "zh" ? "运行时" : "Runtime"}
                    trailing={
                      <SetButton
                        testID="next-agent-runtimes-refresh"
                        label={lang() === "zh" ? "刷新" : "Refresh"}
                        tone="quiet"
                        size="sm"
                        icon="refresh"
                        busy={probing()}
                        onPress={() => void reprobe()}
                      />
                    }
                    style={{ flex: 1 }}
                  >
                    <SetSelect
                      testID="next-agent-runtime-select"
                      label={lang() === "zh" ? "运行时" : "Runtime"}
                      value={runtime()}
                      fullWidth
                      freezeOrderWhileOpen
                      options={runtimeOptions()}
                      onChange={(v) => {
                        const next = v as AgentRuntime;
                        if (next === runtime()) return;
                        runtime.set(next);
                        model.set("");
                        switchedModelSinceOpen.set(true);
                        if (isExternalRuntime(next)) {
                          persona.set("");
                          if (!machineId()) {
                            const preferred = preferredMachineId(machines());
                            if (preferred) machineId.set(preferred);
                          }
                        }
                        thinkingLevel.set(
                          keptLevel(
                            agentThinking(next, "", { runtimes: installed() }),
                            thinkingLevel(),
                          ),
                        );
                      }}
                    />
                  </SetFormField>
                  <SetFormField
                    label={lang() === "zh" ? "默认模型" : "Default Model"}
                    trailing={
                      <If
                        when={modelsLoadFailed()}
                        else={
                          <If
                            when={
                              runtime() === "eta" &&
                              configuredModels().length === 0 &&
                              props.onOpenModels
                            }
                          >
                            <View
                              role="link"
                              accessibilityLabel={localizedText(
                                "Go to model services",
                                "前往模型服务",
                              )}
                              onPress={props.onOpenModels}
                              style={{ cursor: "pointer" }}
                            >
                              <NextText
                                variant="caption"
                                tone="mutedInk"
                                style={{ textDecorationLine: "underline" }}
                              >
                                {localizedText(
                                  "Go to model services",
                                  "前往模型服务",
                                )}
                              </NextText>
                            </View>
                          </If>
                        }
                      >
                        <SetButton
                          testID="next-agent-model-retry"
                          label={uiText("runtimeRetry")}
                          tone="quiet"
                          size="sm"
                          disabled={probing()}
                          onPress={() => void reprobe()}
                        />
                      </If>
                    }
                    style={{ flex: 1 }}
                  >
                    <If
                      when={runtime() === "eta"}
                      else={
                        <If
                          when={
                            modelPickerState() === "loading" ||
                            modelPickerState() === "select"
                          }
                          else={
                            <SetInput
                              testID="next-agent-model-input"
                              label={
                                lang() === "zh" ? "默认模型" : "Default Model"
                              }
                              value={model()}
                              placeholder={uiText("runtimeDefault")}
                              mono
                              style={controlLine}
                              onChange={(v) => {
                                model.set(v);
                                switchedModelSinceOpen.set(true);
                                thinkingLevel.set(
                                  keptLevel(
                                    agentThinking(runtime(), v, {
                                      runtimes: installed(),
                                    }),
                                    thinkingLevel(),
                                  ),
                                );
                              }}
                            />
                          }
                        >
                          <SetSelect
                            testID={
                              modelPickerState() === "loading"
                                ? "next-agent-model-loading"
                                : "next-agent-model-select"
                            }
                            label={
                              lang() === "zh" ? "默认模型" : "Default Model"
                            }
                            value={
                              modelPickerState() === "loading" ? "" : model()
                            }
                            placeholder={uiText("loadingModels")}
                            busy={modelPickerState() === "loading"}
                            fullWidth
                            options={externalModelOptions()}
                            onChange={(v) => {
                              model.set(v);
                              switchedModelSinceOpen.set(true);
                              thinkingLevel.set(
                                keptLevel(thinkingSpec(), thinkingLevel()),
                              );
                            }}
                          />
                        </If>
                      }
                    >
                      <SetSelect
                        testID="next-agent-model-select"
                        label={lang() === "zh" ? "默认模型" : "Default Model"}
                        value={model()}
                        placeholder={uiText("selectModel")}
                        fullWidth
                        options={[
                          ...configuredModels().map((m) => ({
                            value: m.id,
                            label: m.label,
                          })),
                          ...(model() &&
                          !configuredModels().some((m) => m.id === model())
                            ? [{ value: model(), label: model() }]
                            : []),
                        ]}
                        onChange={(v) => {
                          model.set(v);
                          thinkingLevel.set(
                            keptLevel(thinkingSpec(), thinkingLevel()),
                          );
                        }}
                      />
                    </If>
                  </SetFormField>
                </View>
                <SetFormMessage
                  testID="next-agent-runtime-message"
                  text={runtimeMessage()?.text}
                  tone={runtimeMessage()?.tone}
                />
              </View>

              <If when={showThinking() || !isExternalRuntime(runtime())}>
                <View
                  style={{ ...row, gap: space[12], alignItems: "flex-start" }}
                >
                  <If when={showThinking()}>
                    <SetFormField
                      label={uiText("thinkingLevel")}
                      error={thinkingWarning()}
                      style={{ flex: 1 }}
                    >
                      <SetSelect
                        testID="next-agent-thinking-select"
                        label={uiText("thinkingLevel")}
                        value={probingThinking() ? "" : (thinkingLevel() ?? "")}
                        placeholder={uiText("loadingThinkingLevels")}
                        busy={probingThinking()}
                        fullWidth
                        options={
                          probingThinking()
                            ? []
                            : [
                                { value: "", label: uiText("modelDefault") },
                                ...thinkingSpec().levels.map((lvl) => ({
                                  value: lvl,
                                  label: lvl,
                                })),
                              ]
                        }
                        onChange={(v) =>
                          thinkingLevel.set(v ? (v as ThinkingLevel) : null)
                        }
                      />
                    </SetFormField>
                  </If>
                  <If
                    when={!isExternalRuntime(runtime())}
                    else={<View style={{ flex: 1 }} />}
                  >
                    <SetFormField
                      label={
                        lang() === "zh" ? "角色设定（Persona）" : "Persona"
                      }
                      style={{ flex: 1 }}
                    >
                      <SetSelect
                        testID="next-agent-persona-select"
                        label="Persona"
                        value={persona()}
                        fullWidth
                        options={personaOptions()}
                        onChange={persona.set}
                      />
                    </SetFormField>
                  </If>
                </View>
              </If>

              <If when={editingAgent()?.systemRole !== "captain"}>
                <View style={{ gap: space[12] }}>
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: space[12],
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                      <NextText variant="small" weight={weight.medium}>
                        {uiText("agentAllowSpawnWorkers")}
                      </NextText>
                      <NextText variant="caption" tone="muted">
                        {uiText("agentAllowSpawnWorkersHint")}
                      </NextText>
                    </View>
                    <SetToggle
                      testID="next-agent-allow-spawn-workers"
                      label={uiText("agentAllowSpawnWorkers")}
                      checked={allowSpawnWorkers()}
                      onChange={allowSpawnWorkers.set}
                    />
                  </View>

                  <If when={allowSpawnWorkers()}>
                    <View
                      style={{
                        ...row,
                        gap: space[12],
                        alignItems: "flex-start",
                      }}
                    >
                      <SetFormField
                        label={uiText("agentMaxConcurrentWorkers")}
                        style={{ flex: 1 }}
                      >
                        <SetSelect
                          testID="next-agent-max-concurrent-workers"
                          label={uiText("agentMaxConcurrentWorkers")}
                          value={String(maxConcurrentWorkers())}
                          fullWidth
                          options={Array.from(
                            {
                              length:
                                AGENT_WORKER_LIMITS.maxConcurrent.max -
                                AGENT_WORKER_LIMITS.maxConcurrent.min +
                                1,
                            },
                            (_, i) => {
                              const n =
                                AGENT_WORKER_LIMITS.maxConcurrent.min + i;
                              return { value: String(n), label: String(n) };
                            },
                          )}
                          onChange={(v) =>
                            maxConcurrentWorkers.set(
                              Number(v) ||
                                AGENT_WORKER_LIMITS.maxConcurrent.default,
                            )
                          }
                        />
                      </SetFormField>
                      <SetFormField
                        label={uiText("agentMaxWorkerDepth")}
                        style={{ flex: 1 }}
                      >
                        <SetSelect
                          testID="next-agent-max-worker-depth"
                          label={uiText("agentMaxWorkerDepth")}
                          value={String(maxWorkerDepth())}
                          fullWidth
                          options={Array.from(
                            {
                              length:
                                AGENT_WORKER_LIMITS.maxDepth.max -
                                AGENT_WORKER_LIMITS.maxDepth.min +
                                1,
                            },
                            (_, i) => {
                              const n = AGENT_WORKER_LIMITS.maxDepth.min + i;
                              return { value: String(n), label: String(n) };
                            },
                          )}
                          onChange={(v) =>
                            maxWorkerDepth.set(
                              Number(v) || AGENT_WORKER_LIMITS.maxDepth.default,
                            )
                          }
                        />
                      </SetFormField>
                    </View>
                  </If>
                </View>
              </If>

              <If when={editingId()}>
                <SetFormField
                  label={lang() === "zh" ? "头像" : "Avatar"}
                  trailing={
                    <SetButton
                      testID="next-agent-avatar-roll"
                      label={
                        lang() === "zh" ? "重新抽一张" : "Draw another face"
                      }
                      tone="quiet"
                      size="sm"
                      disabled={busy()}
                      onPress={drawNewAvatar}
                    />
                  }
                >
                  <View
                    style={{ ...row, gap: space[12], alignItems: "center" }}
                  >
                    <WinkfoldAvatar
                      testID={`next-agent-avatar-preview:${shownAvatarSeed()}`}
                      seed={shownAvatarSeed()}
                      size={avatar.xl}
                      frozen={false}
                      compact={false}
                    />
                    <View
                      style={{
                        ...row,
                        flex: 1,
                        minWidth: 0,
                        gap: space[8],
                        flexWrap: "wrap",
                      }}
                    >
                      <Each of={avatarHistory()} key={(seed) => seed}>
                        {(seed) => {
                          const active = () => wornAvatarSeed() === seed();
                          return (
                            <View
                              testID={`next-agent-avatar-history:${seed()}`}
                              role="button"
                              accessibilityLabel={avatarName(seed())}
                              accessibilityState={{ selected: active() }}
                              onPress={() => wearAvatarSeed(seed())}
                              focusVisibleStyle={focusRing(c())}
                              style={{
                                ...row,
                                gap: space[8],
                                paddingVertical: space[4],
                                paddingHorizontal: space[8],
                                borderRadius: radius.md,
                                borderWidth: border.hair,
                                borderColor: active() ? c().strong : c().border,
                                backgroundColor: active()
                                  ? nextElevation(c()).cardActive
                                  : nextElevation(c()).card,
                                cursor: "pointer",
                              }}
                            >
                              <WinkfoldAvatar
                                seed={seed()}
                                size={avatarChipSize}
                              />
                              <NextText
                                variant="caption"
                                weight={weight.medium}
                              >
                                {avatarName(seed())}
                              </NextText>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </View>
                  <AvatarLookPicker look={look} disabled={busy()} />
                </SetFormField>
              </If>
            </If>

            <If when={tab() === "prompt"}>
              <SetFormField
                label={
                  lang() === "zh"
                    ? "系统指令（System Prompt）"
                    : "System Instructions"
                }
              >
                <SetInput
                  testID="next-agent-prompt-input"
                  label="System Prompt"
                  value={instructions()}
                  multiline
                  placeholder={
                    lang() === "zh"
                      ? "定义该智能体的职责边界、沟通风格与交付规范…"
                      : "Define responsibilities, communication style, and delivery standards…"
                  }
                  onChange={instructions.set}
                  style={{ minHeight: promptMinHeight }}
                />
              </SetFormField>
            </If>

            <If when={tab() === "plugins"}>
              <SetFormField
                label={lang() === "zh" ? "允许使用的插件" : "Allowed Plugins"}
                trailing={
                  props.onOpenMarket ? (
                    <SetButton
                      testID="next-agent-plugins-market-btn"
                      label={uiText("browseMarket")}
                      tone="quiet"
                      size="sm"
                      onPress={props.onOpenMarket}
                    />
                  ) : undefined
                }
              >
                <If
                  when={installedPlugins().length}
                  else={
                    <View style={{ gap: space[8] }}>
                      <NextText variant="small" tone="muted">
                        {lang() === "zh"
                          ? "当前暂无已安装插件"
                          : "No installed plugins yet"}
                      </NextText>
                      <If when={props.onOpenMarket}>
                        <View
                          testID="next-agent-plugins-market-empty"
                          role="link"
                          accessibilityLabel={uiText("browseMarket")}
                          onPress={props.onOpenMarket}
                          style={{ cursor: "pointer", alignSelf: "flex-start" }}
                        >
                          <NextText
                            variant="small"
                            tone="mutedInk"
                            style={{ textDecorationLine: "underline" }}
                          >
                            {uiText("browseMarket")}
                          </NextText>
                        </View>
                      </If>
                    </View>
                  }
                >
                  <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                    <Each of={installedPlugins()} key={(pl) => pl.name}>
                      {(pl) => {
                        const active = () =>
                          selectedPlugins().includes(pl().name);
                        const needs = () => needsSetup(pl().name);
                        return (
                          <View
                            style={{
                              ...row,
                              gap: space[4],
                              alignItems: "center",
                            }}
                          >
                            <View
                              role="button"
                              accessibilityLabel={pl().name}
                              accessibilityState={{ selected: active() }}
                              onPress={() =>
                                needs() && !active()
                                  ? openSetup(pl().name)
                                  : togglePlugin(pl().name)
                              }
                              focusVisibleStyle={focusRing(c())}
                              style={{
                                paddingVertical: space[4],
                                paddingHorizontal: space[12],
                                borderRadius: radius.md,
                                borderWidth: border.hair,
                                borderColor: active() ? c().button : c().border,
                                backgroundColor: active()
                                  ? c().button
                                  : nextElevation(c()).recessed,
                                cursor: "pointer",
                              }}
                            >
                              <NextText
                                variant="small"
                                tone={active() ? "buttonInk" : "ink"}
                                weight={weight.medium}
                              >
                                {pl().name}
                              </NextText>
                            </View>
                            <If when={needs()}>
                              <SetButton
                                testID={`next-agent-plugin-configure:${pl().name}`}
                                label={uiText("configure")}
                                tone="quiet"
                                size="sm"
                                onPress={() => openSetup(pl().name)}
                              />
                            </If>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                </If>
              </SetFormField>
              <If when={setupItem()}>
                {(item) => (
                  <NextAgentPluginSetup
                    item={item()}
                    onClose={() => setupPlugin.set("")}
                  />
                )}
              </If>
            </If>

            <If when={error()}>
              {(msg) => <SetStatusBanner tone="red" text={msg()} />}
            </If>
          </View>
        </Modal>
      </If>
      <If when={deletingAgent()}>
        {(ag) => (
          <Modal
            testID="next-agent-delete-confirm-modal"
            title={lang() === "zh" ? "删除智能体？" : "Delete agent?"}
            width={confirmModalWidth}
            dismissible={!busy()}
            onClose={() => deletingAgent.set(undefined)}
            footer={
              <View
                style={{
                  ...row,
                  justifyContent: "flex-end",
                  flex: 1,
                  gap: space[8],
                }}
              >
                <SetButton
                  label={uiText("cancel")}
                  disabled={busy()}
                  onPress={() => deletingAgent.set(undefined)}
                />
                <SetButton
                  testID="next-agent-delete-confirm-btn"
                  label={uiText("delete")}
                  tone="danger"
                  disabled={busy()}
                  onPress={() => deleteAgent(ag().id)}
                />
              </View>
            }
          >
            <NextText variant="small" tone="muted">
              {lang() === "zh"
                ? `删除 ${ag().name}？其私聊将归档，文件会留在主机上。`
                : `Delete ${ag().name}? Its direct chat will be archived. Its files stay on the host.`}
            </NextText>
          </Modal>
        )}
      </If>
    </View>
  );
}
