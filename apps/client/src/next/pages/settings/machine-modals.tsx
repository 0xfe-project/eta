import type {
  BoardTaskDetail,
  BoardTaskView,
  MachineInstallView,
  MachineResults,
  MachineView,
  TailscaleServeStatusView,
} from "@eta/client-contracts";
import { cleanup, Clipboard, effect, Image, signal, View } from "nsh";
import { machinesApi } from "../../../api/domains/machines";
import { queryErrorText } from "../../../api/eta-query";
import { createSubmitLock, useSubmit } from "../../../api/use-submit";
import { formatLocale, uiText } from "../../../i18n";
import { relativeTime, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { useMachineUpdate } from "../../../shared/machine-update";
import {
  alternateTailscalePort,
  isLoopbackUrl,
  isMachineUpdatable,
  MACHINE_INSTALL_STAGES,
  machineStatus,
  machineSystem,
  mergeTailscaleServeResult,
  normalizeCustomHostUrl,
  qrCodeSvgDataUri,
  retrySameTailscalePort,
  routeChipLabel,
  tailscaleDiagnosticText,
  tailscaleHttpsUrl,
} from "../../../shared/remote-access";
import { sshHostLabel, sshHostSelectable } from "../../../shared/ssh-hosts";
import {
  sshDestination,
  sshInstallReachability,
  sshInstallUrl,
  sshPortInvalid,
  sshPortOf,
} from "../../../shared/ssh-target";
import { useSshTargets } from "../../../shared/ssh-targets";
import { useTailscaleServe } from "../../../shared/tailscale-serve";
import { colors, nextElevation, row } from "../../../shared/theme";
import { border, radius, space } from "../../../shared/tokens";
import { Modal, NextText, SegControl } from "../../ui";
import {
  SetButton,
  SetFormField,
  SetInput,
  SetPill,
  SetRow,
  SetSection,
  SetStatusBanner,
  SetToggle,
} from "./settings-primitives";

const pairingModalWidth = 480;
const machineModalWidth = 540;
const detailModalWidth = 540;
const qrCodeSize = 160;
const INSTALL_SLOW_MS = 10_000;

/**
 * Connect Phone QR pairing modal with route chips, custom URL fallback, and Tailscale HTTPS setup.
 */
export function NextPhonePairingModal(props: {
  initialAddresses?: MachineResults["addresses"];
  onAddressesChange?: (next: MachineResults["addresses"]) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());

  const addresses = signal<MachineResults["addresses"] | undefined>(
    props.initialAddresses,
  );
  const tailscale = signal<TailscaleServeStatusView | undefined>(
    props.initialAddresses?.tailscaleServe,
  );
  const loadingAddresses = signal(
    host.can("machines.addresses") && !props.initialAddresses,
  );
  const mode = signal<"route" | "custom">("route");
  const selectedUrl = signal("");
  const customInput = signal("");
  const customError = signal("");
  const qr = signal<{ link: string; url: string; image: string } | undefined>(
    undefined,
  );
  const qrError = signal("");
  const qrBusy = signal(false);
  const serve = useTailscaleServe();
  const tailscaleBusy = serve.toggling;
  const copied = signal(false);
  let qrSeq = 0;

  const reachableRoutes = () =>
    (addresses()?.routes ?? []).filter((route) => route.reachable);
  const hasReachable = () => reachableRoutes().length > 0;
  const ts = () => tailscale() ?? addresses()?.tailscaleServe;
  const tsDiagnostic = () => tailscaleDiagnosticText(ts());
  const retryPort = () => alternateTailscalePort(ts());
  const retrySamePort = () => retrySameTailscalePort(ts());
  const canEnableTailscale = () => {
    const status = ts();
    return (
      host.can("machines.setTailscaleServe") &&
      !!status &&
      status.installed &&
      status.running
    );
  };

  async function generate(url?: string) {
    const seq = ++qrSeq;
    qrBusy.set(true);
    qrError.set("");
    qr.set(undefined);
    copied.set(false);
    if (url && isLoopbackUrl(url)) {
      qrBusy.set(false);
      return;
    }
    try {
      const link = await host.call<MachineResults["phoneLink"]>(
        "machines",
        "phoneLink",
        url ? { url } : {},
      );
      if (seq !== qrSeq) return;
      if (isLoopbackUrl(link.url)) return;
      qr.set({
        ...link,
        image: qrCodeSvgDataUri(link.link),
      });
    } catch {
      if (seq !== qrSeq) return;
      qrError.set(uiText("phoneCodeFailed"));
    } finally {
      if (seq === qrSeq) qrBusy.set(false);
    }
  }

  async function loadInitial() {
    if (!host.can("machines.addresses")) {
      await generate();
      return;
    }
    loadingAddresses.set(!addresses());
    try {
      const next = await host.call<MachineResults["addresses"]>(
        "machines",
        "addresses",
        {},
      );
      addresses.set(next);
      tailscale.set(next.tailscaleServe);
      props.onAddressesChange?.(next);
      const best =
        next.preferredUrl ??
        next.routes.find((route) => route.reachable)?.url ??
        "";
      if (best && !isLoopbackUrl(best)) {
        mode.set("route");
        selectedUrl.set(best);
        void generate(best);
      }
    } catch {
      await generate();
    } finally {
      loadingAddresses.set(false);
    }
  }

  function setTailscaleServe(enabled: boolean, port?: number) {
    if (tailscaleBusy()) return;
    qrError.set("");
    serve.toggle(enabled, port, {
      onSuccess: (result) => {
        const merged = mergeTailscaleServeResult(addresses(), result);
        addresses.set(merged);
        tailscale.set(result.tailscaleServe);
        props.onAddressesChange?.(merged);
        if (!enabled || !result.ok) return;
        const nextUrl =
          result.tailscaleServe.activeUrl ??
          result.preferredUrl ??
          result.routes.find((route) => route.reachable)?.url ??
          "";
        if (nextUrl && !isLoopbackUrl(nextUrl)) {
          mode.set("route");
          selectedUrl.set(nextUrl);
          void generate(nextUrl);
        }
      },
      onError: (error) => qrError.set(problemText(error)),
    });
  }

  function submitCustomUrl() {
    const parsed = normalizeCustomHostUrl(customInput());
    if (!parsed.ok) {
      customError.set(
        uiText(
          parsed.reason === "loopback"
            ? "phoneCustomUrlLoopback"
            : "phoneCustomUrlInvalid",
        ),
      );
      return;
    }
    customError.set("");
    mode.set("custom");
    selectedUrl.set(parsed.url);
    void generate(parsed.url);
  }

  void loadInitial();

  const customForm = () => (
    <SetFormField
      label={uiText("phoneCustomUrlLabel")}
      error={customError() || undefined}
    >
      <View style={{ ...row, gap: space[8] }}>
        <SetInput
          testID="next-phone-custom-url-input"
          label={uiText("phoneHostAddress")}
          value={customInput()}
          placeholder={uiText("phoneRoutePlaceholder")}
          mono
          invalid={Boolean(customError())}
          onChange={(value) => {
            customInput.set(value);
            customError.set("");
          }}
          onSubmit={submitCustomUrl}
          style={{ flex: 1, minWidth: 0 }}
        />
        <SetButton
          testID="next-phone-custom-url-submit"
          label={uiText("generateCode")}
          tone="primary"
          busy={qrBusy()}
          disabled={!customInput().trim()}
          onPress={submitCustomUrl}
        />
      </View>
    </SetFormField>
  );

  return (
    <Modal
      testID="next-phone-pairing-modal"
      title={uiText("scanWithYourPhone")}
      subtitle={uiText("connectPhone")}
      width={pairingModalWidth}
      onClose={props.onClose}
      footer={
        <View style={{ ...row, justifyContent: "flex-end", flex: 1 }}>
          <SetButton label={uiText("close")} onPress={props.onClose} />
        </View>
      }
    >
      <View style={{ gap: space[12] }}>
        <If
          when={!loadingAddresses()}
          else={
            <NextText variant="small" tone="muted">
              {uiText("generatingTheCode")}
            </NextText>
          }
        >
          <If
            when={hasReachable() || Boolean(qr())}
            else={
              <View style={{ gap: space[12] }}>
                <SetStatusBanner
                  tone="warning"
                  text={uiText("phoneCantReachThisAddress")}
                />
                <If when={canEnableTailscale()}>
                  <View style={{ gap: space[4] }}>
                    <SetButton
                      testID="next-phone-enable-tailscale"
                      label={
                        tailscaleBusy() === "enabling"
                          ? uiText("tailscaleHttpsEnabling")
                          : uiText("tailscaleHttpsEnable")
                      }
                      tone="primary"
                      busy={tailscaleBusy() === "enabling"}
                      disabled={tailscaleBusy() === "disabling"}
                      onPress={() => setTailscaleServe(true, retrySamePort())}
                    />
                    <If when={ts()?.magicDnsName && !tsDiagnostic()}>
                      <NextText variant="caption" mono tone="muted" lines={1}>
                        {tailscaleHttpsUrl(ts()!.magicDnsName!, ts()!.port)}
                      </NextText>
                    </If>
                  </View>
                </If>
                <If when={tsDiagnostic()}>
                  {(detail) => (
                    <View style={{ gap: space[8] }}>
                      <SetStatusBanner
                        tone={
                          ts()?.diagnostic === "not-installed" ||
                          ts()?.diagnostic === "not-running"
                            ? "muted"
                            : "warning"
                        }
                        text={detail()}
                      />
                      <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                        <If when={retryPort()}>
                          {(port) => (
                            <SetButton
                              label={uiText("tailscaleHttpsRetryPort", {
                                port: port(),
                              })}
                              busy={tailscaleBusy() === "enabling"}
                              disabled={tailscaleBusy() === "disabling"}
                              onPress={() => setTailscaleServe(true, port())}
                            />
                          )}
                        </If>
                        <If
                          when={
                            host.can("machines.setTailscaleServe") &&
                            (ts()?.enabled || ts()?.holderStatus === "ours")
                          }
                        >
                          <SetButton
                            label={
                              tailscaleBusy() === "disabling"
                                ? uiText("tailscaleHttpsDisabling")
                                : uiText("tailscaleHttpsDisable")
                            }
                            busy={tailscaleBusy() === "disabling"}
                            disabled={tailscaleBusy() === "enabling"}
                            onPress={() => setTailscaleServe(false, ts()?.port)}
                          />
                        </If>
                      </View>
                      <If when={ts()?.enabled || ts()?.holderStatus === "ours"}>
                        <NextText variant="caption" tone="muted">
                          {uiText("tailscaleHttpsTokenHint")}
                        </NextText>
                      </If>
                    </View>
                  )}
                </If>
                <If when={qrError()}>
                  {(msg) => <SetStatusBanner tone="red" text={msg()} />}
                </If>
                {customForm()}
              </View>
            }
          >
            <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
              <Each of={reachableRoutes()} key={(route) => route.url}>
                {(route) => (
                  <SetButton
                    testID={`next-phone-route-${route().kind}`}
                    label={routeChipLabel(route(), reachableRoutes())}
                    tone={
                      mode() === "route" && selectedUrl() === route().url
                        ? "primary"
                        : "secondary"
                    }
                    onPress={() => {
                      mode.set("route");
                      customError.set("");
                      if (selectedUrl() !== route().url || !qr()) {
                        selectedUrl.set(route().url);
                        void generate(route().url);
                      }
                    }}
                  />
                )}
              </Each>
              <SetButton
                testID="next-phone-route-custom"
                label={uiText("phoneRouteCustom")}
                tone={mode() === "custom" ? "primary" : "secondary"}
                onPress={() => {
                  mode.set("custom");
                  customError.set("");
                }}
              />
            </View>

            <If when={mode() === "custom"}>{customForm()}</If>

            <If when={qr()}>
              {(code) => (
                <View style={{ gap: space[12] }}>
                  <View
                    testID="next-phone-qr-box"
                    role="button"
                    accessibilityLabel={
                      copied()
                        ? uiText("connectLinkCopied")
                        : uiText("copyConnectLink")
                    }
                    onPress={() =>
                      void Clipboard.writeText(code().link).then(() =>
                        copied.set(true),
                      )
                    }
                    style={{
                      alignSelf: "center",
                      // design-value: QR codes must render black modules on a white quiet zone in every theme
                      backgroundColor: "#ffffff",
                      borderWidth: border.hair,
                      borderColor: c().border,
                      borderRadius: radius.md,
                      padding: space[12],
                      cursor: "pointer",
                    }}
                  >
                    <Image
                      testID="next-phone-qr-image"
                      src={code().image}
                      style={{ width: qrCodeSize, height: qrCodeSize }}
                      fadeDuration={0}
                      accessibilityLabel={uiText("etaPairingCode")}
                    />
                  </View>

                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      gap: space[8],
                      paddingHorizontal: space[12],
                      paddingVertical: space[8],
                      borderRadius: radius.md,
                      ...el().surfaceStyle,
                    }}
                  >
                    <NextText
                      variant="caption"
                      mono
                      tone="mutedInk"
                      lines={1}
                      style={{ flex: 1, minWidth: 0, userSelect: "text" }}
                    >
                      {code().url}
                    </NextText>
                    <SetButton
                      testID="next-phone-copy-link"
                      label={
                        copied()
                          ? uiText("connectLinkCopied")
                          : uiText("copyConnectLink")
                      }
                      icon="copy"
                      onPress={() =>
                        void Clipboard.writeText(code().link).then(() =>
                          copied.set(true),
                        )
                      }
                    />
                  </View>

                  <NextText variant="caption" tone="muted">
                    {copied()
                      ? uiText("connectLinkCopiedItContainsYour")
                      : uiText("inEtaOnYourPhoneTap")}
                  </NextText>
                  <If when={ts()?.enabled || ts()?.holderStatus === "ours"}>
                    <NextText variant="caption" tone="muted">
                      {uiText("tailscaleHttpsTokenHint")}
                    </NextText>
                  </If>
                </View>
              )}
            </If>

            <If when={!qr() && qrBusy()}>
              <NextText variant="small" tone="muted">
                {uiText("generatingTheCode")}
              </NextText>
            </If>
            <If when={!qr() ? qrError() : undefined}>
              {(msg) => <SetStatusBanner tone="red" text={msg()} />}
            </If>
          </If>
        </If>
      </View>
    </Modal>
  );
}

