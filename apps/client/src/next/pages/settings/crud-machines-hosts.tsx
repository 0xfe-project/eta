import type {
  MachineRemoveResult,
  MachineResults,
  MachineView,
  TailscaleServeStatusView,
} from "@eta/client-contracts";
import type { Read } from "../../../api/use-read";
import type { HostAddress } from "../../../services/host";
import { cleanup, Clipboard, signal, View } from "nsh";
import { machinesApi } from "../../../api/domains/machines";
import { queryErrorText } from "../../../api/eta-query";
import { useRead } from "../../../api/use-read";
import { createSubmitLock, useSubmit } from "../../../api/use-submit";
import { normalizeHostOrigin, useSavedHosts } from "../../../app/saved-hosts";
import { formatLocale, uiText } from "../../../i18n";
import { relativeTime, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { problemText } from "../../../services/problem-text";
import { useMachineUpdate } from "../../../shared/machine-update";
import {
  alternateTailscalePort,
  isMachineUpdatable,
  lanFirewallNotice,
  lanUrls,
  machineStatus,
  machineSystem,
  mergeLanAccessResult,
  mergeTailscaleServeResult,
  retrySameTailscalePort,
  tailscaleDiagnosticText,
  tailscaleHttpsUrl,
} from "../../../shared/remote-access";
import {
  canReachDaemonService,
  canStopDaemonService,
  daemonServiceRemovalNotice,
  daemonServiceRemovalTone,
} from "../../../shared/remove-daemon-service";
import { validateMaxActiveRuns } from "../../../shared/settings-builders";
import { useTailscaleServe } from "../../../shared/tailscale-serve";
import { row } from "../../../shared/theme";
import { space } from "../../../shared/tokens";
import { Modal, NextEmptyState, NextListSkeleton, NextText } from "../../ui";
import {
  NextAddMachineModal,
  NextMachineDetailModal,
  NextPhonePairingModal,
} from "./machine-modals";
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
  SetToggle,
} from "./settings-primitives";

const hostModalWidth = 480;
/** How long Copy reads "Copied" after a press. */
const copiedFeedbackMs = 1800;

type ChangeAddresses = Read<MachineResults["addresses"] | undefined>["set"];

/** Whether the host also listens on the local network, with its LAN address while it does. */
function LanAccessSection(props: {
  addresses: MachineResults["addresses"];
  onChange: ChangeAddresses;
}) {
  const host = useHost();
  const submit = useSubmit(machinesApi.mutations.setLanAccess, {
    errorPolicy: "inline",
  });
  const toggling = () => submit.pending();
  const turningOn = signal(false);
  const refused = signal(false);
  const lan = () => props.addresses.lan;
  const firewall = () =>
    lanFirewallNotice(lan(), { asking: turningOn(), refused: refused() });
  const url = () => lanUrls(props.addresses)[0];
  const on = () => Boolean(lan()?.enabled && !lan()?.error);
  const error = () => queryErrorText(submit.error()) || lan()?.error || "";

  const toggle = (enabled: boolean) => {
    if (toggling()) return;
    turningOn.set(enabled);
    refused.set(false);
    void submit.run(
      { enabled },
      {
        onSuccess: (result) => {
          refused.set(enabled && !result.lan.enabled);
          props.onChange((current) =>
            mergeLanAccessResult(current ?? props.addresses, result),
          );
        },
        onSettled: () => turningOn.set(false),
      },
    );
  };

  return (
    <SetSection
      searchRowId="machines-lan"
      testID="next-machines-lan-section"
      title={uiText("lanAccess")}
    >
      <SetRow
        testID="next-lan-access-row"
        description={
          on()
            ? (url() ?? uiText("lanAccessNoAddress"))
            : uiText("lanAccessOff")
        }
        descriptionMono={on() && Boolean(url())}
        trailing={
          <View style={{ ...row, gap: space[8] }}>
            <If when={on() ? url() : undefined}>
              {(address) => (
                <SetIconButton
                  testID="next-lan-access-copy"
                  icon="copy"
                  label={uiText("lanAccessCopyUrl")}
                  onPress={() => void Clipboard.writeText(address())}
                />
              )}
            </If>
            <SetToggle
              testID="next-lan-access-toggle"
              label={uiText("lanAccess")}
              checked={Boolean(lan()?.enabled)}
              disabled={toggling() || !host.can("machines.setLanAccess")}
              onChange={toggle}
            />
          </View>
        }
      />
      <If when={error()}>
        {(message) => (
          <SetRow divider>
            <NextText variant="small" tone="warningInk">
              {message()}
            </NextText>
          </SetRow>
        )}
      </If>
      <If when={firewall()}>
        {(notice) => (
          <SetRow
            divider
            testID="next-lan-firewall"
            trailing={
              <If when={notice().canAllow}>
                <SetButton
                  testID="next-lan-firewall-allow"
                  label={uiText("lanFirewallAllow")}
                  size="sm"
                  disabled={toggling()}
                  onPress={() => void toggle(true)}
                />
              </If>
            }
          >
            <NextText
              variant="small"
              tone="warningInk"
              style={{ flex: 1, minWidth: 0 }}
            >
              {notice().text}
            </NextText>
          </SetRow>
        )}
      </If>
    </SetSection>
  );
}

