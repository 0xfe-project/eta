import type {
  AgentResults,
  AgentRuntime,
  AgentView,
  MachineView,
  PluginView,
} from "@eta/client-contracts";
import { AGENT_RUNTIMES, isExternalRuntime } from "@eta/client-contracts";
import { signal, View } from "nsh";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  acpMachines,
  buildAgentPatch,
} from "../../../shared/settings-builders";
import { colors, focusRing, row } from "../../../shared/theme";
import { border, radius, space, weight } from "../../../shared/tokens";
import { Modal, NextText, SegControl, WinkfoldAvatar } from "../../ui";
import {
  SetButton,
  SetFormField,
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

type AgentTab = "basic" | "prompt" | "plugins";

export function AgentsSection() {
  const host = useHost();
  const c = colors();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");

  const agents = () => host.people();
  const machines = () => acpMachines(host.list<MachineView>("machines"));
  const installedPlugins = () => host.list<PluginView>("plugins");

  const modalOpen = signal(false);
  const editingId = signal<string | undefined>(undefined);
  const tab = signal<AgentTab>("basic");
  const name = signal("");
  const runtime = signal<AgentRuntime>("eta");
  const machineId = signal<string>("");
  const model = signal("");
  const instructions = signal("");
  const selectedPlugins = signal<string[]>([]);
  const avatarSeed = signal("neon");
  const busy = signal(false);
  const error = signal("");

  const editingAgent = (): AgentView | undefined =>
    editingId() ? host.agent(editingId()!) : undefined;

  function openModal(ag?: AgentView) {
    tab.set("basic");
    error.set("");
    if (ag) {
      editingId.set(ag.id);
      name.set(ag.name);
      runtime.set(ag.runtime);
      machineId.set(ag.machineId ?? "");
      model.set(ag.model ?? "");
      instructions.set(ag.instructions ?? "");
      selectedPlugins.set([...ag.plugins]);
      avatarSeed.set(ag.name || ag.id);
    } else {
      editingId.set(undefined);
      name.set("");
      runtime.set("eta");
      machineId.set(machines()[0]?.id ?? "");
      model.set("");
      instructions.set("");
      selectedPlugins.set([]);
      avatarSeed.set("neon");
    }
    modalOpen.set(true);
  }

  function togglePlugin(pluginName: string) {
    selectedPlugins.update((list) =>
      list.includes(pluginName)
        ? list.filter((p) => p !== pluginName)
        : [...list, pluginName],
    );
  }

  async function saveAgent() {
    if (busy() || !name().trim()) return;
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
        persona:
          saved && !isExternalRuntime(saved.runtime) ? saved.persona : "",
        machineId: targetMachine,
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
    try {
      await host.call<AgentResults["delete"]>("agents", "delete", {
        agentId: id,
      });
      if (editingId() === id) modalOpen.set(false);
    } catch (cause) {
      error.set(problemText(cause));
    } finally {
      busy.set(false);
    }
  }

  const machineNameOf = (id: string | null | undefined) => {
    if (!id) return lang() === "zh" ? "默认机器" : "Default";
    return machines().find((m) => m.id === id)?.name ?? id;
  };

  return (
    <View testID="next-settings-agents" style={{ gap: space[20] }}>
      <SetSectionIntro
        description={
          lang() === "zh"
            ? "配置团队智能体的模型、运行机器、系统指令与可用插件"
            : "Configure team agents, models, target machines, instructions, and plugins"
        }
        action={
          <SetButton
            testID="next-agents-new-btn"
            label={uiText("newAgent")}
            tone="primary"
            icon="plus"
            onPress={() => openModal()}
          />
        }
      />

      <SetSection
        title={
          lang() === "zh"
            ? `团队成员 · ${agents().length}`
            : `Team Agents · ${agents().length}`
        }
      >
        <If
          when={agents().length}
          else={<SetRow description={uiText("settingsNoAgents")} />}
        >
          <Each of={agents()} key={(ag) => ag.id}>
            {(ag, idx) => {
              const isSystem = () => ag().systemRole === "captain";
              return (
                <SetRow
                  testID={`next-agent-row-${ag().id}`}
                  divider={idx() > 0}
                  leading={
                    <WinkfoldAvatar
                      seed={ag().name || ag().id}
                      size={avatarSize}
                    />
                  }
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
                          onPress={() => void deleteAgent(ag().id)}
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
            <WinkfoldAvatar seed={name() || avatarSeed()} size={avatarSize} />
          }
          headerActions={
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
                  onPress={() => void deleteAgent(editingId()!)}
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
                  disabled={busy() || !name().trim()}
                  onPress={() => void saveAgent()}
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
                    onChange={name.set}
                  />
                </SetFormField>
                <SetFormField
                  label={lang() === "zh" ? "运行机器" : "Machine"}
                  style={{ flex: 1 }}
                >
                  <SetSelect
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

              <View
                style={{ ...row, gap: space[12], alignItems: "flex-start" }}
              >
                <SetFormField
                  label={lang() === "zh" ? "运行时" : "Runtime"}
                  style={{ flex: 1 }}
                >
                  <SetSelect
                    label={lang() === "zh" ? "运行时" : "Runtime"}
                    value={runtime()}
                    fullWidth
                    options={AGENT_RUNTIMES.map((rt) => ({
                      value: rt,
                      label: rt === "eta" ? uiText("etaBuiltIn") : rt,
                    }))}
                    onChange={(v) => runtime.set(v as AgentRuntime)}
                  />
                </SetFormField>
                <SetFormField
                  label={lang() === "zh" ? "默认模型" : "Default Model"}
                  style={{ flex: 1 }}
                >
                  <SetInput
                    testID="next-agent-model-input"
                    label={lang() === "zh" ? "默认模型" : "Default Model"}
                    value={model()}
                    placeholder="gemini-4-neon"
                    mono
                    onChange={model.set}
                  />
                </SetFormField>
              </View>

              <SetFormField
                label={
                  lang() === "zh"
                    ? "头像预览（Winkfold Bloom）"
                    : "Avatar Preview (Winkfold Bloom)"
                }
              >
                <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                  <Each of={["neon", "hydrogen", "gold", "captain"] as const}>
                    {(seed) => {
                      const active = () => avatarSeed() === seed();
                      return (
                        <View
                          role="button"
                          accessibilityLabel={seed()}
                          onPress={() => avatarSeed.set(seed())}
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
                              ? c().surface
                              : c().canvas,
                            cursor: "pointer",
                          }}
                        >
                          <WinkfoldAvatar seed={seed()} size={avatarChipSize} />
                          <NextText variant="small" weight={weight.medium}>
                            {seed()}
                          </NextText>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </SetFormField>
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
              >
                <If
                  when={installedPlugins().length}
                  else={
                    <NextText variant="small" tone="muted">
                      {lang() === "zh"
                        ? "当前暂无已安装插件"
                        : "No installed plugins yet"}
                    </NextText>
                  }
                >
                  <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                    <Each of={installedPlugins()} key={(pl) => pl.name}>
                      {(pl) => {
                        const active = () =>
                          selectedPlugins().includes(pl().name);
                        return (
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
                                : c().surface,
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
    </View>
  );
}