/**
 * Add remote worker machine modal supporting both one-time enrollment command and live SSH install.
 */
export function NextAddMachineModal(props: { onClose: () => void }) {
  const host = useHost();
  const c = colors();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");

  const mode = signal<"command" | "ssh">("command");
  const name = signal("");
  const hostUrl = signal(sshInstallUrl("", host.address()?.origin) ?? "");
  const keyless = signal(false);
  const password = signal("");
  const lanPrompt = signal(false);
  const lanFailure = signal("");
  const unreachable = signal(false);
  const pendingAction = signal<"single" | "selected" | "">("");
  const canSsh = () => host.can("machines.install");
  const {
    destination,
    port,
    user,
    selectedHosts,
    toggleSshHost,
    editTarget,
    aliases,
    selectableHosts,
  } = useSshTargets(() => mode() === "ssh" && canSsh());
  const enrollment = signal<MachineResults["enroll"] | undefined>(undefined);
  const installId = signal("");
  const lock = createSubmitLock();
  const enroll = useSubmit(machinesApi.mutations.enroll, {
    errorPolicy: "inline",
    lock,
  });
  const sshInstall = useSubmit(machinesApi.mutations.install, {
    errorPolicy: "inline",
    lock,
  });
  const enableLan = useSubmit(machinesApi.mutations.setLanAccess, {
    errorPolicy: "inline",
    lock,
  });
  const busy = lock.pending;
  const copied = signal(false);
  const error = signal("");

  const install = () =>
    host
      .list<MachineInstallView>("machines", "installs")
      .find((item) => item.id === installId());
  const installing = () =>
    Boolean(installId()) && !["done", "failed"].includes(install()?.step ?? "");
  const installSlow = signal(false);

  effect(() => {
    const active = installing();
    const step = install()?.step ?? "connect";
    installSlow.set(false);
    if (!active) return;
    void step;
    const timer = setTimeout(() => installSlow.set(true), INSTALL_SLOW_MS);
    cleanup(() => clearTimeout(timer));
  });

  const sshReady = () =>
    Boolean(destination().trim()) &&
    !sshPortInvalid(port()) &&
    (keyless() || password() !== "");

  const onError = (cause: unknown) => error.set(problemText(cause));

  function generatePairing() {
    if (busy() || installing()) return;
    error.set("");
    const url = sshInstallUrl(hostUrl(), host.address()?.origin);
    void enroll.run(
      {
        name: name().trim() || undefined,
        ...(url === undefined ? {} : { url }),
      },
      {
        onSuccess: (result) => {
          enrollment.set(result);
          copied.set(false);
        },
        onError,
      },
    );
  }

  async function hasReachable(url: string | undefined): Promise<boolean> {
    unreachable.set(false);
    if (url !== undefined || !host.can("machines.addresses")) return true;
    let addresses: MachineResults["addresses"] | undefined;
    try {
      addresses = await host.call<MachineResults["addresses"]>(
        "machines",
        "addresses",
        {},
      );
    } catch {
      addresses = undefined;
    }
    const state = sshInstallReachability(url, addresses);
    if (state === "lan") {
      enableLan.clearError();
      lanFailure.set("");
      lanPrompt.set(true);
      return false;
    }
    if (state === "unreachable") {
      unreachable.set(true);
      return false;
    }
    return true;
  }

  async function confirmLan() {
    if (busy()) return;
    let enabled = false;
    let reason = "";
    const ok = await enableLan.run(
      { enabled: true },
      {
        onSuccess: (result) => {
          enabled = result.lan.enabled;
          reason = result.lan.error ?? "";
        },
      },
    );
    if (!ok) return;
    if (!enabled) {
      lanFailure.set(reason || uiText("sshLanEnableFailed"));
      return;
    }
    lanFailure.set("");
    const action = pendingAction();
    pendingAction.set("");
    lanPrompt.set(false);
    if (action === "selected") await deploySelected();
    else if (action === "single") await installOverSsh();
  }

  function closeLanPrompt() {
    if (busy()) return;
    lanPrompt.set(false);
    lanFailure.set("");
    pendingAction.set("");
    enableLan.clearError();
  }

  async function installOverSsh() {
    if (busy() || installing() || !sshReady()) return;
    error.set("");
    unreachable.set(false);
    const url = sshInstallUrl(hostUrl(), host.address()?.origin);
    if (!(await hasReachable(url))) {
      pendingAction.set("single");
      return;
    }
    const portNumber = sshPortOf(port());
    void sshInstall.run(
      {
        name: name().trim() || undefined,
        ...(url === undefined ? {} : { url }),
        host: sshDestination(destination(), user()),
        ...(portNumber === undefined ? {} : { port: portNumber }),
        password: keyless() ? undefined : password() || undefined,
      },
      {
        onSuccess: (result) => installId.set(result.installId),
        onError,
        onSettled: () => password.set(""),
      },
    );
  }

  async function deploySelected() {
    const targets = selectableHosts();
    if (busy() || installing() || targets.length === 0 || !sshReady()) return;
    error.set("");
    unreachable.set(false);
    const url = sshInstallUrl(hostUrl(), host.address()?.origin);
    const shared = {
      name: name().trim() || undefined,
      ...(url === undefined ? {} : { url }),
      password: keyless() ? undefined : password() || undefined,
    };
    if (!(await hasReachable(url))) {
      pendingAction.set("selected");
      return;
    }
    for (const alias of targets) {
      const ok = await sshInstall.run(
        { ...shared, host: alias },
        { onSuccess: (result) => installId.set(result.installId), onError },
      );
      if (!ok) break;
    }
    password.set("");
  }

  return (
    <>
      <Modal
        testID="next-machine-modal"
        title={uiText("addMachine")}
        subtitle={
          lang() === "zh"
            ? "通过命令行令牌或 SSH 部署加入远端执行节点"
            : "Pair a remote Daemon worker via enrollment command or SSH deploy"
        }
        width={machineModalWidth}
        dismissible={!busy() && !installing()}
        onClose={props.onClose}
        headerTabs={
          canSsh() ? (
            <SegControl
              testID="next-machine-method-seg"
              value={mode()}
              options={[
                { value: "command" as const, label: uiText("runACommand") },
                { value: "ssh" as const, label: uiText("installOverSsh") },
              ]}
              onChange={(next) => {
                mode.set(next);
                error.set("");
              }}
            />
          ) : undefined
        }
        footer={
          <View
            style={{
              ...row,
              flexWrap: "wrap",
              justifyContent: "space-between",
              flex: 1,
              gap: space[8],
            }}
          >
            <NextText variant="caption" tone="muted">
              {mode() === "command"
                ? lang() === "zh"
                  ? "配对令牌为一次性有效"
                  : "Pairing token is single-use"
                : uiText("sshPasswordPromise")}
            </NextText>
            <View style={{ ...row, gap: space[8] }}>
              <SetButton
                label={uiText("close")}
                disabled={busy()}
                onPress={props.onClose}
              />
              <If when={mode() === "command" && !enrollment()}>
                <SetButton
                  testID="next-machine-generate-btn"
                  label={uiText("machineGenerateCommand")}
                  tone="primary"
                  busy={busy()}
                  disabled={busy()}
                  onPress={generatePairing}
                />
              </If>
              <If when={mode() === "ssh" && selectedHosts().length > 0}>
                <SetButton
                  testID="next-machine-ssh-deploy-selected"
                  label={uiText("sshDeploySelected", {
                    count: selectedHosts().length,
                  })}
                  tone="secondary"
                  busy={busy() || installing()}
                  disabled={busy() || installing() || !sshReady()}
                  onPress={() => void deploySelected()}
                />
              </If>
              <If when={mode() === "ssh"}>
                <SetButton
                  testID="next-machine-ssh-install-btn"
                  label={uiText("sshInstall")}
                  tone="primary"
                  busy={busy() || installing()}
                  disabled={busy() || installing() || !sshReady()}
                  onPress={installOverSsh}
                />
              </If>
            </View>
          </View>
        }
      >
        <View style={{ gap: space[12] }}>
          <SetStatusBanner
            tone="warning"
            text={uiText("agentsRunOnThatMachineWith")}
          />

          <View style={{ ...row, gap: space[12], alignItems: "flex-start" }}>
            <SetFormField label={uiText("nameOptional")} style={{ flex: 1 }}>
              <SetInput
                testID="next-machine-name-input"
                label={uiText("machineName")}
                value={name()}
                placeholder="linux-dev-box"
                onChange={name.set}
              />
            </SetFormField>
            <SetFormField label={uiText("hostAddress")} style={{ flex: 1 }}>
              <SetInput
                testID="next-machine-url-input"
                label={uiText("hostAddress")}
                value={hostUrl()}
                placeholder="http://127.0.0.1:4242"
                mono
                onChange={hostUrl.set}
              />
            </SetFormField>
          </View>

          <If
            when={mode() === "command"}
            else={
              <View testID="next-machine-ssh-form" style={{ gap: space[12] }}>
                <If when={aliases().length > 0}>
                  <View
                    testID="next-machine-ssh-config-hosts"
                    style={{ gap: space[8] }}
                  >
                    <NextText variant="caption" tone="muted">
                      {uiText("sshConfigHostsHint")}
                    </NextText>
                    <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                      {aliases().map((item) => (
                        <SetButton
                          testID={`next-machine-ssh-config-host-${item.alias}`}
                          label={sshHostLabel(item)}
                          size="sm"
                          tone={
                            selectedHosts().includes(item.alias)
                              ? "primary"
                              : "secondary"
                          }
                          disabled={!sshHostSelectable(item)}
                          onPress={() => toggleSshHost(item.alias)}
                        />
                      ))}
                    </View>
                  </View>
                </If>
                <SetFormField label={uiText("sshTarget")}>
                  <SetInput
                    testID="next-machine-ssh-target"
                    label={uiText("sshTarget")}
                    value={destination()}
                    placeholder={uiText("userHostOrSshAlias")}
                    mono
                    onChange={editTarget}
                  />
                </SetFormField>
                <View
                  style={{ ...row, gap: space[12], alignItems: "flex-start" }}
                >
                  <SetFormField
                    label={uiText("sshPort")}
                    error={
                      sshPortInvalid(port())
                        ? uiText("sshPortInvalid")
                        : undefined
                    }
                    style={{ flex: 1 }}
                  >
                    <SetInput
                      testID="next-machine-ssh-port"
                      label={uiText("sshPort")}
                      value={port()}
                      placeholder="22"
                      mono
                      invalid={sshPortInvalid(port())}
                      onChange={port.set}
                    />
                  </SetFormField>
                  <SetFormField
                    label={uiText("sshUsername")}
                    style={{ flex: 1 }}
                  >
                    <SetInput
                      testID="next-machine-ssh-user"
                      label={uiText("sshUsername")}
                      value={user()}
                      onChange={user.set}
                    />
                  </SetFormField>
                </View>

                <SetSection title={uiText("installOverSsh")}>
                  <SetRow
                    title={uiText("sshKeyless")}
                    trailing={
                      <SetToggle
                        testID="next-machine-ssh-keyless"
                        label={uiText("sshKeyless")}
                        checked={keyless()}
                        onChange={keyless.set}
                      />
                    }
                  />
                </SetSection>

                <If when={!keyless()}>
                  <SetFormField
                    label={uiText("sshPassword")}
                    hint={uiText("sshPasswordPromise")}
                  >
                    <SetInput
                      testID="next-machine-ssh-password"
                      label={uiText("sshPassword")}
                      value={password()}
                      masked
                      onChange={password.set}
                    />
                  </SetFormField>
                </If>

                <If when={unreachable()}>
                  <SetStatusBanner
                    tone="red"
                    text={uiText("sshNoReachableAddress")}
                  />
                </If>

                <If when={installId()}>
                  <View
                    testID="next-machine-ssh-progress"
                    style={{ gap: space[8] }}
                  >
                    <SetStatusBanner
                      tone={
                        install()?.step === "failed"
                          ? "red"
                          : install()?.step === "done"
                            ? "green"
                            : "muted"
                      }
                      text={uiText(
                        MACHINE_INSTALL_STAGES[install()?.step ?? "connect"],
                      )}
                      detail={
                        install()?.error
                          ? problemText(install()!.error!)
                          : installSlow() && installing()
                            ? uiText("takingLongerThanUsual")
                            : undefined
                      }
                    />
                  </View>
                </If>
              </View>
            }
          >
            <If when={enrollment()}>
              {(enr) => (
                <View style={{ gap: space[8] }}>
                  <NextText variant="small" tone="mutedInk">
                    {uiText("runTheCommandInThatMachines")}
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
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      gap: space[8],
                    }}
                  >
                    <NextText variant="caption" tone="muted">
                      {uiText("thisOneTimeCommandIsValid", {
                        toLocaleString: new Date(
                          enr().expiresAt,
                        ).toLocaleString(formatLocale()),
                      })}
                    </NextText>
                    <SetButton
                      label={
                        copied()
                          ? uiText("copied")
                          : uiText("copyInstallCommand")
                      }
                      icon="copy"
                      onPress={() =>
                        void Clipboard.writeText(enr().command).then(() =>
                          copied.set(true),
                        )
                      }
                    />
                  </View>
                  <NextText variant="caption" tone="muted">
                    {uiText("machineWaitingForCommand")}
                  </NextText>
                </View>
              )}
            </If>
          </If>

          <If when={error()}>
            {(msg) => <SetStatusBanner tone="red" text={msg()} />}
          </If>
        </View>
      </Modal>
      <If when={lanPrompt()}>
        <Modal
          testID="next-machine-lan-confirm"
          title={uiText("sshLanConfirmTitle")}
          width={machineModalWidth}
          dismissible={!busy()}
          onClose={closeLanPrompt}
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
                onPress={closeLanPrompt}
              />
              <SetButton
                testID="next-machine-lan-confirm-enable"
                label={uiText("sshLanConfirmAction")}
                tone="primary"
                busy={enableLan.pending()}
                disabled={busy()}
                onPress={() => void confirmLan()}
              />
            </View>
          }
        >
          <View style={{ gap: space[12] }}>
            <NextText variant="small" tone="mutedInk">
              {uiText("sshLanConfirmBody")}
            </NextText>
            <If when={enableLan.error()}>
              <SetStatusBanner
                tone="red"
                text={problemText(enableLan.error() ?? "")}
              />
            </If>
            <If when={lanFailure()}>
              <SetStatusBanner tone="red" text={lanFailure()} />
            </If>
          </View>
        </Modal>
      </If>
    </>
  );
}

