import type { MachineInstallView } from "@eta/client-contracts";
import { cleanup, computed, effect, signal, View } from "nsh";
import { machinesApi } from "../../api/domains/machines";
import { useRead } from "../../api/use-read";
import { createSubmitLock, useSubmit } from "../../api/use-submit";
import {
  Button,
  colors,
  dialogWidth,
  Field,
  Label,
  Modal,
  row,
  SmoothScroll,
} from "../../components";
import { ToggleSwitch } from "../../components/toggle-switch";
import { control, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";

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

/**
 * First start, after "Run on this computer": the local host is up, so it can read its own
 * `~/.ssh/config` and put the daemon on those computers. Skipping leaves just this computer.
 */
export function SshDeployStep(props: { onClose: () => void }) {
  const host = useHost();
  const c = colors();
  const selected = signal<string[]>([]);
  const keyless = signal(true);
  const password = signal("");
  const installId = signal("");
  const lock = createSubmitLock();
  const sshInstall = useSubmit(machinesApi.mutations.install, {
    errorPolicy: "banner",
    lock,
  });
  // Ask at once: this step opens after the host is up, and a late `enabled` flip can leave
  // the first answer unshown (the settings form asks on a click, when ops are long since in).
  const sshConfig = useRead(machinesApi.queries.sshHosts, {
    errorPolicy: "silent",
  });
  const busy = lock.pending;
  const install = computed(() =>
    host
      .list<MachineInstallView>("machines", "installs")
      .find((item) => item.id === installId()),
  );
  const installing = () =>
    Boolean(installId()) && !["done", "failed"].includes(install()?.step ?? "");
  const ready = () => selected().length > 0 && (keyless() || password() !== "");

  // The first ask can land before the socket is ready; ask once more if it never answered.
  effect(() => {
    if (
      sshConfig.loading() ||
      sshConfig.data() ||
      sshConfig.error() ||
      !host.can("machines.install")
    )
      return;
    const timer = setTimeout(() => sshConfig.reload(), 500);
    cleanup(() => clearTimeout(timer));
  });

  /** Why there is nothing to pick, when there isn't. */
  const notice = computed(() => {
    if (!host.can("machines.install")) return uiText("sshSetupUnavailable");
    const found = sshConfig.data();
    if (!found) return "";
    if (!found.available) return found.reason || uiText("sshSetupNone");
    return found.hosts.length ? "" : uiText("sshSetupNone");
  });

  function toggle(alias: string) {
    selected.set(
      selected().includes(alias)
        ? selected().filter((item) => item !== alias)
        : [...selected(), alias],
    );
  }

  async function deploy() {
    const targets = selected().slice();
    if (busy() || installing() || !ready()) return;
    const shared = {
      url: host.address()?.origin,
      password: keyless() ? undefined : password() || undefined,
    };
    for (const alias of targets) {
      const ok = await sshInstall.run(
        { ...shared, host: alias },
        { onSuccess: (result) => installId.set(result.installId) },
      );
      if (!ok) break;
    }
    password.set("");
  }

  return (
    <Modal
      testID="ssh-setup-modal"
      title={uiText("sshSetupTitle")}
      subtitle={uiText("sshSetupSubtitle")}
      width={dialogWidth.lg}
      height={480}
      dismissible={!busy() && !installing()}
      onClose={props.onClose}
    >
      <SmoothScroll
        style={{ flexGrow: 1, flexShrink: 1, minHeight: 0 }}
        scrollbar={false}
      >
        <View
          style={{
            padding: space[16],
            gap: space[4],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <Label variant="small" tone="muted">
            {uiText("sshSetupHint")}
          </Label>
          <Label variant="small" tone="muted">
            {uiText("sshSetupLater")}
          </Label>
        </View>
        <If
          when={
            sshConfig.data()?.available &&
            (sshConfig.data()?.hosts.length ?? 0) > 0
          }
        >
          <View
            testID="ssh-setup-hosts"
            style={{
              padding: space[16],
              gap: space[8],
              borderBottomWidth: 1,
              borderColor: c().border,
            }}
          >
            <Label>{uiText("sshConfigHosts")}</Label>
            <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
              {sshConfig.data()!.hosts.map((item) => (
                <Button
                  testID={`ssh-setup-host-${item.alias}`}
                  label={
                    item.machineId === null
                      ? item.alias
                      : `${item.alias} · ${uiText("sshAlreadyMachine")}`
                  }
                  selected={selected().includes(item.alias)}
                  size={control.sm}
                  onPress={() => toggle(item.alias)}
                />
              ))}
            </View>
          </View>
        </If>
        <If when={notice()}>
          <View style={{ padding: space[16] }}>
            <Label variant="small" tone="muted">
              {notice()}
            </Label>
          </View>
        </If>
        <View
          style={{
            ...row,
            minHeight: space[40],
            gap: space[16],
            paddingHorizontal: space[16],
            paddingVertical: space[8],
            borderBottomWidth: 1,
            borderColor: c().border,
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
          <View
            style={{
              padding: space[16],
              gap: space[4],
              borderBottomWidth: 1,
              borderColor: c().border,
            }}
          >
            <Field
              label={uiText("sshPassword")}
              value={password()}
              onChange={password.set}
              masked
            />
            <Label variant="small" tone="muted">
              {uiText("sshPasswordPromise")}
            </Label>
          </View>
        </If>
        <If when={installId()}>
          <View style={{ padding: space[16], gap: space[4] }}>
            <Label tone={install()?.step === "failed" ? "red" : "muted"}>
              {uiText(stages[install()?.step ?? "connect"])}
            </Label>
            <If when={install()?.error}>
              <Label variant="small" tone="red">
                {problemText(install()?.error ?? "")}
              </Label>
            </If>
          </View>
        </If>
      </SmoothScroll>
      <View
        style={{
          ...row,
          flexShrink: 0,
          justifyContent: "flex-end",
          gap: space[8],
          padding: space[12],
          paddingHorizontal: space[16],
          borderTopWidth: 1,
          borderColor: c().border,
        }}
      >
        <Button
          label={uiText("skip")}
          tone="ghost"
          disabled={busy() || installing()}
          onPress={props.onClose}
          style={{ paddingHorizontal: space[12] }}
        />
        <Button
          testID="ssh-setup-deploy"
          label={
            selected().length
              ? uiText("sshDeploySelected", { count: selected().length })
              : uiText("sshSetupDeploy")
          }
          tone="primary"
          disabled={!ready() || busy() || installing()}
          busy={busy() || installing()}
          onPress={() => void deploy()}
          style={{ paddingHorizontal: space[12] }}
        />
      </View>
    </Modal>
  );
}
