import type {
  BackupReason,
  BackupSettings,
  BackupView,
  CheckResult,
  DataBackups,
  DatabaseCheck,
  DataSpace,
  ResetView,
} from "@eta/client-contracts";
import { effect, signal, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  grow,
  Label,
  Modal,
  row,
  SmoothScroll,
} from "../../../components";
import { StatusDot } from "../../../components/status-dot";
import { ToggleSwitch } from "../../../components/toggle-switch";
import { control, space, weight } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { logProblem, problemText } from "../../../services/problem-text";
import { ConfirmDialog, CopyButton, ListRow } from "../../../ui";
import { formatFileSize } from "../../chat/files/format";
import { SectionHeader } from "../section";
import { when } from "./format";

const KEEP_DAILY = [3, 7, 14, 30] as const;
const MB = 1024 * 1024;
const MAX_BYTES = [500 * MB, 1024 * MB, 5 * 1024 * MB, null] as const;
/** What a host too old to say how it was started is called on its own machine. */
const PROGRAM = "eta-host";

const reasonText = (reason: BackupReason | "reset") =>
  uiText(
    (
      {
        upgrade: "dataReasonUpgrade",
        migration: "dataReasonMigration",
        daily: "dataReasonDaily",
        restore: "dataReasonRestore",
        manual: "dataReasonManual",
        reset: "dataReasonReset",
      } as const
    )[reason],
  );

/** A command to run in a terminal on the host's machine, said in full, with what it does. */
interface Command {
  title: string;
  body: string;
  command: string;
}

function CommandDialog(props: {
  phone: boolean;
  command: Command;
  onClose: () => void;
}) {
  const c = colors();
  return (
    <Modal
      title={props.command.title}
      phone={props.phone}
      sheet={props.phone}
      compact={!props.phone}
      titleWeight={weight.regular}
      onClose={props.onClose}
    >
      <View
        style={{
          gap: space[12],
          paddingTop: space[8],
          paddingHorizontal: props.phone ? space[16] : 0,
          paddingBottom: props.phone ? space[16] : 0,
        }}
      >
        <Label variant="small" tone="muted">
          {props.command.body}
        </Label>
        <Label variant="small" tone="muted">
          {uiText("dataStopFirst")}
        </Label>
        <View
          style={{
            ...row,
            alignItems: "flex-start",
            gap: space[8],
            padding: space[12],
            borderWidth: 1,
            borderColor: c().border,
            backgroundColor: c().surface,
          }}
        >
          <Label mono variant="small" style={{ flex: 1, minWidth: 0 }}>
            {props.command.command}
          </Label>
          <CopyButton
            label={uiText("copy")}
            value={props.command.command}
            size={control.sm}
          />
        </View>
        <View style={{ ...row, justifyContent: "flex-end" }}>
          <Button
            label={uiText("dataDone")}
            size={props.phone ? control.touch : control.md}
            onPress={props.onClose}
          />
        </View>
      </View>
    </Modal>
  );
}