/** The host's access token: hidden until shown, copied, or replaced after a confirmation. */
function AccessTokenSection(props: {
  addresses: MachineResults["addresses"];
  onChange: ChangeAddresses;
}) {
  const host = useHost();
  const shown = signal(false);
  const copied = signal(false);
  const confirming = signal(false);
  const submit = useSubmit(machinesApi.mutations.rotateAccessToken, {
    errorPolicy: "inline",
  });
  const rotating = () => submit.pending();
  const rotateError = () => queryErrorText(submit.error());
  const token = () => props.addresses.accessToken;
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(copiedTimer));

  async function copy() {
    const value = token();
    if (!value) return;
    await Clipboard.writeText(value);
    copied.set(true);
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => copied.set(false), copiedFeedbackMs);
  }

  const rotate = () =>
    void submit.run(undefined, {
      onSuccess: (result) => {
        props.onChange((current) => ({
          ...(current ?? props.addresses),
          accessToken: result.accessToken,
        }));
        confirming.set(false);
      },
    });

  return (
    <SetSection
      searchRowId="machines-access-token"
      testID="next-machines-access-token-section"
      title={uiText("accessToken")}
    >
      <SetRow
        testID="next-access-token-row"
        description={
          token()
            ? shown()
              ? token()
              : "•".repeat(token()?.length ?? 0)
            : uiText("accessTokenOff")
        }
        descriptionMono={Boolean(token())}
        trailing={
          <If when={token()}>
            <View style={{ ...row, gap: space[8] }}>
              <SetButton
                testID="next-access-token-toggle"
                label={
                  shown()
                    ? uiText("accessTokenHide")
                    : uiText("accessTokenShow")
                }
                size="sm"
                onPress={() => shown.set(!shown())}
              />
              <SetButton
                testID="next-access-token-copy"
                label={copied() ? uiText("copied") : uiText("copy")}
                icon={copied() ? "check" : "copy"}
                size="sm"
                onPress={() => void copy()}
              />
              <If when={host.can("machines.rotateAccessToken")}>
                <SetButton
                  testID="next-access-token-regenerate"
                  label={uiText("accessTokenRegenerate")}
                  size="sm"
                  onPress={() => {
                    submit.clearError();
                    confirming.set(true);
                  }}
                />
              </If>
            </View>
          </If>
        }
      />
      <If when={confirming()}>
        <Modal
          testID="next-access-token-regenerate-modal"
          title={uiText("accessTokenRegenerateTitle")}
          width={hostModalWidth}
          dismissible={!rotating()}
          onClose={() => confirming.set(false)}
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
                disabled={rotating()}
                onPress={() => confirming.set(false)}
              />
              <SetButton
                testID="next-access-token-regenerate-confirm"
                label={
                  rotating()
                    ? uiText("accessTokenRegenerating")
                    : uiText("accessTokenRegenerate")
                }
                tone="danger"
                busy={rotating()}
                onPress={rotate}
              />
            </View>
          }
        >
          <View style={{ gap: space[12] }}>
            <NextText variant="small" tone="muted">
              {uiText("accessTokenRegenerateWarning")}
            </NextText>
            <If when={rotateError()}>
              {(message) => <SetStatusBanner tone="red" text={message()} />}
            </If>
          </View>
        </Modal>
      </If>
    </SetSection>
  );
}

