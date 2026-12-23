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
  MaintenanceAction,
  MaintenanceStatus,
  ResetView,
} from "@eta/client-contracts";
import type { ViewStyle } from "nsh";
import type { Submit } from "../../../api/use-submit";
import { effect, signal, untracked, View } from "nsh";
import { dataApi } from "../../../api/domains/data";
import { queryErrorText } from "../../../api/eta-query";
import { createSubmitLock, useSubmit } from "../../../api/use-submit";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  Field,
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
import { problemText } from "../../../services/problem-text";
import {
  ConfirmDialog,
  CopyButton,
  FormField,
  Icon,
  ListRow,
} from "../../../ui";
import { formatFileSize } from "../../chat/files/format";
import { isDesktopPlatform } from "../../connection/local-host";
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

/**
 * Something done with the host stopped: what it does, a button that does it (the host stops and
 * starts again on its own), and the same as a command to run in a terminal on the host's machine.
 */
interface Command {
  title: string;
  body: string;
  command: string;
  action: MaintenanceAction;
  /** The button's label. */
  run: string;
  /** A word to type before the button does anything. */
  typed?: string;
  /** Why the button cannot do it here; the command still can. */
  blocked?: string;
}

function CommandDialog(props: {
  phone: boolean;
  command: Command;
  onClose: () => void;
}) {
  const c = colors();
  const typed = signal("");
  const maintaining = useSubmit(dataApi.mutations.maintain, {
    errorPolicy: "inline",
  });
  const failed = () => queryErrorText(maintaining.error());
  const ready = () =>
    props.command.blocked === undefined &&
    !maintaining.pending() &&
    (props.command.typed === undefined ||
      typed().trim() === props.command.typed);
  function run() {
    if (!ready()) return;
    void maintaining.run(props.command.action, {
      onSuccess: () => props.onClose(),
    });
  }
  const buttonSize = () => (props.phone ? control.touch : control.md);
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
          {props.command.blocked ?? uiText("dataRestarts")}
        </Label>
        <If when={props.command.typed}>
          {(word) => (
            <Field
              label={uiText("dataTypeToConfirm", { word: word() })}
              placeholder={word()}
              value={typed()}
              onChange={(value) => typed.set(value)}
              onSubmit={run}
            />
          )}
        </If>
        <If when={failed()}>
          <Label variant="small" tone="red">
            {failed()}
          </Label>
        </If>
        <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
          <Button
            label={uiText("cancel")}
            size={buttonSize()}
            onPress={props.onClose}
          />
          <Button
            label={props.command.run}
            tone="danger"
            size={buttonSize()}
            disabled={!ready()}
            onPress={run}
          />
        </View>
        <Label variant="small" tone="muted">
          {uiText("dataOrRunIt")}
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
  const problem = signal("");
  const checked = signal<CheckResult | undefined>(undefined);
  const deleting = signal<string | undefined>(undefined);
  const showing = signal<Command | undefined>(undefined);
  const size = () => (props.phone ? control.md : control.sm);

  const say = (error: unknown) => problem.set(problemText(error));
  const lock = createSubmitLock();
  const one = { errorPolicy: "inline", lock } as const;
  const checking = useSubmit(dataApi.mutations.check, one);
  const backingUp = useSubmit(dataApi.mutations.backupNow, one);
  const changing = useSubmit(dataApi.mutations.setSettings, one);
  const savingFolder = useSubmit(dataApi.mutations.setSettings, one);
  const removing = useSubmit(dataApi.mutations.remove, one);
  /** Runs one action at a time; what went wrong is said under the list. */
  function act<TData, TVars>(
    submit: Submit<TData, TVars, never>,
    vars: TVars,
    onSuccess?: (data: TData) => void,
    onError: (error: unknown) => void = say,
  ) {
    if (lock.pending()) return;
    problem.set("");
    void submit.run(vars, { onSuccess, onError });
  }
  const setSettings = (change: Partial<BackupSettings>) =>
    act(changing, change);
  /** The folder as typed, until it is saved; undefined while it is what the host has. */
  const folderDraft = signal<string | undefined>(undefined);
  const folderRefused = signal(false);
  const folder = () => folderDraft() ?? settings()?.copyTo ?? "";
  function saveFolder() {
    if (lock.pending()) return;
    folderRefused.set(false);
    act(
      savingFolder,
      { copyTo: folder().trim() || null },
      () => folderDraft.set(undefined),
      () => folderRefused.set(true),
    );
  }

  // Walking the data directory can take a while, so it runs apart from the other actions, which
  // stay free. Opened before this host measured it, the page asks once.
  const measuring = useSubmit(dataApi.mutations.space, {
    errorPolicy: "inline",
  });
  const measure = () =>
    void measuring.run(undefined, {
      onSuccess: (space) => answered.set(space),
      onError: say,
    });
  let asked = false;
  effect(() => {
    if (asked || measured()) return;
    asked = true;
    untracked(measure);
  });
  const walkingTrees = useSubmit(dataApi.mutations.measureWorktrees, {
    errorPolicy: "inline",
    lock: "open",
  });
  const revealing = useSubmit(dataApi.mutations.reveal, {
    errorPolicy: "inline",
    lock: "open",
  });

  const damaged = (one: BackupView) => one.check !== null && one.check !== "ok";
  /** The last restore or reset the host did, as its worker said; absent on a host older than it. */
  const maintenance = () =>
    host.section<MaintenanceStatus | null>("data", "maintenance");
  /** Why the button cannot do it on this host. */
  const blockedHere = (): string | undefined =>
    maintenance()?.state === "running"
      ? uiText("dataMaintainRunning")
      : host.section("data", "maintenance") === undefined
        ? uiText("dataOlderHost")
        : undefined;
  const restoreCommand = (one: BackupView): Command => ({
    title: uiText("dataRestoreTitle", { at: when(one.at) }),
    body: uiText("dataRestoreBody", { at: when(one.at) }),
    command: `${program()} restore ${one.name} --yes`,
    action: { kind: "restore", name: one.name },
    run: uiText("dataRestoreNow"),
    blocked: damaged(one)
      ? uiText("dataDamagedBlocked")
      : one.sameKey === false
        ? uiText("dataOtherKeyBlocked")
        : blockedHere(),
  });
  const putBackCommand = (one: ResetView): Command => ({
    title: uiText("dataPutBackTitle"),
    body: uiText("dataPutBackBody"),
    command: `${program()} restore ${one.name} --yes`,
    action: { kind: "restore", name: one.name },
    run: uiText("dataRestoreNow"),
    blocked: blockedHere(),
  });
  // A factory reset changes the access token: only an app on the host's own computer, which reads
  // the new one itself, may start it.
  const resetCommand = (factory: boolean): Command => ({
    title: uiText(factory ? "dataFactoryTitle" : "dataResetTitle"),
    body: uiText(factory ? "dataFactoryHint" : "dataResetHint"),
    command: `${program()} reset${factory ? " --factory" : ""} --yes`,
    action: { kind: "reset", factory },
    run: uiText(factory ? "dataFactoryNow" : "dataResetNow"),
    ...(factory ? { typed: uiText("dataFactoryWord") } : {}),
    blocked:
      factory && !(isDesktopPlatform && onThisMachine(host.address()))
        ? uiText("dataFactoryLocalOnly")
        : blockedHere(),
  });
  /** What a restore or reset is doing, or how the last one in the past hour ended. */
  const recent = (): MaintenanceStatus | undefined => {
    const status = maintenance() ?? undefined;
    return status !== undefined &&
      (status.state === "running" ||
        Date.now() - (status.endedAt ?? 0) < 60 * 60 * 1000)
      ? status
      : undefined;
  };
  const maintainText = (status: MaintenanceStatus): string => {
    const what = uiText(
      status.action.kind === "restore" ? "dataRestoring" : "dataResetting",
    );
    if (status.state === "failed")
      return uiText("dataMaintainFailed", { what });
    if (status.state === "done")
      return uiText(
        status.action.kind === "restore" ? "dataRestoreDone" : "dataResetDone",
        { at: when(status.endedAt ?? status.startedAt) },
      );
    return uiText(
      status.phase === "stopping"
        ? "dataMaintainStopping"
        : status.phase === "starting"
          ? "dataMaintainStarting"
          : "dataMaintainWorking",
      { what },
    );
  };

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
                    onPress={() => void walkingTrees.run({}, { onError: say })}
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
      <If when={recent()}>
        {(status) => (
          <ListRow
            title={maintainText(status())}
            {...(status().state === "failed"
              ? { detail: status().error ?? "", detailLines: 4 }
              : {})}
            leading={
              <If when={status().state === "failed"}>
                <StatusDot color={c().red} />
              </If>
            }
          />
        )}
      </If>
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
            busy={checking.pending()}
            onPress={() => act(checking, {}, checked.set)}
          />
        }
      />

      <SectionHeader title={uiText("dataBackups")} phone={props.phone}>
        <Button
          label={uiText("dataBackupNow")}
          size={size()}
          busy={backingUp.pending()}
          onPress={() => act(backingUp, {})}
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
                    disabled={lock.pending()}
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
              <If when={current().copyTo !== undefined}>
                <View
                  style={{
                    ...under,
                    paddingRight: space[16],
                    paddingVertical: space[12],
                  }}
                >
                  <FormField
                    label={uiText("dataCopyTo")}
                    hint={uiText("dataCopyToHint")}
                    error={
                      folderRefused() ? uiText("dataCopyToRefused") : undefined
                    }
                  >
                    <View style={{ ...row, gap: space[8] }}>
                      <Field
                        label={uiText("dataCopyTo")}
                        placeholder={uiText("dataCopyToNone")}
                        value={folder()}
                        compact
                        invalid={folderRefused()}
                        style={{ flex: 1, minWidth: 0 }}
                        onChange={(next) => {
                          folderDraft.set(next);
                          folderRefused.set(false);
                        }}
                        onSubmit={saveFolder}
                      />
                      <Button
                        label={uiText("save")}
                        size={size()}
                        disabled={folderDraft() === undefined}
                        busy={savingFolder.pending()}
                        onPress={saveFolder}
                      />
                    </View>
                  </FormField>
                </View>
              </If>
            </If>
          </>
        )}
      </If>

      <SectionHeader title={uiText("dataSpace")} phone={props.phone}>
        <Button
          label={uiText("dataMeasure")}
          size={size()}
          busy={measuring.pending()}
          onPress={measure}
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
                      void revealing.run(
                        { place: place().key },
                        { onError: say },
                      )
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
            label={uiText("dataResetOpen")}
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
            label={uiText("dataFactoryOpen")}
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
            busy={removing.pending()}
            error={problem() || undefined}
            onConfirm={() =>
              act(removing, { name: name() }, () => deleting.set(undefined))
            }
            onClose={() => deleting.set(undefined)}
          />
        )}
      </If>
    </SmoothScroll>
  );
}