/** Settings › Logs & debugging › Data: the database, its backups, the space, starting over. */
export function DataPage(props: { phone: boolean }) {
  const c = colors();
  const host = useHost();
  follow(() => "data");
  const backups = () => host.section<DataBackups>("data", "backups");
  const settings = () => host.section<BackupSettings>("data", "settings");
  const check = () => host.section<DatabaseCheck>("data", "check");
  /** The host's last measure; an older host keeps none, and then it is the answer to the call. */
  const answered = signal<DataSpace | undefined>(undefined);
  const measured = () =>
    host.section<DataSpace | null>("data", "space") ?? answered();
  const program = () => host.section<string>("data", "program") ?? PROGRAM;
  const busy = signal<string | undefined>(undefined);
  const problem = signal("");
  const checked = signal<CheckResult | undefined>(undefined);
  const measuring = signal(false);
  const deleting = signal<string | undefined>(undefined);
  const showing = signal<Command | undefined>(undefined);
  const size = () => (props.phone ? control.md : control.sm);

  /** Runs one action at a time; what went wrong is said under the list. */
  async function act(name: string, work: () => Promise<void>) {
    if (busy() !== undefined) return;
    busy.set(name);
    problem.set("");
    try {
      await work();
    } catch (error) {
      logProblem(error);
      problem.set(problemText(error));
    } finally {
      busy.set(undefined);
    }
  }
  const setSettings = (change: Partial<BackupSettings>) =>
    void act("settings", async () => {
      await host.call("data", "setSettings", change);
    });

  // Walking the data directory can take a while, so it runs apart from the other actions, which
  // stay free. Opened before this host measured it, the page asks once.
  async function measure() {
    if (measuring()) return;
    measuring.set(true);
    try {
      answered.set(await host.call<DataSpace>("data", "space", {}));
    } catch (error) {
      logProblem(error);
      problem.set(problemText(error));
    } finally {
      measuring.set(false);
    }
  }
  let asked = false;
  effect(() => {
    if (asked || measured()) return;
    asked = true;
    void measure();
  });

  const restoreCommand = (one: BackupView): Command => ({
    title: uiText("dataRestoreTitle", { at: when(one.at) }),
    body: uiText("dataRestoreBody", { at: when(one.at) }),
    command: `${program()} restore ${one.name} --yes`,
  });
  const putBackCommand = (one: ResetView): Command => ({
    title: uiText("dataPutBackTitle"),
    body: uiText("dataPutBackBody"),
    command: `${program()} restore ${one.name} --yes`,
  });
  const resetCommand = (factory: boolean): Command => ({
    title: uiText(factory ? "dataFactoryTitle" : "dataResetTitle"),
    body: uiText(factory ? "dataFactoryHint" : "dataResetHint"),
    command: `${program()} reset${factory ? " --factory" : ""} --yes`,
  });

  const damaged = (one: BackupView) => one.check !== null && one.check !== "ok";
  const backupDetail = (one: BackupView) =>
    [
      reasonText(one.reason),
      one.version,
      formatFileSize(one.bytes),
      ...(damaged(one)
        ? [uiText("dataDamaged")]
        : one.sameKey === false
          ? [uiText("dataOtherKey")]
          : []),
    ].join(" · ");
  const backupDot = (one: BackupView) =>
    damaged(one) ? c().red : one.sameKey === false ? c().warningInk : undefined;

  const actions = (name: string, putBack: () => void) => (
    <ActionMenu label={uiText("dataBackupActions")}>
      <ActionItem
        label={uiText(
          name.startsWith("reset-") ? "dataPutBack" : "dataRestore",
        )}
        onSelect={putBack}
      />
      <ActionItem
        label={uiText("dataDelete")}
        tone="red"
        onSelect={() => deleting.set(name)}
      />
    </ActionMenu>
  );

  return (
    <SmoothScroll style={grow} scrollbar={false}>
      <SectionHeader title={uiText("dataDatabase")} phone={props.phone} />
      <ListRow
        title={uiText("dataCheck")}
        detail={
          checked()?.ok === false
            ? (checked() as { result: string }).result
            : check()?.at
              ? uiText("dataCheckedOk", { at: when(check()!.at!) })
              : uiText("dataNeverChecked")
        }
        trailing={
          <Button
            label={uiText("dataCheckNow")}
            size={size()}
            busy={busy() === "check"}
            onPress={() =>
              void act("check", async () => {
                checked.set(await host.call<CheckResult>("data", "check", {}));
              })
            }
          />
        }
      />

      <SectionHeader title={uiText("dataBackups")} phone={props.phone}>
        <Button
          label={uiText("dataBackupNow")}
          size={size()}
          busy={busy() === "backup"}
          onPress={() =>
            void act("backup", async () => {
              await host.call("data", "backupNow", {});
            })
          }
        />
      </SectionHeader>
      <If
        when={
          (backups()?.backups.length ?? 0) + (backups()?.resets.length ?? 0) > 0
        }
        else={<ListRow title={uiText("dataNoBackups")} />}
      >
        <Each of={backups()?.backups ?? []}>
          {(one) => (
            <ListRow
              title={when(one().at)}
              detail={backupDetail(one())}
              leading={
                <If when={backupDot(one())}>
                  {(color) => <StatusDot color={color()} />}
                </If>
              }
              trailing={actions(one().name, () =>
                showing.set(restoreCommand(one())),
              )}
            />
          )}
        </Each>
        <Each of={backups()?.resets ?? []}>
          {(one) => (
            <ListRow
              title={when(one().at)}
              detail={reasonText("reset")}
              trailing={actions(one().name, () =>
                showing.set(putBackCommand(one())),
              )}
            />
          )}
        </Each>
      </If>

      <If when={settings()}>
        {(current) => (
          <>
            <SectionHeader title={uiText("dataAuto")} phone={props.phone}>
              <ToggleSwitch
                label={uiText("dataAuto")}
                checked={current().auto}
                disabled={busy() !== undefined}
                onChange={(auto) => setSettings({ auto })}
              />
            </SectionHeader>
            <ListRow
              title={uiText("dataKeep")}
              trailing={
                <ActionMenu
                  label={uiText("dataKeep")}
                  value={uiText("dataKeepCount", {
                    count: String(current().keepDaily),
                  })}
                >
                  <Each of={[...KEEP_DAILY]}>
                    {(choice) => (
                      <ActionItem
                        label={uiText("dataKeepCount", {
                          count: String(choice()),
                        })}
                        checked={choice() === current().keepDaily}
                        onSelect={() => setSettings({ keepDaily: choice() })}
                      />
                    )}
                  </Each>
                </ActionMenu>
              }
            />
            <ListRow
              title={uiText("dataLimit")}
              trailing={
                <ActionMenu
                  label={uiText("dataLimit")}
                  value={
                    current().maxBytes === null
                      ? uiText("dataNoLimit")
                      : formatFileSize(current().maxBytes!)
                  }
                >
                  <Each of={[...MAX_BYTES]}>
                    {(choice) => (
                      <ActionItem
                        label={
                          choice() === null
                            ? uiText("dataNoLimit")
                            : formatFileSize(choice()!)
                        }
                        checked={choice() === current().maxBytes}
                        onSelect={() => setSettings({ maxBytes: choice() })}
                      />
                    )}
                  </Each>
                </ActionMenu>
              }
            />
          </>
        )}
      </If>

      <SectionHeader title={uiText("dataSpace")} phone={props.phone}>
        <Button
          label={uiText("dataMeasure")}
          size={size()}
          busy={measuring()}
          onPress={() => void measure()}
        />
      </SectionHeader>
      <If when={measured()} else={<ListRow title={uiText("dataMeasuring")} />}>
        {(space_) => (
          <>
            <ListRow
              title={uiText("dataTotal", {
                bytes: formatFileSize(space_().total),
              })}
              detail={
                // An older host does not say when it measured.
                space_().at
                  ? uiText("dataMeasuredAt", { at: when(space_().at) })
                  : undefined
              }
            />
            <Each of={space_().entries}>
              {(entry) => (
                <ListRow
                  title={entry().name}
                  trailing={
                    <Label variant="small" tone="muted">
                      {formatFileSize(entry().bytes)}
                    </Label>
                  }
                />
              )}
            </Each>
          </>
        )}
      </If>

      <SectionHeader title={uiText("dataReset")} phone={props.phone} />
      <ListRow
        title={uiText("dataResetTitle")}
        detail={uiText("dataResetHint")}
        detailLines={3}
        trailing={
          <Button
            label={uiText("dataHow")}
            size={size()}
            onPress={() => showing.set(resetCommand(false))}
          />
        }
      />
      <ListRow
        title={uiText("dataFactoryTitle")}
        detail={uiText("dataFactoryHint")}
        detailLines={3}
        trailing={
          <Button
            label={uiText("dataHow")}
            size={size()}
            onPress={() => showing.set(resetCommand(true))}
          />
        }
      />

      <If when={problem()}>
        <ListRow title={problem()} />
      </If>
      <If when={showing()}>
        {(command) => (
          <CommandDialog
            phone={props.phone}
            command={command()}
            onClose={() => showing.set(undefined)}
          />
        )}
      </If>
      <If when={deleting()}>
        {(name) => (
          <ConfirmDialog
            title={uiText("dataDeleteTitle")}
            description={uiText("dataDeleteBody")}
            confirmLabel={uiText("dataDeleteConfirm")}
            tone="danger"
            phone={props.phone}
            busy={busy() === "delete"}
            error={problem() || undefined}
            onConfirm={() =>
              void act("delete", async () => {
                await host.call("data", "delete", { name: name() });
                deleting.set(undefined);
              })
            }
            onClose={() => deleting.set(undefined)}
          />
        )}
      </If>
    </SmoothScroll>
  );
}