/**
 * Machine detail modal: pending fingerprint approval, OS/version/concurrency info, live running tasks, and remote upgrade.
 */
export function NextMachineDetailModal(props: {
  item: MachineView;
  onEdit: (mc: MachineView) => void;
  onRemove: (mc: MachineView) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const fingerprint = signal("");
  const approval = useSubmit(machinesApi.mutations.approve, {
    errorPolicy: "inline",
  });
  const busy = () => approval.pending();
  const error = () => queryErrorText(approval.error());
  const machineUpdate = useMachineUpdate(() => props.item);

  const pending = () => props.item.status === "pending";
  const candidates = () =>
    host.tasks().filter((item) => item.status === "in_progress");

  const activeTasks = () =>
    candidates().filter((item) =>
      host
        .section<BoardTaskDetail>(`tasks.${item.id}`, "task")
        ?.runs.some(
          (run) =>
            run.machineId === props.item.id &&
            (run.status === "starting" || run.status === "running"),
        ),
    );

  const runMeta = (task: BoardTaskView) => {
    const run = host
      .section<BoardTaskDetail>(`tasks.${task.id}`, "task")
      ?.runs.filter(
        (entry) =>
          entry.machineId === props.item.id &&
          (entry.status === "starting" || entry.status === "running"),
      )
      .at(-1);
    const agentId =
      run?.agentId ?? task.assigneeAgentId ?? task.createdBy.agentId;
    return [
      `#${task.number}`,
      host.people().find((agent) => agent.id === agentId)?.name,
      run?.startedAt ? relativeTime(run.startedAt) : undefined,
    ]
      .filter(Boolean)
      .join(" · ");
  };

  const canUpgrade = () =>
    isMachineUpdatable(props.item) || machineUpdate.state() === "updating";

  function approve() {
    if (!fingerprint().trim()) return;
    void approval.run(
      { machineId: props.item.id, fingerprint: fingerprint().trim() },
      {
        onSuccess: () => {
          fingerprint.set("");
          props.onClose();
        },
      },
    );
  }

  return (
    <Modal
      testID="next-machine-detail-modal"
      title={props.item.name}
      subtitle={machineUpdate.label() ?? machineStatus(props.item)}
      width={detailModalWidth}
      dismissible={!busy()}
      onClose={props.onClose}
      footer={
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            flex: 1,
            gap: space[8],
          }}
        >
          <View style={{ ...row, gap: space[8] }}>
            <If
              when={
                props.item.kind !== "primary" && host.can("machines.remove")
              }
            >
              <SetButton
                testID="next-machine-detail-remove"
                label={uiText("removeMachine")}
                tone="danger"
                disabled={busy()}
                onPress={() => props.onRemove(props.item)}
              />
            </If>
          </View>
          <View style={{ ...row, gap: space[8] }}>
            <If when={!pending()}>
              <SetButton
                label={uiText("edit")}
                disabled={busy()}
                onPress={() => props.onEdit(props.item)}
              />
            </If>
            <If
              when={!pending() && canUpgrade() && host.can("machines.upgrade")}
            >
              <SetButton
                testID="next-machine-detail-upgrade"
                label={
                  machineUpdate.state() === "updating"
                    ? machineUpdate.label()!
                    : host.upgradeCheck()?.version
                      ? uiText("updateMachineTo", {
                          version: host.upgradeCheck()!.version,
                        })
                      : uiText("updateMachine")
                }
                tone="primary"
                busy={machineUpdate.state() === "updating"}
                disabled={busy() || machineUpdate.state() === "updating"}
                onPress={() => void machineUpdate.start()}
              />
            </If>
            <If when={pending()}>
              <SetButton
                testID="next-machine-approve-submit"
                label={uiText("approve")}
                tone="primary"
                busy={busy()}
                disabled={
                  busy() ||
                  !fingerprint().trim() ||
                  !host.can("machines.approve")
                }
                onPress={approve}
              />
            </If>
            <SetButton
              label={uiText("close")}
              disabled={busy()}
              onPress={props.onClose}
            />
          </View>
        </View>
      }
    >
      <View style={{ gap: space[12] }}>
        <If
          when={pending()}
          else={
            <>
              <SetSection title={props.item.name}>
                <If when={machineSystem(props.item.os) ?? props.item.platform}>
                  {(sys) => (
                    <SetRow
                      title={uiText("machineSystem")}
                      trailing={
                        <NextText variant="small" tone="muted" mono>
                          {sys()}
                        </NextText>
                      }
                    />
                  )}
                </If>
                <If when={props.item.home}>
                  {(home) => (
                    <SetRow
                      divider
                      title={uiText("machineFolder")}
                      trailing={
                        <NextText variant="small" tone="muted" mono lines={1}>
                          {home()}
                        </NextText>
                      }
                    />
                  )}
                </If>
                <If when={props.item.version}>
                  {(ver) => (
                    <SetRow
                      divider
                      title={uiText("machineBuild")}
                      trailing={
                        <View style={{ ...row, gap: space[8] }}>
                          <NextText variant="small" tone="muted" mono>
                            {ver()}
                          </NextText>
                          <If when={props.item.build === "outdated"}>
                            <SetPill
                              label={uiText("machineNeedsUpdate")}
                              tone="warning"
                            />
                          </If>
                        </View>
                      }
                    />
                  )}
                </If>
                <SetRow
                  divider
                  title={uiText("taskRunsAtOnce")}
                  trailing={
                    <NextText variant="small" tone="muted" mono>
                      {`${activeTasks().length} / ${props.item.maxActiveRuns}`}
                    </NextText>
                  }
                />
              </SetSection>

              <SetSection
                title={`${uiText("runningOnThisMachine")} · ${activeTasks().length}`}
              >
                <If
                  when={activeTasks().length}
                  else={
                    <SetRow
                      description={uiText("nothingRunningOnThisMachine")}
                    />
                  }
                >
                  <Each of={activeTasks()} key={(t) => t.id}>
                    {(task, idx) => (
                      <SetRow
                        divider={idx() > 0}
                        title={task().title}
                        description={runMeta(task())}
                        descriptionMono
                        trailing={
                          <SetPill
                            label={uiText("machineRunWorking")}
                            tone="blue"
                          />
                        }
                      />
                    )}
                  </Each>
                </If>
              </SetSection>

              <If when={props.item.updateError}>
                {(err) => (
                  <SetStatusBanner tone="red" text={problemText(err())} />
                )}
              </If>
            </>
          }
        >
          <View testID="next-machine-pending-panel" style={{ gap: space[12] }}>
            <SetStatusBanner
              tone="warning"
              text={uiText("wantsToConnectPasteTheFingerprint", {
                name: props.item.name,
              })}
              detail={uiText("agentsRunOnThatMachineWith")}
            />
            <SetFormField label={uiText("machineFingerprint")}>
              <SetInput
                testID="next-machine-fingerprint-input"
                label={uiText("machineFingerprint")}
                value={fingerprint()}
                placeholder={uiText("pasteTheFingerprintFromTheTerminal")}
                mono
                onChange={fingerprint.set}
                onSubmit={approve}
              />
            </SetFormField>
          </View>
        </If>

        <If when={error()}>
          {(msg) => <SetStatusBanner tone="red" text={msg()} />}
        </If>
      </View>
    </Modal>
  );
}
