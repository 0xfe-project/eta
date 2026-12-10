import type { MachineResults, MachineView } from "@eta/client-contracts";
import type { HostAddress } from "../../../services/host";
import { Clipboard, signal, View } from "nsh";
import { normalizeHostOrigin, useSavedHosts } from "../../../app/saved-hosts";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { colors, row } from "../../../shared/theme";
import { radius, space } from "../../../shared/tokens";
import { Modal, NextText } from "../../ui";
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
    try {
      await host.call("machines", "remove", { machineId: id });
    } catch (cause) {
      error.set(problemText(cause));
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
            <SetRow
              description={
                lang() === "zh" ? "暂无已连接的机器" : "No machines connected"
              }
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
                    <If when={mc().kind !== "primary"}>
                      <SetIconButton
                        testID={`next-machine-remove-${mc().id}`}
                        icon="close"
                        label={lang() === "zh" ? "移除机器" : "Remove machine"}
                        onPress={() => void removeMachine(mc().id)}
                      />
                    </If>
                  </View>
                }
              />
            )}
          </Each>
        </If>
      </SetSection>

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
                      backgroundColor: c().surface,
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
  const hosts = () => savedHosts.hosts();

  const modalOpen = signal(false);
  const alias = signal("");
  const originInput = signal("");
  const tokenInput = signal("");
  const error = signal("");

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
                    <If when={!isCurrent()}>
                      <View style={{ ...row, gap: space[8] }}>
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
                      </View>
                    </If>
                  }
                />
              );
            }}
          </Each>
        </If>
      </SetSection>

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
