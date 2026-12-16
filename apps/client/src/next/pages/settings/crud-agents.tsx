import type {
  AgentResults,
  AgentRuntime,
  AgentRuntimeInfo,
  AgentView,
  LlmModel,
  MachineView,
  PluginView,
  ProvidersView,
  ThinkingLevel,
} from "@eta/client-contracts";
import {
  agentThinking,
  isExternalRuntime,
  keptLevel,
} from "@eta/client-contracts";
import { cleanup, effect, signal, untracked, View } from "nsh";
import { formatLocale, localizedText, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { problemText } from "../../../services/problem-text";
import {
  askRuntimes,
  externalModelPickerState,
  externalRuntimeInfo,
  LOGIN_COMMANDS,
  preferredMachineId,
  reasonText,
  runtimeLabelFor,
  runtimeListFor,
  runtimeReasonOf,
} from "../../../shared/agent-runtimes";
import { drawDistinctAvatarSeed } from "../../../shared/etavatar";
import {
  acpMachines,
  buildAgentPatch,
} from "../../../shared/settings-builders";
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
import { NextAgentPluginSetup } from "./agent-plugin-setup";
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
  const c = colors();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");

  const agents = () => host.people();
  const agentsLoad = useLoadState({ targets: () => ["agents"] });
  const machines = () => acpMachines(host.list<MachineView>("machines"));
  const installedPlugins = () => host.list<PluginView>("plugins");
  const configuredModels = () => {
    const fromProviders = (
      host.section<ProvidersView>("providers", "config")?.providers ?? []
    ).flatMap((p) =>
      p.models.map((m) => ({
        id: `${p.id}:${m.id}`,
        label: `${m.name || m.id} (${p.name || p.id})`,
      })),
    );
    const fromLlm = host.list<LlmModel>("llm", "models").map((m) => ({
      id: m.id,
      label: `${m.name || m.id} (${m.connector})`,
    }));
    const seen = new Set<string>();
    return [...fromProviders, ...fromLlm].filter((m) => {
      if (seen.has(m.id)) return false;
      seen.add(m.id);
      return true;
    });
  };

  const modalOpen = signal(false);
  const editingId = signal<string | undefined>(undefined);
  const tab = signal<AgentTab>("basic");
  /** The create wizard's step (1 name and model, 2 instructions, 3 plugins); an edit has tabs. */
  const step = signal(1);
  const setupPlugin = signal("");
  const name = signal("");
  const runtime = signal<AgentRuntime>("eta");
  const machineId = signal<string>("");
  const model = signal("");
  const thinkingLevel = signal<ThinkingLevel | null>(null);
  const persona = signal("");
  const instructions = signal("");
  const selectedPlugins = signal<string[]>([]);
  const avatarPending = signal<string | undefined>(undefined);
  const deletingAgent = signal<AgentView | undefined>(undefined);
  const busy = signal(false);
  const error = signal("");
  const listError = signal("");
  const installed = signal<AgentRuntimeInfo[] | null | undefined>(undefined);
  const probing = signal(false);
  const probeError = signal<string | undefined>(undefined);

  // The market's "back to new agent" lands here: each bump past the one seen at mount
  // reopens the create form, the way the classic tree's showSettings("Agents", "new") did.
  let seenAgentIntent = props.newAgentIntent?.() ?? 0;
  effect(() => {
    const intent = props.newAgentIntent?.() ?? 0;
    if (intent === seenAgentIntent) return;
    seenAgentIntent = intent;
    if (intent > 0) untracked(() => openModal());
  });

  effect(() => {
    if (!modalOpen()) return;
    const machine = machineId() || null;
    if (!host.can("agents.runtimes")) {
      installed.set([]);
      return;
    }
    let current = true;
    installed.set(undefined);
    probeError.set(undefined);
    cleanup(() => {
      current = false;
    });
    void askRuntimes(host, machine).then(
      (runtimes) => {
        if (current) installed.set(runtimes);
      },
      (cause) => {
        if (current) {
          installed.set(null);
          probeError.set(problemText(cause));
        }
      },
    );
  });

  async function reprobe() {
    if (probing()) return;
    const machine = machineId() || null;
    probing.set(true);
    probeError.set(undefined);
    try {
      const runtimes = await askRuntimes(host, machine, true);
      if ((machineId() || null) === machine) installed.set(runtimes);
    } catch (cause) {
      if ((machineId() || null) === machine) {
        installed.set(null);
        probeError.set(problemText(cause));
      }
    } finally {
      probing.set(false);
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
        badge: reason ? uiText(reasonText[reason]) : undefined,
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

  const thinkingSpec = () =>
    agentThinking(runtime(), model(), { runtimes: installed() });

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
    step.set(1);
    setupPlugin.set("");
    error.set("");
    probeError.set(undefined);
    probing.set(false);
    avatarPending.set(undefined);
    if (ag) {
      editingId.set(ag.id);
      name.set(ag.name);
      runtime.set(ag.runtime);
      machineId.set(ag.machineId ?? "");
      model.set(ag.model ?? "");
      thinkingLevel.set(ag.thinkingLevel ?? null);
      persona.set(!isExternalRuntime(ag.runtime) ? ag.persona : "");
      instructions.set(ag.instructions ?? "");
      selectedPlugins.set([...ag.plugins]);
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
    }
    modalOpen.set(true);
  }

  async function wearAvatarSeed(nextSeed: string) {
    const id = editingId();
    if (!id || busy() || nextSeed === wornAvatarSeed()) return;
    avatarPending.set(nextSeed);
    error.set("");
    try {
      await host.call<AgentResults["update"]>("agents", "update", {
        agentId: id,
        avatarSeed: nextSeed,
      });
    } catch (cause) {
      avatarPending.set(undefined);
      error.set(problemText(cause));
    }
  }

  function drawNewAvatar() {
    void wearAvatarSeed(drawDistinctAvatarSeed(wornAvatarSeed()));
  }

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
    return true;
  };

  async function saveAgent() {
    if (!canSave()) return;
    busy.set(true);
    error.set("");
    try {
      const saved = editingAgent();
      const targetMachine = machineId() || null;
      const payload = buildAgentPatch(saved, {
        name: name(),
        instructions: instructions(),
        model: model(),
        runtime: runtime(),
        plugins: selectedPlugins(),
        persona: isExternalRuntime(runtime()) ? "" : persona(),
        machineId: targetMachine,
        thinkingLevel: thinkingLevel(),
      });
      if (editingId()) {
        await host.call<AgentResults["update"]>("agents", "update", {
          agentId: editingId()!,
          ...payload,
        });
      } else {
        await host.call<AgentResults["create"]>("agents", "create", payload);
      }
      modalOpen.set(false);
    } catch (cause) {
      error.set(problemText(cause));
    } finally {
      busy.set(false);
    }
  }

  async function deleteAgent(id: string) {
    if (busy()) return;
    busy.set(true);
    error.set("");
    listError.set("");
    try {
      await host.call<AgentResults["delete"]>("agents", "delete", {
        agentId: id,
      });
      deletingAgent.set(undefined);
      if (editingId() === id) modalOpen.set(false);
    } catch (cause) {
      const msg = problemText(cause);
      if (modalOpen()) error.set(msg);
      else listError.set(msg);
    } finally {
      busy.set(false);
    }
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
    if (item) setupPlugin.set(item.name);
  }

  /** What the body shows: an edit follows the tabs; the create wizard follows its step. */
  const activeTab = (): AgentTab =>
    editingId()
      ? tab()
      : step() === 1
        ? "basic"
        : step() === 2
          ? "prompt"
          : "plugins";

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
          <Each of={agents()} key={(ag) => ag.id}>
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
          headerActions={
            <If
              when={editingId()}
              else={
                <View
                  testID="next-agent-wizard-steps"
                  style={{
                    ...row,
                    gap: space[8],
                    alignItems: "center",
                    minWidth: 0,
                    flexShrink: 1,
                  }}
                >
                  <NextText variant="caption" tone="muted" mono>
                    {`${step()}/3`}
                  </NextText>
                  <NextText variant="small" weight={weight.strong} lines={1}>
                    {step() === 1
                      ? localizedText("Name and model", "名称与模型")
                      : step() === 2
                        ? uiText("instructions")
                        : uiText("plugins")}
                  </NextText>
                  <NextText variant="caption" tone="muted" lines={1}>
                    {step() === 1
                      ? localizedText("Next: Instructions", "下一步：指令")
                      : step() === 2
                        ? localizedText("Next: Plugins", "下一步：插件")
                        : uiText("lastStep")}
                  </NextText>
                  <View style={{ ...row, gap: space[4] }}>
                    <Each of={[1, 2, 3] as const} key={(n) => n}>
                      {(n) => (
                        <View
                          style={{
                            width: space[8],
                            height: space[8],
                            borderRadius: radius.sm,
                            borderWidth: step() >= n() ? 0 : 1,
                            borderColor: c().strong,
                            backgroundColor:
                              step() === n()
                                ? c().ink
                                : step() > n()
                                  ? c().faint
                                  : undefined,
                          }}
                        />
                      )}
                    </Each>
                  </View>
                </View>
              }
            >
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
            </If>
          }
          onClose={() => modalOpen.set(false)}
          footer={
            <If
              when={editingId()}
              else={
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
                    onPress={() => modalOpen.set(false)}
                  />
                  <If when={step() > 1}>
                    <SetButton
                      testID="next-agent-modal-back"
                      label={localizedText("Previous", "上一步")}
                      disabled={busy()}
                      onPress={() => step.set(step() === 3 ? 2 : 1)}
                    />
                  </If>
                  <If
                    when={step() < 3}
                    else={
                      <SetButton
                        testID="next-agent-modal-save"
                        label={localizedText("Create", "创建")}
                        tone="primary"
                        disabled={!canSave()}
                        busy={busy()}
                        onPress={() => void saveAgent()}
                      />
                    }
                  >
                    <SetButton
                      testID="next-agent-modal-next"
                      label={uiText("next")}
                      tone="primary"
                      disabled={busy() || (step() === 1 && !name().trim())}
                      onPress={() => step.set(step() === 1 ? 2 : 3)}
                    />
                  </If>
                </View>
              }
            >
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
                    label={uiText("save")}
                    tone="primary"
                    disabled={!canSave()}
                    onPress={() => void saveAgent()}
                  />
                </View>
              </View>
            </If>
          }
        >
          <View style={{ gap: space[16] }}>
            <If when={activeTab() === "basic"}>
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
                      ...machines().map((m) => ({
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
                        disabled={probing()}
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
                      options={runtimeOptions()}
                      onChange={(v) => {
                        const next = v as AgentRuntime;
                        if (next === runtime()) return;
                        runtime.set(next);
                        model.set("");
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
                      <If when={modelsLoadFailed()}>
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
                              thinkingLevel.set(
                                keptLevel(thinkingSpec(), thinkingLevel()),
                              );
                            }}
                          />
                        </If>
                      }
                    >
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
                          style={{ cursor: "pointer", alignSelf: "flex-start" }}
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
                      <If
                        when={configuredModels().length > 0}
                        else={
                          <SetInput
                            testID="next-agent-model-input"
                            label={
                              lang() === "zh" ? "默认模型" : "Default Model"
                            }
                            value={model()}
                            placeholder="gemini-4-neon"
                            mono
                            style={controlLine}
                            onChange={(v) => {
                              model.set(v);
                              thinkingLevel.set(
                                keptLevel(
                                  agentThinking(runtime(), v, {}),
                                  thinkingLevel(),
                                ),
                              );
                            }}
                          />
                        }
                      >
                        <SetSelect
                          testID="next-agent-model-select"
                          label={lang() === "zh" ? "默认模型" : "Default Model"}
                          value={model()}
                          fullWidth
                          options={[
                            { value: "", label: uiText("modelDefault") },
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
                    </If>
                  </SetFormField>
                </View>
                <SetFormMessage
                  testID="next-agent-runtime-message"
                  text={runtimeMessage()?.text}
                  tone={runtimeMessage()?.tone}
                />
              </View>

              <View
                style={{ ...row, gap: space[12], alignItems: "flex-start" }}
              >
                <SetFormField
                  label={uiText("thinkingLevel")}
                  style={{ flex: 1 }}
                >
                  <SetSelect
                    testID="next-agent-thinking-select"
                    label={uiText("thinkingLevel")}
                    value={thinkingLevel() ?? ""}
                    fullWidth
                    options={[
                      { value: "", label: uiText("modelDefault") },
                      ...thinkingSpec().levels.map((lvl) => ({
                        value: lvl,
                        label: lvl,
                      })),
                    ]}
                    onChange={(v) =>
                      thinkingLevel.set(v ? (v as ThinkingLevel) : null)
                    }
                  />
                </SetFormField>
                <If
                  when={!isExternalRuntime(runtime())}
                  else={<View style={{ flex: 1 }} />}
                >
                  <SetFormField
                    label={lang() === "zh" ? "角色设定（Persona）" : "Persona"}
                    style={{ flex: 1 }}
                  >
                    <SetInput
                      testID="next-agent-persona-input"
                      label="Persona"
                      value={persona()}
                      placeholder={lang() === "zh" ? "可选" : "Optional"}
                      style={controlLine}
                      onChange={persona.set}
                    />
                  </SetFormField>
                </If>
              </View>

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
                      testID={`next-agent-avatar-preview:${wornAvatarSeed()}`}
                      seed={wornAvatarSeed()}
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
                              role="button"
                              accessibilityLabel={seed()}
                              accessibilityState={{ selected: active() }}
                              onPress={() => void wearAvatarSeed(seed())}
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
                                mono
                                weight={weight.medium}
                              >
                                {seed().slice(0, 8)}
                              </NextText>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </View>
                </SetFormField>
              </If>
            </If>

            <If when={activeTab() === "prompt"}>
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

            <If when={activeTab() === "plugins"}>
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
                              onPress={() => togglePlugin(pl().name)}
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
            </If>

            <If when={error()}>
              {(msg) => <SetStatusBanner tone="red" text={msg()} />}
            </If>
          </View>
        </Modal>
      </If>
      <If when={setupItem()}>
        {(item) => (
          <NextAgentPluginSetup
            item={item()}
            onClose={() => setupPlugin.set("")}
          />
        )}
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
                  onPress={() => void deleteAgent(ag().id)}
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
