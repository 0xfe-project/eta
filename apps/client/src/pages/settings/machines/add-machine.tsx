import type { MachineInstallView, MachineResults } from "@eta/client-contracts";
import type { JSX } from "nsh";
import { cleanup, Clipboard, effect, signal, View } from "nsh";
import { machinesApi } from "../../../api/domains/machines";
import { createSubmitLock, useSubmit } from "../../../api/use-submit";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  dialogWidth,
  Field,
  grow,
  Label,
  Modal,
  row,
  SmoothScroll,
  textFaces,
  textStyle,
} from "../../../components";
import { ToggleSwitch } from "../../../components/toggle-switch";
import {
  control as controlHeight,
  space,
  weight,
} from "../../../components/tokens";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { registerBackHandler } from "../../../shared/back-handler";
import { createDismissable } from "../../../shared/dismissable";
import { sshHostLabel, sshHostSelectable } from "../../../shared/ssh-hosts";
import {
  sshDestination,
  sshInstallReachability,
  sshInstallUrl,
  sshPortInvalid,
  sshPortOf,
} from "../../../shared/ssh-target";
import { useSshTargets } from "../../../shared/ssh-targets";
import { Tabs } from "../../../ui";
import { PaneBack } from "../section";

/** A field beside its label, the title row with its back link, and the method menu. */
const fieldWidth = 240;
const titleRow = 24;
const methodWidth = 160;