function MachineListRow(props: {
  item: MachineView;
  divider: boolean;
  onInspect: (mc: MachineView) => void;
  onEdit: (mc: MachineView) => void;
  onRemove: (mc: MachineView) => void;
}) {
  const host = useHost();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");
  const machineUpdate = useMachineUpdate(() => props.item);
  const updatable = () => isMachineUpdatable(props.item);
  const pending = () => props.item.status === "pending";

  const pillTone = () => {
    if (machineUpdate.tone()) return machineUpdate.tone()!;
    if (pending() || props.item.build === "outdated") return "warning" as const;
    if (props.item.status === "online") return "green" as const;
    return "muted" as const;
  };

  const pillLabel = () => machineUpdate.label() ?? machineStatus(props.item);

  const meta = () =>
    [
      props.item.kind === "primary" ? uiText("machinePrimary") : undefined,
      props.item.status === "offline" && props.item.lastSeenAt
        ? uiText("machineLastSeen", {
            time: relativeTime(props.item.lastSeenAt),
          })
        : undefined,
      machineSystem(props.item.os) ?? props.item.platform,
      props.item.home,
      props.item.version,
      typeof props.item.maxActiveRuns === "number"
        ? uiText("machineCapacity", { count: props.item.maxActiveRuns })
        : undefined,
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <SetRow
      testID={`next-machine-row-${props.item.id}`}
      divider={props.divider}
      title={props.item.name}
      titleBadge={
        <View style={{ ...row, gap: space[4], flexWrap: "wrap" }}>
          <SetPill
            label={
              props.item.kind === "primary"
                ? uiText("machinePrimary")
                : "Daemon"
            }
            tone={props.item.kind === "primary" ? "blue" : "muted"}
          />
          <SetPill
            testID={`next-machine-status-${props.item.id}`}
            label={pillLabel()}
            tone={pillTone()}
            busy={machineUpdate.state() === "updating"}
          />
        </View>
      }
      description={
        machineUpdate.state() === "failed" && props.item.updateError
          ? problemText(props.item.updateError)
          : meta()
      }
      descriptionMono
      onPress={() => props.onInspect(props.item)}
      trailing={
        <View style={{ ...row, gap: space[8] }}>
          <If when={pending() && host.can("machines.approve")}>
            <SetButton
              testID={`next-machine-approve-${props.item.id}`}
              label={uiText("approve")}
              tone="primary"
              onPress={() => props.onInspect(props.item)}
            />
          </If>
          <If when={updatable() && host.can("machines.upgrade")}>
            <SetButton
              testID={`next-machine-upgrade-${props.item.id}`}
              label={
                machineUpdate.state() === "failed"
                  ? uiText("updateTryAgain")
                  : uiText("machineMenuUpdate")
              }
              busy={machineUpdate.pressed()}
              disabled={machineUpdate.pressed()}
              onPress={() => void machineUpdate.start()}
            />
          </If>
          <If
            when={
              !pending() &&
              (host.can("machines.rename") ||
                host.can("machines.setMaxActiveRuns"))
            }
          >
            <SetIconButton
              testID={`next-machine-edit-${props.item.id}`}
              icon="pencil"
              label={uiText("edit")}
              onPress={() => props.onEdit(props.item)}
            />
          </If>
          <If
            when={props.item.kind !== "primary" && host.can("machines.remove")}
          >
            <SetIconButton
              testID={`next-machine-remove-${props.item.id}`}
              icon="close"
              label={lang() === "zh" ? "移除机器" : uiText("removeMachine")}
              onPress={() => props.onRemove(props.item)}
            />
          </If>
        </View>
      }
    />
  );
}

