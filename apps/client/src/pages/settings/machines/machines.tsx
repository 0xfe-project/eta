import type {
  MachineResults,
  MachineView,
  TailscaleServeStatusView,
} from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import type { Read } from "../../../api/use-read";
import type { Layout } from "../../../components";
import { signal, View } from "nsh";
import { machinesApi } from "../../../api/domains/machines";
import { queryErrorText } from "../../../api/eta-query";
import { useRead } from "../../../api/use-read";
import { useSubmit } from "../../../api/use-submit";
import {
  ActionItem,
  ActionMenu,
  Button,
  ChromeText,
  colors,
  grow,
  Header,
  Icon,
  Label,
  Modal,
  row,
  SmoothScroll,
} from "../../../components";
import { EmptyState } from "../../../components/empty-state";
import { ListSkeleton } from "../../../components/loading-skeleton";
import { MenuRule } from "../../../components/menu";
import { StatusDot } from "../../../components/status-dot";
import { ToggleSwitch } from "../../../components/toggle-switch";
import { control, icon, space, weight } from "../../../components/tokens";
import { uiText, useText } from "../../../i18n";
import { relativeTime, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { problemText } from "../../../services/problem-text";
import { useTailscaleServe } from "../../../shared/tailscale-serve";
import { ConfirmDialog, CopyButton } from "../../../ui";
import { emptyStyle, SectionHeader } from "../section";
import { AddMachine } from "./add-machine";
import { MachineDetail, machineSystem } from "./machine-detail";
import {
  MachineRunsLimit,
  RemoveMachine,
  RenameMachine,
} from "./machine-dialogs";
import { useMachineUpdate } from "./machine-update";
import { PhonePairing } from "./phone-pairing";
import {
  alternateTailscalePort,
  lanFirewallNotice,
  lanUrls,
  mergeLanAccessResult,
  mergeTailscaleServeResult,
  tailscaleDiagnosticText,
  tailscaleHttpsUrl,
} from "./remote-access";

type ChangeAddresses = Read<MachineResults["addresses"] | undefined>["set"];

/** A machine's status column: wider while it updates, for the progress. */
const statusWidth = { updating: 160, idle: 100 } as const;

export function machineStatus(item: MachineView) {
  if (item.status === "pending") return uiText("machinePending");
  if (item.status === "offline") return uiText("machineOffline");
  if (item.build === "outdated") return uiText("machineNeedsUpdate");
  if (item.build === "updating") return uiText("updating");
  return uiText("machineOnline");
}

function MachineRow(props: {
  item: MachineView;
  phone: boolean;
  open: () => void;
}) {
  const host = useHost();
  const c = colors();
  const dialog = signal<"" | "menu" | "rename" | "runs" | "remove">("");
  const machineUpdate = useMachineUpdate(() => props.item);
  const updating = machineUpdate.pressed;
  const update = machineUpdate.start;
  const updatable = () =>
    props.item.kind === "daemon" &&
    props.item.install === "service" &&
    props.item.status === "online" &&
    (props.item.build === "outdated" || !!props.item.updateError);
  const metadata = () =>
    [
      props.item.kind === "primary" && uiText("machinePrimary"),
      props.item.status === "offline" &&
        props.item.lastSeenAt &&
        uiText("machineLastSeen", {
          time: relativeTime(props.item.lastSeenAt),
        }),
      machineSystem(props.item.os) ?? props.item.platform,
      props.item.home,
      uiText("machineCapacity", { count: props.item.maxActiveRuns }),
    ]
      .filter(Boolean)
      .join(" · ");
  const status = () => (
    <View
      style={{
        ...row,
        height: props.phone ? space[16] : space[20],
        width: props.phone
          ? undefined
          : machineUpdate.state()
            ? statusWidth.updating
            : statusWidth.idle,
        gap: space[4],
      }}
    >
      <StatusDot
        color={
          machineUpdate.tone()
            ? c()[machineUpdate.tone()!]
            : props.item.status === "offline"
              ? c().strong
              : props.item.status === "pending" ||
                  props.item.build === "outdated" ||
                  props.item.build === "updating"
                ? c().warning
                : c().green
        }
      />
      <Label variant="small" tone="mutedInk">
        {machineUpdate.label() ?? machineStatus(props.item)}
      </Label>
    </View>
  );
  /** The phone's actions sheet: the menu's items, as 48pt rows. */
  interface SheetAction {
    label: string;
    disabled?: boolean;
    run: () => void;
  }
  const sheetActions = (): SheetAction[] =>
    (
      [
        host.can("machines.rename") && {
          label: uiText("machineMenuRename"),
          run: () => dialog.set("rename"),
        },
        { label: uiText("machineMenuRuns"), run: () => dialog.set("runs") },
        updatable() && {
          label: uiText("machineMenuUpdate"),
          disabled: updating(),
          run: () => void update(),
        },
        props.item.kind !== "primary" && {
          label: uiText("machineMenuRemove"),
          run: () => dialog.set("remove"),
        },
      ] as (SheetAction | false)[]
    ).filter((action): action is SheetAction => !!action);
  return (
    <>
      {/* The hover is the whole row's and the button fills it, padding inside, up to the rule;
          the menu sits over the button's right padding, beside it rather than inside it. */}
      <View
        hoverStyle={{ backgroundColor: c().selected }}
        style={{ borderBottomWidth: 1, borderColor: c().border }}
      >
        <View
          role="button"
          accessibilityLabel={props.item.name}
          onPress={props.open}
          style={{
            ...row,
            alignItems: "flex-start",
            gap: space[8],
            paddingLeft: space[16],
            // Room for the menu: its trigger is 24 wide, the phone's button 28 (its minWidth wins).
            paddingRight:
              space[16] + (props.phone ? control.md : control.sm) + space[8],
            paddingVertical: space[8],
            cursor: "pointer",
          }}
        >
          <ChromeText>
            <View
              style={{
                width: props.phone ? control.md : space[24],
                height: props.phone ? control.md : space[24],
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="monitor" size={icon.md} tone="muted" />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <Label
                weight={weight.regular}
                tone={props.item.status === "offline" ? "muted" : "ink"}
              >
                {props.item.name}
              </Label>
              <If when={props.phone}>{status()}</If>
              <Label variant="small" tone="muted">
                {metadata()}
              </Label>
            </View>
            <If when={!props.phone}>{status()}</If>
          </ChromeText>
        </View>
        <View style={{ position: "absolute", top: 8, right: 16 }}>
          <If
            when={props.phone}
            else={
              <ActionMenu
                label={uiText("machineActions", { name: props.item.name })}
                triggerStyle={{
                  minWidth: space[24],
                  width: space[24],
                  height: props.phone ? control.md : space[24],
                  paddingHorizontal: 0,
                }}
                // The row under it is already highlighted: a step darker, so the menu reads as its own target.
                triggerHoverStyle={{ backgroundColor: c().border }}
              >
                <If when={host.can("machines.rename")}>
                  <ActionItem
                    label={uiText("machineMenuRename")}
                    onSelect={() => dialog.set("rename")}
                  />
                </If>
                <ActionItem
                  label={uiText("machineMenuRuns")}
                  onSelect={() => dialog.set("runs")}
                />
                <If when={updatable()}>
                  <ActionItem
                    label={uiText("machineMenuUpdate")}
                    disabled={updating()}
                    onSelect={() => void update()}
                  />
                </If>
                <If when={props.item.kind !== "primary"}>
                  <MenuRule
                    style={{
                      height: 1,
                      marginVertical: space[4],
                      backgroundColor: c().border,
                    }}
                  />
                  <ActionItem
                    label={uiText("machineMenuRemove")}
                    onSelect={() => dialog.set("remove")}
                  />
                </If>
              </ActionMenu>
            }
          >
            <Button
              label={uiText("machineActions", { name: props.item.name })}
              icon="more"
              iconOnly
              tone="ghost"
              size={control.md}
              style={{ width: space[24], paddingHorizontal: 0 }}
              onPress={() => dialog.set("menu")}
            />
          </If>
        </View>
        <If
          when={
            machineUpdate.state() === "failed"
              ? problemText(props.item.updateError ?? "")
              : undefined
          }
        >
          {(reason) => (
            <View
              testID="machine-update-failure"
              style={{
                // Under the title: the row's inset, the icon's box and the gap after it.
                paddingLeft:
                  space[16] + (props.phone ? control.md : space[24]) + space[8],
                paddingRight: space[16],
                paddingBottom: space[8],
                gap: space[8],
                ...(props.phone ? {} : { ...row, alignItems: "flex-start" }),
              }}
            >
              <Label variant="small" tone="mutedInk" style={{ flex: 1 }}>
                {reason()}
              </Label>
              <If when={updatable() && host.can("machines.upgrade")}>
                <Button
                  label={uiText("updateTryAgain")}
                  size={props.phone ? control.touch : undefined}
                  disabled={updating()}
                  onPress={() => void update()}
                />
              </If>
            </View>
          )}
        </If>
      </View>
      <If when={dialog() === "menu"}>
        <Modal
          title={props.item.name}
          phone
          sheet
          plainSheetHeader
          overPhoneNavigation
          onClose={() => dialog.set("")}
        >
          <View style={{ borderTopWidth: 1, borderColor: c().border }}>
            <Each of={sheetActions()} key={(action) => action.label}>
              {(action) => (
                <View
                  role="button"
                  accessibilityLabel={action().label}
                  accessibilityState={{ disabled: !!action().disabled }}
                  onPress={() => {
                    if (action().disabled) return;
                    dialog.set("");
                    action().run();
                  }}
                  pressedStyle={{ backgroundColor: c().selected }}
                  style={{
                    ...row,
                    height: space[48],
                    paddingHorizontal: space[16],
                    borderBottomWidth: 1,
                    borderColor: c().border,
                  }}
                >
                  <ChromeText>
                    <Label tone={action().disabled ? "muted" : "ink"}>
                      {action().label}
                    </Label>
                  </ChromeText>
                </View>
              )}
            </Each>
          </View>
        </Modal>
      </If>
      <If when={dialog() === "rename"}>
        <RenameMachine
          item={props.item}
          phone={props.phone}
          onClose={() => dialog.set("")}
        />
      </If>
      <If when={dialog() === "runs"}>
        <MachineRunsLimit
          item={props.item}
          phone={props.phone}
          onClose={() => dialog.set("")}
        />
      </If>
      <If when={dialog() === "remove"}>
        <RemoveMachine
          item={props.item}
          phone={props.phone}
          onClose={() => dialog.set("")}
        />
      </If>
    </>
  );
}

function TailscaleHttpsRow(props: {
  addresses: MachineResults["addresses"];
  phone: boolean;
  onChange: ChangeAddresses;
}) {
  const host = useHost();
  const c = colors();
  const serve = useTailscaleServe();
  const toggling = serve.toggling;
  const status = (): TailscaleServeStatusView => props.addresses.tailscaleServe;
  const diagnostic = () =>
    serve.error() ||
    (status().installed && status().running
      ? (tailscaleDiagnosticText(status()) ?? "")
      : "");
  const retryPort = () => alternateTailscalePort(status());
  const canToggle = () =>
    host.can("machines.setTailscaleServe") &&
    !toggling() &&
    (status().enabled ||
      status().holderStatus === "ours" ||
      (status().installed && status().running));
  const retrySamePort = () => {
    if (status().diagnostic !== "probe-failed") return undefined;
    const port = status().attemptedPort ?? status().port;
    return port !== 443 ? port : undefined;
  };

  const toggle = (enabled: boolean, port?: number) =>
    serve.toggle(enabled, port, {
      onSuccess: (result) =>
        props.onChange((current) => mergeTailscaleServeResult(current, result)),
    });

  return (
    <View style={{ borderBottomWidth: 1, borderColor: c().border }}>
      <View
        style={{
          ...row,
          alignItems: "flex-start",
          gap: space[8],
          paddingHorizontal: space[16],
          paddingVertical: space[8],
        }}
      >
        <View
          style={{
            width: props.phone ? control.md : space[24],
            height: props.phone ? control.md : space[24],
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="globe" size={icon.md} tone="muted" />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <Label weight={weight.regular}>{uiText("tailscaleHttps")}</Label>
          <If
            when={toggling()}
            else={
              <If
                when={status().enabled && status().activeUrl}
                else={
                  <If
                    when={status().installed && status().running}
                    else={
                      <View style={{ ...row, gap: space[4] }}>
                        <StatusDot color={c().strong} />
                        <Label
                          variant="small"
                          tone="muted"
                          lines={1}
                          style={{ flex: 1, minWidth: 0 }}
                        >
                          {tailscaleDiagnosticText(status()) ??
                            uiText("tailscaleDiagNotInstalled")}
                        </Label>
                      </View>
                    }
                  >
                    <If
                      when={
                        status().enabled || status().holderStatus === "ours"
                      }
                      else={
                        <Label variant="small" tone="muted" lines={1}>
                          {status().magicDnsName && !diagnostic()
                            ? tailscaleHttpsUrl(
                                status().magicDnsName!,
                                status().port,
                              )
                            : uiText("tailscaleHttpsReady")}
                        </Label>
                      }
                    >
                      <View style={{ ...row, gap: space[4] }}>
                        <StatusDot color={c().warning} />
                        <Label
                          variant="small"
                          tone="muted"
                          lines={1}
                          style={{ flex: 1, minWidth: 0 }}
                        >
                          {status().magicDnsName
                            ? tailscaleHttpsUrl(
                                status().magicDnsName!,
                                status().port,
                              )
                            : uiText("tailscaleHttpsReady")}
                        </Label>
                      </View>
                    </If>
                  </If>
                }
              >
                <View style={{ ...row, gap: space[4] }}>
                  <StatusDot color={c().green} />
                  <Label
                    variant="small"
                    mono
                    tone="mutedInk"
                    lines={1}
                    style={{ flex: 1, minWidth: 0 }}
                  >
                    {status().activeUrl!}
                  </Label>
                </View>
              </If>
            }
          >
            <Label variant="small" tone="muted">
              {toggling() === "enabling"
                ? uiText("tailscaleHttpsEnabling")
                : uiText("tailscaleHttpsDisabling")}
            </Label>
          </If>
          <If when={status().enabled || status().holderStatus === "ours"}>
            <Label variant="caption" tone="muted">
              {uiText("tailscaleHttpsTokenHint")}
            </Label>
          </If>
        </View>
        <View style={{ ...row, gap: space[8], height: space[24] }}>
          <If when={status().enabled && status().activeUrl}>
            <CopyButton
              value={() => status().activeUrl ?? ""}
              label={uiText("tailscaleHttpsCopyUrl")}
              iconOnly
              tone="ghost"
              size={control.sm}
            />
          </If>
          <ToggleSwitch
            label={uiText("tailscaleHttps")}
            checked={status().enabled}
            disabled={!canToggle()}
            onChange={(checked) =>
              toggle(
                checked,
                checked
                  ? retrySamePort()
                  : !status().enabled && status().holderStatus === "ours"
                    ? status().port
                    : undefined,
              )
            }
          />
        </View>
      </View>
      <If when={diagnostic()}>
        {(reason) => (
          <View
            testID="tailscale-https-error"
            style={{
              paddingLeft:
                space[16] + (props.phone ? control.md : space[24]) + space[8],
              paddingRight: space[16],
              paddingBottom: space[8],
              gap: space[8],
              ...(props.phone ? {} : { ...row, alignItems: "flex-start" }),
            }}
          >
            <Label variant="small" tone="warningInk" style={{ flex: 1 }}>
              {reason()}
            </Label>
            <If
              when={
                host.can("machines.setTailscaleServe") ? retryPort() : undefined
              }
              else={
                <If
                  when={
                    host.can("machines.setTailscaleServe") &&
                    status().diagnostic === "probe-failed" &&
                    !status().enabled &&
                    status().holderStatus === "ours"
                  }
                  else={
                    <If
                      when={
                        host.can("machines.setTailscaleServe") &&
                        status().diagnostic === "probe-failed" &&
                        status().enabled
                      }
                    >
                      <Button
                        label={uiText("retry")}
                        size={props.phone ? control.touch : control.sm}
                        disabled={!!toggling()}
                        onPress={() => toggle(true, retrySamePort())}
                      />
                    </If>
                  }
                >
                  <Button
                    label={uiText("tailscaleHttpsTurnOff")}
                    size={props.phone ? control.touch : control.sm}
                    disabled={!!toggling()}
                    onPress={() => toggle(false, status().port)}
                  />
                </If>
              }
            >
              {(port) => (
                <Button
                  label={uiText("tailscaleHttpsRetryPort", { port: port() })}
                  size={props.phone ? control.touch : control.sm}
                  disabled={!!toggling()}
                  onPress={() => toggle(true, port())}
                />
              )}
            </If>
          </View>
        )}
      </If>
    </View>
  );
}

/** Whether the host also listens on the local network, with its LAN address while it does. */
function LanAccessRow(props: {
  addresses: MachineResults["addresses"];
  phone: boolean;
  onChange: ChangeAddresses;
}) {
  const host = useHost();
  const c = colors();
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
    <View
      testID="lan-access-row"
      style={{ borderBottomWidth: 1, borderColor: c().border }}
    >
      <View
        style={{
          ...row,
          alignItems: "flex-start",
          gap: space[8],
          paddingHorizontal: space[16],
          paddingVertical: space[8],
        }}
      >
        <View
          style={{
            width: props.phone ? control.md : space[24],
            height: props.phone ? control.md : space[24],
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="link" size={icon.md} tone="muted" />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <Label weight={weight.regular}>{uiText("lanAccess")}</Label>
          <If
            when={lan()?.enabled && !lan()?.error}
            else={
              <Label variant="small" tone="muted">
                {uiText("lanAccessOff")}
              </Label>
            }
          >
            <If
              when={url()}
              else={
                <Label variant="small" tone="muted">
                  {uiText("lanAccessNoAddress")}
                </Label>
              }
            >
              {(address) => (
                <View style={{ ...row, gap: space[4] }}>
                  <StatusDot color={c().green} />
                  <Label
                    variant="small"
                    mono
                    tone="mutedInk"
                    lines={1}
                    style={{ flex: 1, minWidth: 0 }}
                  >
                    {address()}
                  </Label>
                </View>
              )}
            </If>
          </If>
          <If when={error()}>
            <Label variant="small" tone="warningInk">
              {error()}
            </Label>
          </If>
          <If when={firewall()}>
            {(notice) => (
              <View
                testID="lan-firewall"
                style={{ gap: space[8], alignItems: "flex-start" }}
              >
                <Label variant="small" tone="warningInk">
                  {notice().text}
                </Label>
                <If when={notice().canAllow}>
                  <Button
                    label={uiText("lanFirewallAllow")}
                    size={props.phone ? control.md : control.sm}
                    disabled={toggling()}
                    onPress={() => void toggle(true)}
                  />
                </If>
              </View>
            )}
          </If>
        </View>
        <View style={{ ...row, gap: space[8], height: space[24] }}>
          <If when={lan()?.enabled && url()}>
            <CopyButton
              value={() => url() ?? ""}
              label={uiText("lanAccessCopyUrl")}
              iconOnly
              tone="ghost"
              size={control.sm}
            />
          </If>
          <ToggleSwitch
            label={uiText("lanAccess")}
            checked={Boolean(lan()?.enabled)}
            disabled={toggling() || !host.can("machines.setLanAccess")}
            onChange={(checked) => toggle(checked)}
          />
        </View>
      </View>
    </View>
  );
}

/** The host's access token: hidden until shown, copied, or replaced after a confirmation. */
function AccessTokenRow(props: {
  addresses: MachineResults["addresses"];
  phone: boolean;
  onChange: ChangeAddresses;
}) {
  const host = useHost();
  const c = colors();
  const shown = signal(false);
  const confirming = signal(false);
  const submit = useSubmit(machinesApi.mutations.rotateAccessToken, {
    errorPolicy: "inline",
  });
  const rotating = () => submit.pending();
  const token = () => props.addresses.accessToken;
  const size = () => (props.phone ? control.md : control.sm);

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
    <View
      testID="access-token-row"
      style={{ borderBottomWidth: 1, borderColor: c().border }}
    >
      <View
        style={{
          ...row,
          alignItems: "flex-start",
          gap: space[8],
          paddingHorizontal: space[16],
          paddingVertical: space[8],
        }}
      >
        <View
          style={{
            width: props.phone ? control.md : space[24],
            height: props.phone ? control.md : space[24],
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="lock" size={icon.md} tone="muted" />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <Label weight={weight.regular}>{uiText("accessToken")}</Label>
          <If
            when={token()}
            else={
              <Label variant="small" tone="muted">
                {uiText("accessTokenOff")}
              </Label>
            }
          >
            {(value) => (
              <Label
                variant="small"
                mono
                tone="mutedInk"
                lines={1}
                style={{ flex: 1, minWidth: 0 }}
              >
                {shown() ? value() : "•".repeat(value().length)}
              </Label>
            )}
          </If>
        </View>
        <If when={token()}>
          <View style={{ ...row, gap: space[8], height: space[24] }}>
            <CopyButton
              value={() => token() ?? ""}
              label={uiText("copy")}
              copiedLabel={uiText("copied")}
              iconOnly
              tone="ghost"
              size={control.sm}
            />
            <Button
              label={
                shown() ? uiText("accessTokenHide") : uiText("accessTokenShow")
              }
              size={size()}
              onPress={() => shown.set(!shown())}
            />
            <If when={host.can("machines.rotateAccessToken")}>
              <Button
                label={uiText("accessTokenRegenerate")}
                size={size()}
                onPress={() => {
                  submit.clearError();
                  confirming.set(true);
                }}
              />
            </If>
          </View>
        </If>
      </View>
      <If when={confirming()}>
        <ConfirmDialog
          title={uiText("accessTokenRegenerateTitle")}
          description={uiText("accessTokenRegenerateWarning")}
          confirmLabel={
            rotating()
              ? uiText("accessTokenRegenerating")
              : uiText("accessTokenRegenerate")
          }
          tone="danger"
          phone={props.phone}
          busy={rotating()}
          error={queryErrorText(submit.error())}
          onConfirm={rotate}
          onClose={() => confirming.set(false)}
        />
      </If>
    </View>
  );
}

export function Machines(props: {
  machines: MachineView[];
  layout: Layout;
  onTask: (id: string) => void;
  onBack: () => void;
}) {
  const host = useHost();
  const text = useText();
  const adding = signal(false);
  const pairing = signal(false);
  const asksAddresses = host.can("machines.addresses");
  const addresses = useRead(machinesApi.queries.addresses, {
    errorPolicy: "silent",
    vars: () => (asksAddresses ? {} : undefined),
  });
  let pairingAnchor: ViewRef | undefined;
  const machineId = signal("");
  const phone = () => props.layout === "phone";
  const visible = () => props.machines;
  const machine = () => visible().find((item) => item.id === machineId());
  const load = useLoadState({ targets: () => ["machines"] });

  return (
    <>
      <If when={!adding() || phone()}>
        <If when={phone()}>
          <Header
            title={text("settings")}
            layout="phone"
            onBack={props.onBack}
            backIconSize={icon.md}
          />
        </If>
        <SectionHeader
          title={text("machines")}
          count={visible().length}
          phone={phone()}
        >
          <View
            ref={(node: ViewRef) => {
              pairingAnchor = node;
            }}
            style={{ ...row, gap: space[8] }}
          >
            <If when={host.can("machines.phoneLink")}>
              <Button
                label={uiText("connectPhone")}
                size={phone() ? control.md : undefined}
                style={phone() ? { paddingHorizontal: space[12] } : undefined}
                onPress={() => pairing.set(true)}
              />
            </If>
            <If when={host.can("machines.enroll")}>
              <Button
                label={uiText("addMachine")}
                icon="plus"
                size={phone() ? control.md : undefined}
                style={
                  phone()
                    ? { paddingHorizontal: space[12], gap: space[4] }
                    : undefined
                }
                onPress={() => adding.set(true)}
              />
            </If>
          </View>
        </SectionHeader>
        <SmoothScroll style={grow} scrollbar={false}>
          <If when={addresses.data()}>
            {(info) => (
              <>
                <TailscaleHttpsRow
                  addresses={info()}
                  phone={phone()}
                  onChange={addresses.set}
                />
                <If when={info().lan?.available}>
                  <LanAccessRow
                    addresses={info()}
                    phone={phone()}
                    onChange={addresses.set}
                  />
                </If>
                <AccessTokenRow
                  addresses={info()}
                  phone={phone()}
                  onChange={addresses.set}
                />
              </>
            )}
          </If>
          <If when={!visible().length}>
            <EmptyState
              size="page"
              width="narrow"
              style={emptyStyle}
              status={load.shown()}
              loading={<ListSkeleton label={uiText("loadingMachines")} />}
              error={{
                title: uiText("machinesDidNotLoad"),
                description: load.why(),
                retry: load.retry,
                retrying: load.retrying(),
              }}
              empty={{
                art: "machines",
                title: uiText("noMachinesYet"),
                description: uiText("noMachinesYetHint"),
                actions: host.can("machines.enroll")
                  ? [
                      {
                        label: uiText("addMachine"),
                        icon: "plus",
                        onPress: () => adding.set(true),
                      },
                    ]
                  : undefined,
              }}
            />
          </If>
          <Each of={visible()} key={(item) => item.id}>
            {(item) => (
              <MachineRow
                item={item()}
                phone={phone()}
                open={() => machineId.set(item().id)}
              />
            )}
          </Each>
        </SmoothScroll>
      </If>
      <If when={pairing()}>
        <PhonePairing
          phone={phone()}
          anchor={pairingAnchor}
          initialAddresses={addresses.data()}
          onAddressesChange={addresses.set}
          onClose={() => pairing.set(false)}
        />
      </If>
      <If when={adding()}>
        <AddMachine phone={phone()} onClose={() => adding.set(false)} />
      </If>
      <If when={machine()}>
        {(item) => (
          <MachineDetail
            item={item()}
            phone={phone()}
            onTask={props.onTask}
            onClose={() => machineId.set("")}
          />
        )}
      </If>
    </>
  );
}