export function AddMachine(props: { phone: boolean; onClose: () => void }) {
  if (!props.phone) createDismissable({ onDismiss: props.onClose });
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const mode = signal<"command" | "ssh">("command");
  const name = signal("");
  const address = signal("");
  const password = signal("");
  const keyless = signal(false);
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
  const sshReady = () =>
    !!destination().trim() &&
    !sshPortInvalid(port()) &&
    (keyless() || password() !== "");
  const enrollment = signal<MachineResults["enroll"] | undefined>(undefined);
  const commandOptions = signal(false);
  const installId = signal("");
  const lock = createSubmitLock();
  const enroll = useSubmit(machinesApi.mutations.enroll, {
    errorPolicy: "banner",
    lock,
  });
  const sshInstall = useSubmit(machinesApi.mutations.install, {
    errorPolicy: "banner",
    lock,
  });
  const enableLan = useSubmit(machinesApi.mutations.setLanAccess, {
    errorPolicy: "inline",
    lock,
  });
  const busy = lock.pending;
  const copied = signal(false);
  const install = () =>
    host
      .list<MachineInstallView>("machines", "installs")
      .find((item) => item.id === installId());
  const stages = {
    connect: "machineInstallConnecting",
    send: "machineInstallSending",
    register: "machineInstallRegistering",
    service: "machineInstallService",
    done: "machineInstallConnected",
    failed: "machineInstallFailed",
  } as const satisfies Record<
    MachineInstallView["step"],
    Parameters<typeof uiText>[0]
  >;
  const installing = () =>
    Boolean(installId()) && !["done", "failed"].includes(install()?.step ?? "");
  registerBackHandler({
    priority: "overlay",
    enabled: () => !props.phone,
    onBack: () => {
      if (!busy() && !installing()) props.onClose();
      return true;
    },
  });
  const installSlow = signal(false);
  effect(() => {
    const active = installing();
    const step = install()?.step ?? "connect";
    installSlow.set(false);
    if (!active) return;
    void step;
    const timer = setTimeout(() => installSlow.set(true), 10_000);
    cleanup(() => clearTimeout(timer));
  });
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
    else if (action === "single") await create();
  }

  function closeLanPrompt() {
    if (busy()) return;
    lanPrompt.set(false);
    lanFailure.set("");
    pendingAction.set("");
    enableLan.clearError();
  }

  async function create() {
    if (busy() || installing()) return;
    unreachable.set(false);
    const args = {
      name: name().trim() || undefined,
      url: sshInstallUrl(address(), host.address()?.origin),
    };
    const forgetPassword = () => password.set("");
    if (mode() === "command") {
      void enroll.run(args, {
        onSuccess: (result) => {
          enrollment.set(result);
          commandOptions.set(false);
          copied.set(false);
        },
        onSettled: forgetPassword,
      });
    } else if (destination().trim()) {
      if (!(await hasReachable(args.url))) {
        pendingAction.set("single");
        return;
      }
      const portNumber = sshPortOf(port());
      void sshInstall.run(
        {
          ...args,
          host: sshDestination(destination(), user()),
          ...(portNumber === undefined ? {} : { port: portNumber }),
          password: keyless() ? undefined : password() || undefined,
        },
        {
          onSuccess: (result) => installId.set(result.installId),
          onSettled: forgetPassword,
        },
      );
    }
  }
  async function deploySelected() {
    const targets = selectableHosts();
    if (busy() || installing() || targets.length === 0 || !sshReady()) return;
    unreachable.set(false);
    const shared = {
      name: name().trim() || undefined,
      url: sshInstallUrl(address(), host.address()?.origin),
      password: keyless() ? undefined : password() || undefined,
    };
    if (!(await hasReachable(shared.url))) {
      pendingAction.set("selected");
      return;
    }
    for (const alias of targets) {
      const ok = await sshInstall.run(
        { ...shared, host: alias },
        { onSuccess: (result) => installId.set(result.installId) },
      );
      if (!ok) break;
    }
    password.set("");
  }

  const command = () => mode() === "command";
  const warning = () => uiText("agentsRunOnThatMachineWith");
  const title = () => uiText("addMachine");
  const method = () => uiText(command() ? "runACommand" : "installOverSsh");

  const preference = () =>
    ({
      ...row,
      minHeight: space[40],
      gap: space[16],
      paddingHorizontal: space[16],
      paddingVertical: space[8],
      borderBottomWidth: 1,
      borderColor: c().border,
    }) as const;
  function control() {
    return (
      <Button
        label={uiText(command() ? "machineGenerateCommand" : "sshInstall")}
        tone="primary"
        size={props.phone ? controlHeight.touch : controlHeight.sm}
        style={{ paddingHorizontal: space[12] }}
        disabled={!command() && !sshReady()}
        busy={busy() || installing()}
        onPress={create}
      />
    );
  }

  /** A field row: the label beside the field off phones, above it on a phone. */
  function fieldRow(row_: {
    label: string;
    hint?: string;
    field: (style: Record<string, unknown>) => JSX.Element;
  }) {
    return (
      <If
        when={props.phone}
        else={
          <View style={preference()}>
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <Label>{row_.label}</Label>
              <If when={row_.hint}>
                <Label variant="small" tone="muted">
                  {row_.hint}
                </Label>
              </If>
            </View>
            {row_.field({
              width: fieldWidth,
              height: space[24],
              ...textStyle(type("small")),
              paddingHorizontal: space[12],
              paddingVertical: space[4],
              borderColor: c().strong,
            })}
          </View>
        }
      >
        <View
          style={{
            gap: space[4],
            paddingHorizontal: space[16],
            paddingVertical: space[12],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <Label>{row_.label}</Label>
          {row_.field({
            height: space[40],
            ...textStyle(type("body")),
            paddingHorizontal: space[12],
            borderColor: c().strong,
          })}
          <If when={row_.hint}>
            <Label variant="small" tone="mutedInk">
              {row_.hint}
            </Label>
          </If>
        </View>
      </If>
    );
  }

  /** Install over SSH: config targets, the target field, the keyless switch and the password. */
  const sshForm = () => (
    <>
      <If when={aliases().length > 0}>
        <View
          style={{
            paddingHorizontal: space[16],
            paddingVertical: space[12],
            gap: space[8],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <Label>{uiText("sshConfigHosts")}</Label>
          <Label variant="small" tone="muted">
            {uiText("sshConfigHostsHint")}
          </Label>
          <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
            {aliases().map((item) => (
              <Button
                testID={`ssh-config-host-${item.alias}`}
                label={sshHostLabel(item)}
                selected={selectedHosts().includes(item.alias)}
                disabled={!sshHostSelectable(item)}
                size={controlHeight.sm}
                onPress={() => toggleSshHost(item.alias)}
              />
            ))}
          </View>
          <If when={selectedHosts().length > 0}>
            <Button
              testID="ssh-config-deploy-selected"
              label={uiText("sshDeploySelected", {
                count: selectedHosts().length,
              })}
              tone="primary"
              size={props.phone ? controlHeight.touch : controlHeight.sm}
              disabled={busy() || installing() || !sshReady()}
              busy={busy() || installing()}
              onPress={() => void deploySelected()}
            />
          </If>
        </View>
      </If>
      {fieldRow({
        label: uiText("sshTarget"),
        field: (style) => (
          <Field
            label={uiText("sshTarget")}
            placeholder={uiText("userHostOrSshAlias")}
            value={destination()}
            onChange={editTarget}
            style={style}
          />
        ),
      })}
      {fieldRow({
        label: uiText("sshPort"),
        hint: sshPortInvalid(port()) ? uiText("sshPortInvalid") : undefined,
        field: (style) => (
          <Field
            testID="ssh-port"
            label={uiText("sshPort")}
            placeholder="22"
            value={port()}
            invalid={sshPortInvalid(port())}
            onChange={port.set}
            style={style}
          />
        ),
      })}
      {fieldRow({
        label: uiText("sshUsername"),
        field: (style) => (
          <Field
            testID="ssh-username"
            label={uiText("sshUsername")}
            value={user()}
            onChange={user.set}
            style={style}
          />
        ),
      })}
      <View
        style={{
          ...preference(),
          gap: props.phone ? space[12] : space[16],
          paddingVertical: props.phone ? space[12] : space[8],
        }}
      >
        <Label style={{ flex: 1, minWidth: 0 }}>{uiText("sshKeyless")}</Label>
        <ToggleSwitch
          label={uiText("sshKeyless")}
          checked={keyless()}
          onChange={keyless.set}
        />
      </View>
      <If when={!keyless()}>
        {fieldRow({
          label: uiText("sshPassword"),
          hint: uiText("sshPasswordPromise"),
          field: (style) => (
            <Field
              label={uiText("sshPassword")}
              value={password()}
              onChange={password.set}
              masked
              style={style}
            />
          ),
        })}
      </If>
      <If when={unreachable()}>
        <View
          style={{
            paddingHorizontal: space[16],
            paddingVertical: space[12],
          }}
        >
          <Label variant="small" tone="red">
            {uiText("sshNoReachableAddress")}
          </Label>
        </View>
      </If>
      <If when={installId()}>
        <View
          style={{
            paddingHorizontal: space[16],
            paddingVertical: space[12],
            gap: space[4],
          }}
        >
          <Label tone={install()?.step === "failed" ? "red" : "muted"}>
            {uiText(stages[install()?.step ?? "connect"])}
          </Label>
          <If when={installSlow() && installing()}>
            <Label variant="small" tone="warningInk">
              {uiText("takingLongerThanUsual")}
            </Label>
          </If>
          <If when={install()?.error}>
            <Label variant="small" tone="red">
              {problemText(install()?.error ?? "")}
            </Label>
          </If>
        </View>
      </If>
      <If when={props.phone}>
        <View style={{ padding: space[16] }}>{control()}</View>
      </If>
    </>
  );

  const content = () => (
    <SmoothScroll style={grow} scrollbar={false}>
      <If when={props.phone}>
        <View
          style={{
            paddingHorizontal: space[16],
            paddingVertical: space[12],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <Label>{warning()}</Label>
        </View>
      </If>
      <If when={!command()}>{sshForm()}</If>
      <If when={command() && props.phone && !enrollment()}>
        <View style={{ padding: space[16] }}>{control()}</View>
      </If>
      <If when={command() ? enrollment() : undefined}>
        {(item) => (
          <View style={{ padding: space[16], gap: space[8] }}>
            <Label>{uiText("runTheCommandInThatMachines")}</Label>
            <If when={commandOptions()}>
              <Field
                label={uiText("machineName")}
                placeholder={uiText("nameOptional")}
                value={name()}
                onChange={name.set}
              />
              <Field
                label={uiText("hostAddress")}
                placeholder={host.address()?.origin ?? ""}
                value={address()}
                onChange={address.set}
              />
            </If>
            <View
              style={{
                gap: space[8],
                padding: space[12],
                borderWidth: 1,
                borderColor: c().border,
              }}
            >
              <Label variant="small">{item().command}</Label>
              <Button
                label={uiText(copied() ? "copied" : "copyInstallCommand")}
                size={props.phone ? controlHeight.lg : controlHeight.sm}
                onPress={() =>
                  void host.action(async () => {
                    await Clipboard.writeText(item().command);
                    copied.set(true);
                  })
                }
              />
            </View>
            <Label variant="small" tone="muted">
              {uiText("thisOneTimeCommandIsValid", {
                toLocaleString: new Date(item().expiresAt).toLocaleString(
                  formatLocale(),
                ),
              })}
            </Label>
            <Label variant="small" tone="muted">
              {uiText("machineWaitingForCommand")}
            </Label>
            <If when={!props.phone}>
              <Button
                label={uiText("machineCommandOptions")}
                selected={commandOptions()}
                end={commandOptions() ? "down" : "right"}
                style={{ alignSelf: "flex-start" }}
                onPress={() => commandOptions.set(!commandOptions())}
              />
            </If>
          </View>
        )}
      </If>
    </SmoothScroll>
  );

  /** Off phones the action sits in a footer; a phone keeps it under the form. */
  const footer = () => (
    <If
      when={!props.phone && (!command() || !enrollment() || commandOptions())}
    >
      <View
        style={{
          ...row,
          justifyContent: "flex-end",
          paddingHorizontal: space[16],
          paddingVertical: space[12],
          borderTopWidth: 1,
          borderColor: c().border,
        }}
      >
        {control()}
      </View>
    </If>
  );

  return (
    <>
      <If
        when={props.phone}
        else={
          <View style={grow}>
            <View
              style={{
                borderBottomWidth: 1,
                borderColor: c().border,
                paddingHorizontal: space[16],
                paddingVertical: space[8],
                gap: space[4],
              }}
            >
              <View style={{ ...row, gap: space[8], height: titleRow }}>
                <PaneBack
                  label={uiText("machineBack")}
                  onPress={props.onClose}
                />
                <Label weight={weight.strong}>{title()}</Label>
              </View>
              <Label variant="small" tone="muted">
                {warning()}
              </Label>
            </View>
            <View
              style={{
                ...row,
                minHeight: space[40],
                paddingHorizontal: space[16],
                paddingVertical: space[8],
                borderBottomWidth: 1,
                borderColor: c().border,
              }}
            >
              <Label style={{ flex: 1 }}>{uiText("machineMethod")}</Label>
              <ActionMenu
                label={uiText("machineMethod")}
                value={method()}
                triggerStyle={{
                  width: methodWidth,
                  height: space[24],
                  paddingLeft: space[12],
                  paddingRight: space[8],
                }}
              >
                <ActionItem
                  label={uiText("runACommand")}
                  checked={command()}
                  onSelect={() => mode.set("command")}
                />
                <If when={canSsh()}>
                  <ActionItem
                    label={uiText("installOverSsh")}
                    checked={!command()}
                    onSelect={() => mode.set("ssh")}
                  />
                </If>
              </ActionMenu>
            </View>
            {content()}
            {footer()}
          </View>
        }
      >
        <Modal
          title={title()}
          phone
          phonePage
          height="100%"
          onClose={props.onClose}
        >
          <Tabs
            value={mode()}
            stretch
            options={(canSsh()
              ? (["command", "ssh"] as const)
              : (["command"] as const)
            ).map((item) => ({
              value: item,
              label: uiText(
                item === "command" ? "runACommand" : "installOverSsh",
              ),
            }))}
            onChange={mode.set}
          />
          {content()}
          {footer()}
        </Modal>
      </If>
      <If when={lanPrompt()}>
        <Modal
          testID="ssh-lan-confirm"
          title={uiText("sshLanConfirmTitle")}
          width={dialogWidth.md}
          dismissible={!busy()}
          onClose={closeLanPrompt}
        >
          <View style={{ padding: space[16], gap: space[8] }}>
            <Label variant="small" tone="muted">
              {uiText("sshLanConfirmBody")}
            </Label>
            <If when={enableLan.error()}>
              <Label variant="small" tone="red">
                {problemText(enableLan.error() ?? "")}
              </Label>
            </If>
            <If when={lanFailure()}>
              <Label variant="small" tone="red">
                {lanFailure()}
              </Label>
            </If>
          </View>
          <View
            style={{
              ...row,
              justifyContent: "flex-end",
              gap: space[8],
              paddingHorizontal: space[16],
              paddingVertical: space[12],
              borderTopWidth: 1,
              borderColor: c().border,
            }}
          >
            <Button
              label={uiText("cancel")}
              tone="ghost"
              disabled={busy()}
              onPress={closeLanPrompt}
              style={{ paddingHorizontal: space[12] }}
            />
            <Button
              testID="ssh-lan-confirm-enable"
              label={uiText("sshLanConfirmAction")}
              tone="primary"
              busy={enableLan.pending()}
              disabled={busy()}
              onPress={() => void confirmLan()}
              style={{ paddingHorizontal: space[12] }}
            />
          </View>
        </Modal>
      </If>
    </>
  );
}