export function MachinesSection() {
  const host = useHost();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");

  const machinesLoad = useLoadState({ targets: () => ["machines"] });
  const machines = () => host.list<MachineView>("machines");
  const onlineCount = () =>
    machines().filter((m) => m.status === "online").length;
  const pendingCount = () =>
    machines().filter((m) => m.status === "pending").length;

  const asksAddresses = host.can("machines.addresses");
  const addresses = useRead(machinesApi.queries.addresses, {
    errorPolicy: "silent",
    vars: () => (asksAddresses ? {} : undefined),
  });
  const serve = useTailscaleServe();
  const tsToggling = serve.toggling;

  const addModalOpen = signal(false);
  const pairingOpen = signal(false);
  const inspectingMachine = signal<MachineView | undefined>(undefined);
  const lock = createSubmitLock();
  const editing = useSubmit(machinesApi.mutations.edit, {
    errorPolicy: "inline",
    lock,
  });
  const removal = useSubmit(machinesApi.mutations.remove, {
    errorPolicy: "inline",
    lock,
  });
  const busy = lock.pending;
  const listError = signal("");

  const editingMachine = signal<MachineView | undefined>(undefined);
  const editName = signal("");
  const editMaxRuns = signal("");
  const editError = signal("");

  const removingMachine = signal<MachineView | undefined>(undefined);
  const stopDaemonServiceOnRemove = signal(false);
  const removeResult = signal<MachineRemoveResult | undefined>(undefined);
  const preview = useRead(machinesApi.queries.removePreview, {
    errorPolicy: "inline",
    vars: () => {
      const target = removingMachine();
      return target && host.can("machines.removePreview")
        ? { machineId: target.id }
        : undefined;
    },
  });
  const removeFailure = signal("");
  const removeError = () => removeFailure() || queryErrorText(preview.error());

  const toggleTailscale = (enabled: boolean, port?: number) =>
    serve.toggle(enabled, port, {
      onSuccess: (result) =>
        addresses.set((current) => mergeTailscaleServeResult(current, result)),
    });

  function openEditMachine(mc: MachineView) {
    editingMachine.set(mc);
    editName.set(mc.name);
    editMaxRuns.set(String(mc.maxActiveRuns ?? 4));
    editError.set("");
  }

  function saveMachineEdit() {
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
    editError.set("");
    void editing.run(
      {
        machineId: mc.id,
        name:
          nextName !== mc.name && host.can("machines.rename")
            ? nextName
            : undefined,
        maxActiveRuns:
          nextRuns !== mc.maxActiveRuns && host.can("machines.setMaxActiveRuns")
            ? nextRuns
            : undefined,
      },
      {
        onSuccess: () => editingMachine.set(undefined),
        onError: (cause) => editError.set(problemText(cause)),
      },
    );
  }

  function openRemoveMachine(mc: MachineView) {
    removeFailure.set("");
    removeResult.set(undefined);
    stopDaemonServiceOnRemove.set(false);
    removingMachine.set(mc);
  }

  function closeRemoved(id?: string) {
    const target = id ?? removingMachine()?.id;
    removingMachine.set(undefined);
    removeResult.set(undefined);
    stopDaemonServiceOnRemove.set(false);
    removeFailure.set("");
    if (target !== undefined && inspectingMachine()?.id === target)
      inspectingMachine.set(undefined);
  }

  function removeMachine(id: string) {
    if (busy()) return;
    listError.set("");
    removeFailure.set("");
    const target = removingMachine();
    const disableDaemonService =
      stopDaemonServiceOnRemove() &&
      target !== undefined &&
      canReachDaemonService(target);
    void removal.run(
      {
        machineId: id,
        ...(disableDaemonService ? { disableDaemonService: true } : {}),
      },
      {
        onSuccess: (removed) => {
          // Keep the dialog open when the host reports what happened to the remote service.
          if (removed.daemonService !== undefined) {
            removeResult.set(removed);
            return;
          }
          closeRemoved(id);
        },
        onError: (cause) => {
          const msg = problemText(cause);
          if (removingMachine()) removeFailure.set(msg);
          else listError.set(msg);
        },
      },
    );
  }

  const ts = (): TailscaleServeStatusView | undefined =>
    addresses.data()?.tailscaleServe;
  const tsDiagnostic = () =>
    serve.error() ||
    (ts()?.installed && ts()?.running
      ? (tailscaleDiagnosticText(ts()) ?? "")
      : !ts()?.installed || !ts()?.running
        ? (tailscaleDiagnosticText(ts()) ?? "")
        : "");
  const tsRetryPort = () => alternateTailscalePort(ts());
  const tsRetrySamePort = () => retrySameTailscalePort(ts());
  const tsCanToggle = () => {
    const status = ts();
    return (
      Boolean(status) &&
      host.can("machines.setTailscaleServe") &&
      !tsToggling() &&
      (status!.enabled ||
        status!.holderStatus === "ours" ||
        (status!.installed && status!.running))
    );
  };

  const machinesSummaryTitle = () => {
    if (pendingCount() > 0) {
      return lang() === "zh"
        ? `已连接机器 · ${onlineCount()} 在线 · ${pendingCount()} 等待批准`
        : `Connected Machines · ${onlineCount()} online · ${pendingCount()} awaiting approval`;
    }
    return lang() === "zh"
      ? `已连接机器 · ${onlineCount()} 在线`
      : `Connected Machines · ${onlineCount()} online`;
  };

  return (
    <View testID="next-settings-machines" style={{ gap: space[20] }}>
      <SetSectionIntro
        searchRowId="machines-phone-qr"
        description={
          lang() === "zh"
            ? "管理主节点、远端 Daemon 执行机器（审批、SSH 部署、升级）以及手机扫码与 Tailscale HTTPS 配对"
            : "Manage the primary host, remote Daemon worker machines, mobile QR pairing, and Tailscale HTTPS"
        }
        action={
          <View style={{ ...row, gap: space[8] }}>
            <If when={host.can("machines.phoneLink")}>
              <SetButton
                testID="next-machines-connect-phone-btn"
                label={uiText("connectPhone")}
                icon="link"
                onPress={() => pairingOpen.set(true)}
              />
            </If>
            <If when={host.can("machines.enroll")}>
              <SetButton
                testID="next-machines-add-btn"
                label={uiText("addMachine")}
                tone="primary"
                icon="plus"
                onPress={() => addModalOpen.set(true)}
              />
            </If>
          </View>
        }
      />

      <If when={ts()}>
        {(status) => (
          <SetSection
            searchRowId="machines-tailscale"
            testID="next-machines-tailscale-section"
            title={uiText("tailscaleHttps")}
          >
            <SetRow
              title={uiText("tailscaleHttps")}
              titleBadge={
                <SetPill
                  testID="next-tailscale-status-pill"
                  label={
                    tsToggling() === "enabling"
                      ? uiText("tailscaleHttpsEnabling")
                      : tsToggling() === "disabling"
                        ? uiText("tailscaleHttpsDisabling")
                        : status().enabled && status().activeUrl
                          ? lang() === "zh"
                            ? "已开启"
                            : "Active"
                          : status().installed && status().running
                            ? lang() === "zh"
                              ? "就绪"
                              : "Ready"
                            : lang() === "zh"
                              ? "未就绪"
                              : "Unavailable"
                  }
                  tone={
                    status().enabled && status().activeUrl
                      ? "green"
                      : status().diagnostic
                        ? "warning"
                        : "muted"
                  }
                  busy={Boolean(tsToggling())}
                />
              }
              description={
                status().enabled && status().activeUrl
                  ? status().activeUrl!
                  : status().magicDnsName && !tsDiagnostic()
                    ? tailscaleHttpsUrl(status().magicDnsName!, status().port)
                    : uiText("tailscaleHttpsReady")
              }
              descriptionMono={Boolean(status().enabled && status().activeUrl)}
              trailing={
                <SetToggle
                  testID="next-tailscale-toggle"
                  label={uiText("tailscaleHttps")}
                  checked={status().enabled}
                  disabled={!tsCanToggle()}
                  onChange={(checked) =>
                    toggleTailscale(
                      checked,
                      checked
                        ? tsRetrySamePort()
                        : !status().enabled && status().holderStatus === "ours"
                          ? status().port
                          : undefined,
                    )
                  }
                />
              }
            />
            <If when={tsDiagnostic()}>
              {(diag) => (
                <SetRow
                  testID="next-tailscale-diagnostic"
                  divider
                  trailing={
                    <View style={{ ...row, gap: space[8] }}>
                      <If
                        when={
                          host.can("machines.setTailscaleServe")
                            ? tsRetryPort()
                            : undefined
                        }
                      >
                        {(port) => (
                          <SetButton
                            label={uiText("tailscaleHttpsRetryPort", {
                              port: port(),
                            })}
                            disabled={Boolean(tsToggling())}
                            onPress={() => toggleTailscale(true, port())}
                          />
                        )}
                      </If>
                      <If
                        when={
                          host.can("machines.setTailscaleServe") &&
                          status().diagnostic === "probe-failed" &&
                          !status().enabled &&
                          status().holderStatus === "ours"
                        }
                      >
                        <SetButton
                          label={uiText("tailscaleHttpsTurnOff")}
                          disabled={Boolean(tsToggling())}
                          onPress={() => toggleTailscale(false, status().port)}
                        />
                      </If>
                      <If
                        when={
                          host.can("machines.setTailscaleServe") &&
                          status().diagnostic === "probe-failed" &&
                          status().enabled
                        }
                      >
                        <SetButton
                          label={uiText("retry")}
                          disabled={Boolean(tsToggling())}
                          onPress={() =>
                            toggleTailscale(true, tsRetrySamePort())
                          }
                        />
                      </If>
                    </View>
                  }
                >
                  <NextText variant="small" tone="warningInk">
                    {diag()}
                  </NextText>
                </SetRow>
              )}
            </If>
            <If when={status().enabled || status().holderStatus === "ours"}>
              <SetRow divider>
                <NextText
                  variant="small"
                  tone="muted"
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {uiText("tailscaleHttpsTokenHint")}
                </NextText>
              </SetRow>
            </If>
          </SetSection>
        )}
      </If>

      <If
        when={addresses.data()?.lan?.available ? addresses.data() : undefined}
      >
        {(info) => (
          <LanAccessSection addresses={info()} onChange={addresses.set} />
        )}
      </If>

      <If when={addresses.data()}>
        {(info) => (
          <AccessTokenSection addresses={info()} onChange={addresses.set} />
        )}
      </If>

      <SetSection searchRowId="machines-nodes" title={machinesSummaryTitle()}>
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
                title: uiText("noMachinesYet"),
                description: uiText("noMachinesYetHint"),
              }}
            />
          }
        >
          <Each of={machines()} key={(mc) => mc.id}>
            {(mc, idx) => (
              <MachineListRow
                item={mc()}
                divider={idx() > 0}
                onInspect={(target) => inspectingMachine.set(target)}
                onEdit={openEditMachine}
                onRemove={(target) => openRemoveMachine(target)}
              />
            )}
          </Each>
        </If>
      </SetSection>

      <If when={listError()}>
        {(msg) => <SetStatusBanner tone="red" text={msg()} />}
      </If>

      <If when={pairingOpen()}>
        <NextPhonePairingModal
          initialAddresses={addresses.data()}
          onAddressesChange={addresses.set}
          onClose={() => pairingOpen.set(false)}
        />
      </If>

      <If when={addModalOpen()}>
        <NextAddMachineModal onClose={() => addModalOpen.set(false)} />
      </If>

      <If when={inspectingMachine()}>
        {(mc) => {
          const live = () => machines().find((m) => m.id === mc().id) ?? mc();
          return (
            <NextMachineDetailModal
              item={live()}
              onEdit={(target) => {
                inspectingMachine.set(undefined);
                openEditMachine(target);
              }}
              onRemove={(target) => {
                inspectingMachine.set(undefined);
                openRemoveMachine(target);
              }}
              onClose={() => inspectingMachine.set(undefined)}
            />
          );
        }}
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
                  onPress={saveMachineEdit}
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
                  autoFocus
                  onChange={editName.set}
                  onSubmit={saveMachineEdit}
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
                  onSubmit={saveMachineEdit}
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
            onClose={() => {
              if (removeResult() !== undefined) closeRemoved();
              else removingMachine.set(undefined);
            }}
            footer={
              <If
                when={removeResult()}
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
                      onPress={() => removingMachine.set(undefined)}
                    />
                    <SetButton
                      testID="next-machine-remove-confirm"
                      label={
                        busy() ? uiText("removing") : uiText("removeMachine")
                      }
                      tone="danger"
                      busy={busy()}
                      disabled={
                        busy() || preview.loading() || Boolean(removeError())
                      }
                      onPress={() => removeMachine(mc().id)}
                    />
                  </View>
                }
              >
                <View
                  style={{
                    ...row,
                    justifyContent: "flex-end",
                    flex: 1,
                    gap: space[8],
                  }}
                >
                  <SetButton
                    testID="next-machine-remove-done"
                    label={uiText("close")}
                    onPress={() => closeRemoved()}
                  />
                </View>
              </If>
            }
          >
            <View style={{ gap: space[12] }}>
              <NextText variant="small" tone="muted">
                {uiText("removeMachineWarning", { name: mc().name })}
              </NextText>
              <If when={removeResult()}>
                {(res) => (
                  <SetStatusBanner
                    tone={daemonServiceRemovalTone(res().daemonService!)}
                    text={daemonServiceRemovalNotice(res().daemonService!)}
                  />
                )}
              </If>
              <If
                when={
                  removeResult() === undefined && canStopDaemonService(mc())
                }
              >
                <View
                  style={{ ...row, gap: space[12], alignItems: "flex-start" }}
                >
                  <View style={{ flex: 1, gap: space[4] }}>
                    <NextText variant="small">
                      {uiText("removeMachineStopService")}
                    </NextText>
                    <NextText variant="small" tone="muted">
                      {canReachDaemonService(mc())
                        ? uiText("removeMachineStopServiceHint")
                        : uiText("removeMachineStopServiceOffline")}
                    </NextText>
                  </View>
                  <SetToggle
                    testID="next-machine-remove-stop-service"
                    label={uiText("removeMachineStopService")}
                    checked={stopDaemonServiceOnRemove()}
                    disabled={!canReachDaemonService(mc()) || busy()}
                    onChange={stopDaemonServiceOnRemove.set}
                  />
                </View>
              </If>
              <If when={removeResult() === undefined && preview.loading()}>
                <NextText variant="small" tone="muted">
                  {uiText("removeMachineLoading")}
                </NextText>
              </If>
              <If when={removeResult() === undefined && !preview.loading()}>
                <If when={preview.data()}>
                  {(p) => (
                    <SetStatusBanner
                      tone={
                        p().agents.length ||
                        p().projects.length ||
                        p().conversations.length ||
                        p().activeRuns ||
                        p().activeReplies
                          ? "warning"
                          : "muted"
                      }
                      text={
                        p().agents.length ||
                        p().projects.length ||
                        p().conversations.length ||
                        p().activeRuns ||
                        p().activeReplies
                          ? lang() === "zh"
                            ? `影响范围：${p().agents.length} 个智能体 · ${p().projects.length} 个项目 · ${p().conversations.length} 个会话 · ${p().activeRuns} 个运行中任务 · ${p().activeReplies} 条进行中回复`
                            : `Affected: ${p().agents.length} agents · ${p().projects.length} projects · ${p().conversations.length} chats · ${p().activeRuns} active runs · ${p().activeReplies} active replies`
                          : uiText("removeMachineNoDependents")
                      }
                    />
                  )}
                </If>
              </If>
              <If when={removeResult() === undefined}>
                <If when={removeError()}>
                  {(msg) => <SetStatusBanner tone="red" text={msg()} />}
                </If>
              </If>
            </View>
          </Modal>
        )}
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
        searchRowId="hosts-list"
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
              const meta = () =>
                [
                  h().origin,
                  h().lastConnectedAt > 0
                    ? uiText("hostLastConnected", {
                        time: relativeTime(h().lastConnectedAt),
                      })
                    : undefined,
                ]
                  .filter(Boolean)
                  .join(" · ");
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
                  description={meta()}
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
              autoFocus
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
