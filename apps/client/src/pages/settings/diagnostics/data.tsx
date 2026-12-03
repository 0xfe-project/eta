import type {
  BackupReason,
  BackupSettings,
  BackupView,
  CheckResult,
  DataBackups,
  DatabaseCheck,
  DataPlace,
  DataPlaceKey,
  DataSpace,
  DataWorktrees,
  ResetView,
} from "@eta/client-contracts";
import type { ViewStyle } from "nsh";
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
import { control, icon, space, weight } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { logProblem, problemText } from "../../../services/problem-text";
import { ConfirmDialog, CopyButton, Icon, ListRow } from "../../../ui";
import { formatFileSize } from "../../chat/files/format";
import { SectionHeader } from "../section";
import { onThisMachine, when } from "./format";

const KEEP_DAILY = [3, 7, 14, 30] as const;
const MB = 1024 * 1024;
const MAX_BYTES = [500 * MB, 1024 * MB, 5 * 1024 * MB, null] as const;
/** What a host too old to say how it was started is called on its own machine. */
const PROGRAM = "eta-host";

const placeName = (key: DataPlaceKey) =>
  uiText(
    (
      {
        data: "dataPlaceData",
        database: "dataPlaceDatabase",
        logs: "dataPlaceLogs",
        backups: "dataPlaceBackups",
        worktrees: "dataPlaceWorktrees",
      } as const
    )[key],
  );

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
            label={uiText("close")}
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
  /** Absent on a host older than it. */
  const places = () => host.section<DataPlace[]>("data", "places");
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

  const actions = (name: string, restore: () => void) => (
    <View style={{ ...row, gap: space[4] }}>
      <Button
        label={uiText("dataRestore")}
        tone="ghost"
        size={size()}
        onPress={restore}
      />
      <ActionMenu label={uiText("dataBackupActions")}>
        <ActionItem
          label={uiText("dataDelete")}
          tone="red"
          onSelect={() => deleting.set(name)}
        />
      </ActionMenu>
    </View>
  );

  /** A line that opens what is under it, and closes it again. */
  const fold = (line: {
    title: string;
    detail?: string;
    open: boolean;
    onToggle: () => void;
    style?: ViewStyle;
  }) => (
    <ListRow
      title={line.title}
      detail={line.detail}
      style={line.style}
      accessibilityLabel={line.title}
      trailing={
        <Icon name={line.open ? "down" : "right"} size={icon.sm} tone="muted" />
      }
      onPress={line.onToggle}
    />
  );
  const showAll = signal(false);
  const showSettings = signal(false);
  const showSpace = signal(false);

  type Kept =
    | { kind: "backup"; at: number; backup: BackupView }
    | { kind: "reset"; at: number; reset: ResetView };
  const kept = (): Kept[] =>
    [
      ...(backups()?.backups ?? []).map(
        (backup): Kept => ({ kind: "backup", at: backup.at, backup }),
      ),
      ...(backups()?.resets ?? []).map(
        (reset): Kept => ({ kind: "reset", at: reset.at, reset }),
      ),
    ].sort((a, b) => b.at - a.at);
  const keptRow = (one: Kept) =>
    one.kind === "backup" ? (
      <ListRow
        title={when(one.at)}
        detail={backupDetail(one.backup)}
        leading={
          <If when={backupDot(one.backup)}>
            {(color) => <StatusDot color={color()} />}
          </If>
        }
        trailing={actions(one.backup.name, () =>
          showing.set(restoreCommand(one.backup)),
        )}
      />
    ) : (
      <ListRow
        title={when(one.at)}
        detail={reasonText("reset")}
        trailing={actions(one.reset.name, () =>
          showing.set(putBackCommand(one.reset)),
        )}
      />
    );
  const settingsSummary = (current: BackupSettings) =>
    current.auto
      ? uiText("dataBackupSettingsOn", {
          keep: String(current.keepDaily),
          limit:
            current.maxBytes === null
              ? uiText("dataNoLimit")
              : formatFileSize(current.maxBytes),
        })
      : uiText("dataBackupSettingsOff");
  const under = { paddingLeft: space[32] };
  const deeper = { paddingLeft: space[48] };

  // The tasks' checkouts can be millions of files: measured only when asked, and stoppable.
  const worktrees = () =>
    host.section<DataWorktrees | null>("data", "worktrees");
  const walking = () =>
    host.section<{ files: number } | null>("data", "walking");
  const showTasks = signal(false);
  const worktreesRow = () => (
    <>
      <If
        when={walking()}
        else={
          <If
            when={worktrees()}
            else={
              <ListRow
                title="worktrees"
                detail={uiText("dataWorktreesHint")}
                style={under}
                trailing={
                  <Button
                    label={uiText("dataMeasureWorktrees")}
                    size={size()}
                    onPress={() =>
                      void host
                        .call("data", "measureWorktrees", {})
                        .catch((error: unknown) => {
                          logProblem(error);
                          problem.set(problemText(error));
                        })
                    }
                  />
                }
              />
            }
          >
            {(measuredTrees) =>
              fold({
                title: `worktrees · ${formatFileSize(measuredTrees().total)}`,
                detail: uiText("dataWorktreesTasks", {
                  count: String(measuredTrees().entries.length),
                  at: when(measuredTrees().at),
                }),
                open: showTasks(),
                onToggle: () => showTasks.update((open) => !open),
                style: under,
              })
            }
          </If>
        }
      >
        {(progress) => (
          <ListRow
            title="worktrees"
            detail={uiText("dataWorktreesWalking", {
              files: progress().files.toLocaleString(),
            })}
            style={under}
            trailing={
              <Button
                label={uiText("dataStop")}
                size={size()}
                onPress={() => void host.call("data", "stopWorktrees", {})}
              />
            }
          />
        )}
      </If>
      <If when={showTasks() && worktrees()}>
        <Each of={worktrees()!.entries}>
          {(task) => (
            <ListRow
              title={task().name}
              style={deeper}
              trailing={
                <Label variant="small" tone="muted">
                  {formatFileSize(task().bytes)}
                </Label>
              }
            />
          )}
        </Each>
      </If>
    </>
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
        when={kept().length > 0}
        else={<ListRow title={uiText("dataNoBackups")} />}
      >
        {keptRow(kept()[0]!)}
        <If when={kept().length > 1}>
          {fold({
            title: uiText("dataAllBackups", { count: String(kept().length) }),
            open: showAll(),
            onToggle: () => showAll.update((open) => !open),
          })}
          <If when={showAll()}>
            <Each of={kept().slice(1)} key={(one) => `${one.kind}:${one.at}`}>
              {(one) => keptRow(one())}
            </Each>
          </If>
        </If>
      </If>
      <If when={settings()}>
        {(current) => (
          <>
            {fold({
              title: uiText("dataBackupSettings"),
              detail: settingsSummary(current()),
              open: showSettings(),
              onToggle: () => showSettings.update((open) => !open),
            })}
            <If when={showSettings()}>
              <ListRow
                title={uiText("dataAuto")}
                style={under}
                trailing={
                  <ToggleSwitch
                    label={uiText("dataAuto")}
                    checked={current().auto}
                    disabled={busy() !== undefined}
                    onChange={(auto) => setSettings({ auto })}
                  />
                }
              />
              <ListRow
                title={uiText("dataKeep")}
                style={under}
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
                style={under}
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
            </If>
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
        {(taken) => (
          <>
            {fold({
              title: uiText("dataTotal", {
                bytes: formatFileSize(taken().total),
              }),
              // An older host does not say when it measured.
              detail: taken().at
                ? uiText("dataMeasuredAt", { at: when(taken().at) })
                : undefined,
              open: showSpace(),
              onToggle: () => showSpace.update((open) => !open),
            })}
            <If when={showSpace()}>
              <Each of={taken().entries}>
                {(entry) => (
                  <If when={entry().bytes !== null} else={worktreesRow()}>
                    <ListRow
                      title={entry().name}
                      style={under}
                      trailing={
                        <Label variant="small" tone="muted">
                          {formatFileSize(entry().bytes!)}
                        </Label>
                      }
                    />
                  </If>
                )}
              </Each>
            </If>
          </>
        )}
      </If>

      <SectionHeader title={uiText("dataPlaces")} phone={props.phone} />
      <Each of={places() ?? []} key={(place) => place.key}>
        {(place) => (
          <ListRow
            title={placeName(place().key)}
            detail={place().path}
            detailLines={3}
            trailing={
              <View style={{ ...row, gap: space[4] }}>
                <CopyButton
                  label={uiText("dataCopyPath")}
                  value={place().path}
                  size={size()}
                />
                <If when={onThisMachine(host.address())}>
                  <Button
                    label={uiText(
                      place().kind === "file"
                        ? "dataShowFile"
                        : "dataOpenFolder",
                    )}
                    accessibilityLabel={`${placeName(place().key)}: ${uiText(
                      place().kind === "file"
                        ? "dataShowFile"
                        : "dataOpenFolder",
                    )}`}
                    size={size()}
                    onPress={() =>
                      void host
                        .call("data", "reveal", { place: place().key })
                        .catch((error: unknown) => {
                          logProblem(error);
                          problem.set(problemText(error));
                        })
                    }
                  />
                </If>
              </View>
            }
          />
        )}
      </Each>

      {/* Starting over stands apart from what is used every day. */}
      <View style={{ height: space[24] }} />
      <SectionHeader title={uiText("dataReset")} phone={props.phone} />
      <ListRow
        title={uiText("dataResetTitle")}
        detail={uiText("dataResetHint")}
        detailLines={4}
        trailing={
          <Button
            label={uiText("dataHow")}
            accessibilityLabel={`${uiText("dataResetTitle")}: ${uiText("dataHow")}`}
            size={size()}
            onPress={() => showing.set(resetCommand(false))}
          />
        }
      />
      <ListRow
        title={uiText("dataFactoryTitle")}
        detail={uiText("dataFactoryHint")}
        detailLines={4}
        trailing={
          <Button
            label={uiText("dataHow")}
            accessibilityLabel={`${uiText("dataFactoryTitle")}: ${uiText("dataHow")}`}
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
            title={uiText(
              name().startsWith("reset-")
                ? "dataDeleteResetTitle"
                : "dataDeleteTitle",
            )}
            description={uiText(
              name().startsWith("reset-")
                ? "dataDeleteResetBody"
                : "dataDeleteBody",
            )}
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
