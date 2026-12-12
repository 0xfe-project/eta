import type { MachineResults, MachineView } from "@eta/client-contracts";
import type { HostAddress } from "../../../services/host";
import { Clipboard, signal, View } from "nsh";
import { normalizeHostOrigin, useSavedHosts } from "../../../app/saved-hosts";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { problemText } from "../../../services/problem-text";
import { validateMaxActiveRuns } from "../../../shared/settings-builders";
import { colors, nextElevation, row } from "../../../shared/theme";
import { radius, space } from "../../../shared/tokens";
import { Modal, NextEmptyState, NextListSkeleton, NextText } from "../../ui";
import {
  SetButton,
  SetFormField,
  SetIconButton,
  SetInput,
  SetPill,
  SetRow,
  SetSection,
  SetSectionIntro,
  SetStatusBanner,
} from "./settings-primitives";

const machineModalWidth = 520;
const hostModalWidth = 480;

export function MachinesSection() {
  const host = useHost();
  const c = colors();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");

  const machinesLoad = useLoadState({ targets: () => ["machines"] });
  const machines = () => host.list<MachineView>("machines");
  const onlineCount = () =>
    machines().filter((m) => m.status === "online").length;

  const modalOpen = signal(false);
  const name = signal("");
  const hostUrl = signal("");
  const enrollment = signal<MachineResults["enroll"] | undefined>(undefined);
  const busy = signal(false);
  const copied = signal(false);
  const error = signal("");
  const listError = signal("");

  const editingMachine = signal<MachineView | undefined>(undefined);
  const editName = signal("");
  const editMaxRuns = signal("");
  const editError = signal("");

  const removingMachine = signal<MachineView | undefined>(undefined);
  const removePreview = signal<MachineResults["removePreview"] | undefined>(
    undefined,
  );
  const removeLoading = signal(false);
  const removeError = signal("");

  function openEditMachine(mc: MachineView) {
    editingMachine.set(mc);
    editName.set(mc.name);
    editMaxRuns.set(String(mc.maxActiveRuns ?? 4));
    editError.set("");
  }

  async function saveMachineEdit() {
    const mc = editingMachine();
    if (!mc || busy()) return;
    const nextName = editName().trim();
    if (!nextName) {
      editError.set(
        lang() === "zh" ? "机器名称不能为空" : "Machine name is required",
      );
      return;
    }
    const nextRuns = validateMaxActiveRuns(editMaxRuns());
    if (nextRuns === undefined) {
      editError.set(
        lang() === "zh"
          ? "最大并发任务数需为 1–20 之间的整数"
          : "Maximum task runs must be an integer between 1 and 20",
      );
      return;
    }
    busy.set(true);
    editError.set("");
    try {
      if (nextName !== mc.name && host.can("machines.rename")) {
        await host.call("machines", "rename", {
          machineId: mc.id,
          name: nextName,
        });
      }
      if (
        nextRuns !== mc.maxActiveRuns &&
        host.can("machines.setMaxActiveRuns")
      ) {
        await host.call("machines", "setMaxActiveRuns", {
          machineId: mc.id,
          maxActiveRuns: nextRuns,
        });
      }
      editingMachine.set(undefined);
    } catch (cause) {
      editError.set(problemText(cause));
    } finally {
      busy.set(false);
    }
  }

  async function openRemoveMachine(mc: MachineView) {
    removingMachine.set(mc);
    removePreview.set(undefined);
    removeError.set("");
    if (!host.can("machines.removePreview")) {
      removeLoading.set(false);
      return;
    }
    removeLoading.set(true);
    try {
      const preview = await host.call<MachineResults["removePreview"]>(
        "machines",
        "removePreview",
        { machineId: mc.id },
      );
      if (removingMachine()?.id === mc.id) {
        removePreview.set(preview);
      }
    } catch (cause) {
      if (removingMachine()?.id === mc.id) {
        removeError.set(problemText(cause));
      }
    } finally {
      if (removingMachine()?.id === mc.id) {
        removeLoading.set(false);
      }
    }
  }

  function openModal() {
    name.set("");
    hostUrl.set(host.address()?.origin ?? "");
    enrollment.set(undefined);
    copied.set(false);
    error.set("");
    modalOpen.set(true);
  }

  async function generatePairing() {
    if (busy()) return;
    busy.set(true);
    error.set("");
    try {
      const res = await host.call<MachineResults["enroll"]>(
        "machines",
        "enroll",
        {
          name: name().trim() || undefined,
          url: hostUrl().trim() || host.address()?.origin,
        },
      );
      enrollment.set(res);
      copied.set(false);
    } catch (cause) {
      error.set(problemText(cause));
    } finally {
      busy.set(false);
    }
  }

  async function removeMachine(id: string) {
    if (busy()) return;
    busy.set(true);
    listError.set("");
    removeError.set("");
    try {
      await host.call("machines", "remove", { machineId: id });
      removingMachine.set(undefined);
    } catch (cause) {
      const msg = problemText(cause);
      if (removingMachine()) removeError.set(msg);
      else listError.set(msg);
    } finally {
      busy.set(false);
    }
  }

  return (
    <View testID="next-settings-machines" style={{ gap: space[20] }}>
      <SetSectionIntro
        description={
          lang() === "zh"
            ? "管理主节点与远端 Daemon 执行机器"
            : "Manage the primary host and remote Daemon worker machines"
        }
        action={
          <SetButton
            testID="next-machines-add-btn"
            label={uiText("addMachine")}
            tone="primary"
            icon="plus"
            onPress={openModal}
          />
        }
      />

      <SetSection
        title={
          lang() === "zh"
            ? `已连接机器 · ${onlineCount()} 在线`
            : `Connected Machines · ${onlineCount()} online`
        }
      >
        <If
          when={machines().length}
          else={
            <NextEmptyState
              testID="next-settings-machines-empty"
              size="card"
              load={machinesLoad}
              loading={
                <NextListSkeleton
                  label={uiText("loadingMachines")}
                  compact
                  rows={3}
                />
              }
              empty={{
                title:
                  lang() === "zh"
                    ? "暂无已连接的机器"
                    : "No machines connected",
              }}
            />
          }
        >
          <Each of={machines()} key={(mc) => mc.id}>
            {(mc, idx) => (
              <SetRow
                testID={`next-machine-row-${mc().id}`}
                divider={idx() > 0}
                title={mc().name}
                titleBadge={
                  <SetPill
                    label={
                      mc().kind === "primary"
                        ? lang() === "zh"
                          ? "主节点"
                          : "Primary"
                        : "Daemon"
                    }
                    tone={mc().kind === "primary" ? "green" : "muted"}
                  />
                }
                description={[
                  mc().platform,
                  mc().version,
                  mc().status === "online"
                    ? lang() === "zh"
                      ? "在线"
                      : "Online"
                    : lang() === "zh"
                      ? "离线"
                      : "Offline",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                descriptionMono
                trailing={
                  <View style={{ ...row, gap: space[8] }}>
                    <NextText
                      variant="caption"
                      tone={mc().status === "online" ? "green" : "faint"}
                      mono
                    >
                      {mc().status === "online"
                        ? lang() === "zh"
                          ? "在线"
                          : "online"
                        : lang() === "zh"
                          ? "离线"
                          : "offline"}
                    </NextText>
                    <If
                      when={
                        host.can("machines.rename") ||
                        host.can("machines.setMaxActiveRuns")
                      }
                    >
                      <SetIconButton
                        testID={`next-machine-edit-${mc().id}`}
                        icon="pencil"
                        label={uiText("edit")}
                        onPress={() => openEditMachine(mc())}
                      />
                    </If>
                    <If
                      when={
                        mc().kind !== "primary" && host.can("machines.remove")
                      }
                    >
                      <SetIconButton
                        testID={`next-machine-remove-${mc().id}`}
                        icon="close"
                        label={lang() === "zh" ? "移除机器" : "Remove machine"}
                        onPress={() => void openRemoveMachine(mc())}
                      />
                    </If>
                  </View>
                }
              />
            )}
          </Each>
        </If>
      </SetSection>

      <If when={listError()}>
        {(msg) => <SetStatusBanner tone="red" text={msg()} />}
      </If>

      <If when={editingMachine()}>
        {(mc) => (
          <Modal
            testID="next-machine-edit-modal"
            title={uiText("machineRenameTitle", { name: mc().name })}
            width={hostModalWidth}
            dismissible={!busy()}
            onClose={() => editingMachine.set(undefined)}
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
                  onPress={() => editingMachine.set(undefined)}
                />
                <SetButton
                  testID="next-machine-edit-save"
                  label={uiText("save")}
                  tone="primary"
                  disabled={busy()}
                  onPress={() => void saveMachineEdit()}
                />
              </View>
            }
          >
            <View style={{ gap: space[12] }}>
              <SetFormField label={uiText("machineName")}>
                <SetInput
                  testID="next-machine-rename-input"
                  label={uiText("machineName")}
                  value={editName()}
                  onChange={editName.set}
                />
              </SetFormField>
              <SetFormField
                label={uiText("maximumTaskRuns")}
                hint={uiText("machineRunsField")}
              >
                <SetInput
                  testID="next-machine-max-runs-input"
                  label={uiText("maximumTaskRuns")}
                  value={editMaxRuns()}
                  mono
                  onChange={editMaxRuns.set}
                />
              </SetFormField>
              <If when={editError()}>
                {(msg) => <SetStatusBanner tone="red" text={msg()} />}
              </If>
            </View>
          </Modal>
        )}
      </If>

      <If when={removingMachine()}>
        {(mc) => (
          <Modal
            testID="next-machine-remove-modal"
            title={uiText("removeMachine2")}
            width={hostModalWidth}
            dismissible={!busy()}
            onClose={() => removingMachine.set(undefined)}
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
                  onPress={() => removingMachine.set(undefined)}
                />
                <SetButton
                  testID="next-machine-remove-confirm"
                  label={lang() === "zh" ? "移除机器" : "Remove machine"}
                  tone="danger"
                  disabled={busy() || removeLoading()}
                  onPress={() => void removeMachine(mc().id)}
                />
              </View>
            }
          >
            <View style={{ gap: space[12] }}>
              <NextText variant="small" tone="muted">
                {uiText("removeMachineWarning", { name: mc().name })}
              </NextText>
              <If when={removeLoading()}>
                <NextText variant="small" tone="muted">
                  {uiText("removeMachineLoading")}
                </NextText>
              </If>
              <If when={!removeLoading()}>
                <If when={removePreview()}>
                  {(p) => (
                    <SetStatusBanner
                      tone={
                        p().agents.length ||
                        p().projects.length ||
                        p().activeRuns
                          ? "warning"
                          : "muted"
                      }
                      text={
                        p().agents.length ||
                        p().projects.length ||
                        p().conversations.length ||
                        p().activeRuns
                          ? lang() === "zh"
                            ? `影响范围：${p().agents.length} 个智能体 · ${p().projects.length} 个项目 · ${p().conversations.length} 个会话 · ${p().activeRuns} 个运行中任务`
                            : `Affected: ${p().agents.length} agents · ${p().projects.length} projects · ${p().conversations.length} chats · ${p().activeRuns} active runs`
                          : uiText("removeMachineNoDependents")
                      }
                    />
                  )}
                </If>
              </If>
              <If when={removeError()}>
                {(msg) => <SetStatusBanner tone="red" text={msg()} />}
              </If>
            </View>
          </Modal>
        )}
      </If>

      <If when={modalOpen()}>
        <Modal
          testID="next-machine-modal"
          title={
            lang() === "zh"
              ? "添加远端执行机器（Daemon）"
              : "Add Remote Worker Machine (Daemon)"
          }
          width={machineModalWidth}
          dismissible={!busy()}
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
              <NextText variant="caption" tone="muted">
                {lang() === "zh"
                  ? "配对令牌为一次性有效"
                  : "Pairing token is single-use"}
              </NextText>
              <View style={{ ...row, gap: space[8] }}>
                <SetButton
                  label={uiText("close")}
                  onPress={() => modalOpen.set(false)}
                />
                <If when={!enrollment()}>
                  <SetButton
                    testID="next-machine-generate-btn"
                    label={uiText("machineGenerateCommand")}
                    tone="primary"
                    disabled={busy()}
                    onPress={() => void generatePairing()}
                  />
                </If>
              </View>
            </View>
          }
        >
          <View style={{ gap: space[12] }}>
            <View style={{ ...row, gap: space[12], alignItems: "flex-start" }}>
              <SetFormField
                label={
                  lang() === "zh"
                    ? "机器名称（可选）"
                    : "Machine Name (optional)"
                }
                style={{ flex: 1 }}
              >
                <SetInput
                  testID="next-machine-name-input"
                  label="Machine Name"
                  value={name()}
                  placeholder="linux-dev-box"
                  onChange={name.set}
                />
              </SetFormField>
              <SetFormField
                label={lang() === "zh" ? "主节点地址" : "Host URL"}
                style={{ flex: 1 }}
              >
                <SetInput
                  testID="next-machine-url-input"
                  label="Host URL"
                  value={hostUrl()}
                  placeholder="http://127.0.0.1:4242"
                  mono
                  onChange={hostUrl.set}
                />
              </SetFormField>
            </View>

            <If when={enrollment()}>
              {(enr) => (
                <View style={{ gap: space[8] }}>
                  <NextText variant="small" tone="mutedInk">
                    {lang() === "zh"
                      ? "在目标机器上运行以下命令以配对并加入当前主节点："
                      : "Run this command on the target machine to pair with this host:"}
                  </NextText>
                  <View
                    style={{
                      ...nextElevation(c()).surfaceStyle,
                      borderRadius: radius.md,
                      padding: space[12],
                    }}
                  >
                    <NextText
                      variant="small"
                      mono
                      style={{ userSelect: "text" }}
                    >
                      {enr().command}
                    </NextText>
                  </View>
                  <View style={{ ...row, justifyContent: "flex-end" }}>
                    <SetButton
                      label={
                        copied()
                          ? lang() === "zh"
                            ? "已复制"
                            : "Copied"
                          : lang() === "zh"
                            ? "复制命令"
                            : "Copy Command"
                      }
                      onPress={() => {
                        void Clipboard.writeText(enr().command).then(() =>
                          copied.set(true),
                        );
                      }}
                    />
                  </View>
                </View>
              )}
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

export function HostsSection(props: {
  onConnect: () => void;
  onSwitchHost?: (address: HostAddress) => void;
}) {
  const host = useHost();
  const savedHosts = useSavedHosts();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");

  const activeAddress = () => host.address();
  const activeOrigin = () => {
    const origin = activeAddress()?.origin;
    return origin ? (normalizeHostOrigin(origin) ?? origin) : undefined;
  };
  const activeConnected = () => host.state().status === "open";
  const activeUnsaved = () => {
    const origin = activeOrigin();
    if (!origin) return undefined;
    return savedHosts.hosts().some((item) => item.origin === origin)
      ? undefined
      : activeAddress();
  };
  const hosts = () => savedHosts.hosts();

  const modalOpen = signal(false);
  const alias = signal("");
  const originInput = signal("");
  const tokenInput = signal("");
  const error = signal("");

  const renamingOrigin = signal<string | undefined>(undefined);
  const renameDraft = signal("");

  function openRename(origin: string) {
    renamingOrigin.set(origin);
    renameDraft.set(savedHosts.displayName(origin));
  }

  function saveRename() {
    const origin = renamingOrigin();
    const next = renameDraft().trim();
    if (!origin || !next) return;
    savedHosts.rename(origin, next);
    renamingOrigin.set(undefined);
  }

  function openModal() {
    alias.set("");
    originInput.set("");
    tokenInput.set("");
    error.set("");
    modalOpen.set(true);
  }

  function saveAndConnect() {
    const normalized = normalizeHostOrigin(originInput().trim());
    if (!normalized) {
      error.set(
        lang() === "zh"
          ? "请输入有效的宿主地址（如 https://eta.example.com）"
          : "Enter a valid host address (e.g. https://eta.example.com)",
      );
      return;
    }
    const addr: HostAddress = {
      origin: normalized,
      ...(tokenInput().trim() ? { token: tokenInput().trim() } : {}),
    };
    savedHosts.remember(addr);
    if (alias().trim()) {
      savedHosts.rename(normalized, alias().trim());
    }
    modalOpen.set(false);
    if (props.onSwitchHost) props.onSwitchHost(addr);
    else props.onConnect();
  }

  return (
    <View testID="next-settings-hosts" style={{ gap: space[20] }}>
      <SetSectionIntro
        description={
          lang() === "zh"
            ? "已保存的 eta 宿主地址，可一键切换或连接新宿主"
            : uiText("hostsHint")
        }
        action={
          <SetButton
            testID="next-hosts-add-btn"
            label={lang() === "zh" ? "连接新宿主" : uiText("addHost")}
            tone="primary"
            icon="plus"
            onPress={openModal}
          />
        }
      />

      <If when={activeUnsaved()}>
        {(addr) => (
          <SetSection
            title={
              lang() === "zh" ? "当前连接（未保存）" : "Current Host (Unsaved)"
            }
          >
            <SetRow
              title={savedHosts.displayName(addr().origin)}
              titleBadge={
                <SetPill
                  label={
                    activeConnected()
                      ? uiText("hostCurrent")
                      : uiText("hostReconnecting")
                  }
                  tone={activeConnected() ? "green" : "warning"}
                />
              }
              description={addr().origin}
              descriptionMono
              trailing={
                <SetButton
                  testID="next-host-save-current-btn"
                  label={uiText("save")}
                  tone="primary"
                  onPress={() => savedHosts.remember(addr())}
                />
              }
            />
          </SetSection>
        )}
      </If>

      <SetSection
        title={
          lang() === "zh"
            ? `已保存的主机 · ${hosts().length}`
            : `Saved Hosts · ${hosts().length}`
        }
      >
        <If
          when={hosts().length}
          else={
            <SetRow
              title={activeOrigin() || uiText("noSavedHosts")}
              description={uiText("noSavedHostsHint")}
            />
          }
        >
          <Each of={hosts()} key={(h) => h.origin}>
            {(h, idx) => {
              const isCurrent = () => h().origin === activeOrigin();
              return (
                <SetRow
                  testID={`next-host-row-${idx()}`}
                  divider={idx() > 0}
                  title={savedHosts.displayName(h().origin)}
                  titleBadge={
                    isCurrent() ? (
                      <SetPill
                        label={lang() === "zh" ? "当前" : uiText("hostCurrent")}
                        tone="green"
                      />
                    ) : undefined
                  }
                  description={h().origin}
                  descriptionMono
                  trailing={
                    <View style={{ ...row, gap: space[8] }}>
                      <SetIconButton
                        testID={`next-host-rename-${idx()}`}
                        icon="pencil"
                        label={lang() === "zh" ? "重命名" : "Rename"}
                        onPress={() => openRename(h().origin)}
                      />
                      <If when={!isCurrent()}>
                        <SetButton
                          label={lang() === "zh" ? "切换" : "Switch"}
                          onPress={() => {
                            const addr: HostAddress = {
                              origin: h().origin,
                              token: h().token,
                              local: h().local,
                            };
                            if (props.onSwitchHost) props.onSwitchHost(addr);
                            else props.onConnect();
                          }}
                        />
                        <SetIconButton
                          icon="close"
                          label={lang() === "zh" ? "移除" : "Remove"}
                          onPress={() => savedHosts.remove(h().origin)}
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

      <If when={renamingOrigin()}>
        <Modal
          testID="next-host-rename-modal"
          title={lang() === "zh" ? "重命名主机" : "Rename Host"}
          width={hostModalWidth}
          onClose={() => renamingOrigin.set(undefined)}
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
                onPress={() => renamingOrigin.set(undefined)}
              />
              <SetButton
                testID="next-host-rename-save"
                label={uiText("save")}
                tone="primary"
                disabled={!renameDraft().trim()}
                onPress={saveRename}
              />
            </View>
          }
        >
          <SetFormField label={lang() === "zh" ? "别名" : "Alias"}>
            <SetInput
              testID="next-host-rename-input"
              label="Alias"
              value={renameDraft()}
              onChange={renameDraft.set}
              onSubmit={saveRename}
            />
          </SetFormField>
        </Modal>
      </If>

      <If when={modalOpen()}>
        <Modal
          testID="next-host-modal"
          title={lang() === "zh" ? "连接新宿主" : uiText("addHost")}
          width={hostModalWidth}
          onClose={() => modalOpen.set(false)}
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
                onPress={() => modalOpen.set(false)}
              />
              <SetButton
                testID="next-host-modal-save"
                label={lang() === "zh" ? "保存并连接" : "Save & Connect"}
                tone="primary"
                disabled={!originInput().trim()}
                onPress={saveAndConnect}
              />
            </View>
          }
        >
          <View style={{ gap: space[12] }}>
            <SetFormField label={lang() === "zh" ? "别名" : "Alias"}>
              <SetInput
                testID="next-host-alias-input"
                label="Alias"
                value={alias()}
                placeholder="staging-host"
                onChange={alias.set}
              />
            </SetFormField>
            <SetFormField label={lang() === "zh" ? "宿主地址" : "Host Address"}>
              <SetInput
                testID="next-host-origin-input"
                label="Host Address"
                value={originInput()}
                placeholder="https://eta.example.com"
                mono
                onChange={(v) => {
                  originInput.set(v);
                  error.set("");
                }}
                onSubmit={saveAndConnect}
              />
            </SetFormField>
            <SetFormField
              label={
                lang() === "zh" ? "访问令牌（可选）" : "Access Token (optional)"
              }
            >
              <SetInput
                testID="next-host-token-input"
                label="Access Token"
                value={tokenInput()}
                placeholder="eta_…"
                mono
                masked
                onChange={tokenInput.set}
              />
            </SetFormField>
            <If when={error()}>
              {(msg) => <SetStatusBanner tone="red" text={msg()} />}
            </If>
          </View>
        </Modal>
      </If>
    </View>
  );
}
