import type {
  BackupSettings,
  BackupView,
  CheckResult,
  DataBackups,
  DatabaseCheck,
  DataPlace,
  DataSpace,
  DataWorktrees,
  MaintenanceAction,
  MaintenanceStatus,
  ResetView,
} from "@eta/client-contracts";
import { cleanup, Clipboard, effect, signal, untracked, View } from "nsh";
import { formatLocale, uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  BACKUP_REASON_LABELS,
  DATA_PLACE_LABELS,
  DATA_PROGRAM_DEFAULT,
  isDesktopPlatform,
  KEEP_DAILY,
  MAX_BACKUP_BYTES,
  when,
} from "../../../shared/diagnostics-format";
import { formatFileSize } from "../../../shared/file-format";
import { colors, grow, nextElevation, row } from "../../../shared/theme";
import { border, space, weight } from "../../../shared/tokens";
import { Modal, NextText } from "../../ui";
import {
  SetButton,
  SetFormField,
  SetInput,
  SetPill,
  SetRow,
  SetSection,
  SetSelect,
  SetStatusBanner,
  SetToggle,
} from "./settings-primitives";

const ONE_HOUR_MS = 60 * 60 * 1000;
const INITIAL_BACKUP_LIMIT = 5;
const COPY_FEEDBACK_MS = 1600;
const dataModalWidth = 480;
const settingSelectWidth = 152;
const copyToInputMinWidth = 220;

interface CommandDialogState {
  title: string;
  body: string;
  command: string;
  action: MaintenanceAction;
  runLabel: string;
  typed?: string;
  blocked?: string;
}

function isDamaged(backup: BackupView): boolean {
  return backup.check !== null && backup.check !== "ok";
}

function damagedCopyWarning(backup: BackupView): boolean {
  return isDamaged(backup) || backup.sameKey === false;
}

function backupSubtitle(backup: BackupView): string {
  const reason = uiText(BACKUP_REASON_LABELS[backup.reason]);
  const parts = [reason, backup.version, formatFileSize(backup.bytes)];
  if (isDamaged(backup)) parts.push(uiText("dataDamaged"));
  else if (backup.sameKey === false) parts.push(uiText("dataOtherKey"));
  return parts.join(" · ");
}

function maintenanceSummary(status: MaintenanceStatus): string {
  const what = uiText(
    status.action.kind === "restore" ? "dataRestoring" : "dataResetting",
  );
  if (status.state === "failed") {
    return uiText("dataMaintainFailed", { what });
  }
  if (status.state === "done") {
    return uiText(
      status.action.kind === "restore" ? "dataRestoreDone" : "dataResetDone",
      { at: when(status.endedAt ?? status.startedAt) },
    );
  }
  return uiText(
    status.phase === "stopping"
      ? "dataMaintainStopping"
      : status.phase === "starting"
        ? "dataMaintainStarting"
        : "dataMaintainWorking",
    { what },
  );
}

/**
 * Diagnostics Data tab: integrity check, backups & settings, space/worktrees, host locations, and reset flows.
 */
export function DataTab(props: {
  backups?: () => DataBackups | undefined;
  check?: () => DatabaseCheck | undefined;
  settings?: () => BackupSettings | undefined;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");

  follow(() => (host.can("data.check") ? "data" : undefined));

  const backups = () =>
    props.backups
      ? props.backups()
      : host.section<DataBackups>("data", "backups");
  const check = () =>
    props.check ? props.check() : host.section<DatabaseCheck>("data", "check");
  const settings = () =>
    props.settings
      ? props.settings()
      : host.section<BackupSettings>("data", "settings");
  const spaceData = () => host.section<DataSpace | null>("data", "space");
  const programName = () =>
    host.section<string>("data", "program") ?? DATA_PROGRAM_DEFAULT;
  const places = () => host.section<DataPlace[]>("data", "places") ?? [];
  const worktrees = () =>
    host.section<DataWorktrees | null>("data", "worktrees");
  const walking = () =>
    host.section<{ files: number } | null>("data", "walking");
  const maintenance = () =>
    host.section<MaintenanceStatus | null>("data", "maintenance");

  // Database check state
  const checking = signal(false);
  const checkResult = signal<CheckResult | undefined>(undefined);
  const checkError = signal<string | undefined>(undefined);

  // Backups UI state
  const backingUp = signal(false);
  const backupError = signal<string | undefined>(undefined);
  const showAllBackups = signal(false);
  const settingsOpen = signal(false);
  const settingsSaving = signal(false);
  const settingsError = signal<string | undefined>(undefined);
  const copyToDraft = signal("");
  const copyToError = signal<string | undefined>(undefined);
  const deletingName = signal<string | undefined>(undefined);
  const deletingBusy = signal(false);
  const deleteError = signal<string | undefined>(undefined);

  // Sync copyTo draft with live section when untouched
  effect(() => {
    const serverCopyTo = settings()?.copyTo ?? "";
    untracked(() => {
      if (!settingsSaving()) copyToDraft.set(serverCopyTo);
    });
  });

  // Space & worktrees state
  const measuringSpace = signal(false);
  const spaceError = signal<string | undefined>(undefined);
  const worktreesOpen = signal(false);
  const worktreesBusy = signal(false);

  // Location copy state
  const copiedPlace = signal<string | undefined>(undefined);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(copiedTimer));

  // Restore / Reset command dialog state
  const commandDialog = signal<CommandDialogState | undefined>(undefined);
  const confirmWord = signal("");
  const runningMaintain = signal(false);
  const maintainError = signal<string | undefined>(undefined);
  const commandCopied = signal(false);

  const recentMaintain = (): MaintenanceStatus | undefined => {
    const st = maintenance() ?? undefined;
    if (!st) return undefined;
    if (
      st.state === "running" ||
      Date.now() - (st.endedAt ?? st.startedAt) < ONE_HOUR_MS
    ) {
      return st;
    }
    return undefined;
  };

  const blockedReason = (): string | undefined => {
    if (maintenance()?.state === "running")
      return uiText("dataMaintainRunning");
    if (!host.can("data.maintain")) return uiText("dataOlderHost");
    return undefined;
  };

  const runIntegrityCheck = async () => {
    checking.set(true);
    checkError.set(undefined);
    try {
      const res = await host.call<CheckResult>("data", "check", {});
      checkResult.set(res);
    } catch (err) {
      checkError.set(problemText(err));
    } finally {
      checking.set(false);
    }
  };

  const triggerBackupNow = async () => {
    backingUp.set(true);
    backupError.set(undefined);
    try {
      await host.call("data", "backupNow", {});
    } catch (err) {
      backupError.set(problemText(err));
    } finally {
      backingUp.set(false);
    }
  };

  const updateSettings = async (patch: Partial<BackupSettings>) => {
    settingsSaving.set(true);
    settingsError.set(undefined);
    copyToError.set(undefined);
    try {
      await host.call("data", "setSettings", patch);
    } catch (err) {
      const msg = problemText(err);
      if ("copyTo" in patch) {
        copyToError.set(
          msg.toLowerCase().includes("copy") ||
            msg.toLowerCase().includes("path")
            ? uiText("dataCopyToRefused")
            : msg,
        );
      } else {
        settingsError.set(msg);
      }
    } finally {
      settingsSaving.set(false);
    }
  };

  const confirmDelete = async () => {
    const name = deletingName();
    if (!name) return;
    deletingBusy.set(true);
    deleteError.set(undefined);
    try {
      await host.call("data", "delete", { name });
      deletingName.set(undefined);
    } catch (err) {
      deleteError.set(problemText(err));
    } finally {
      deletingBusy.set(false);
    }
  };

  const openRestoreBackup = (one: BackupView) => {
    confirmWord.set("");
    maintainError.set(undefined);
    commandCopied.set(false);
    const blocked = isDamaged(one)
      ? uiText("dataDamagedBlocked")
      : one.sameKey === false
        ? uiText("dataOtherKeyBlocked")
        : blockedReason();
    commandDialog.set({
      title: uiText("dataRestoreTitle", { at: when(one.at) }),
      body: uiText("dataRestoreBody", { at: when(one.at) }),
      command: `${programName()} restore ${one.name} --yes`,
      action: { kind: "restore", name: one.name },
      runLabel: uiText("dataRestoreNow"),
      blocked,
    });
  };

  const openRestoreReset = (one: ResetView) => {
    confirmWord.set("");
    maintainError.set(undefined);
    commandCopied.set(false);
    commandDialog.set({
      title: uiText("dataPutBackTitle"),
      body: uiText("dataPutBackBody"),
      command: `${programName()} restore ${one.name} --yes`,
      action: { kind: "restore", name: one.name },
      runLabel: uiText("dataRestoreNow"),
      blocked: blockedReason(),
    });
  };

  const openResetModal = (factory: boolean) => {
    confirmWord.set("");
    maintainError.set(undefined);
    commandCopied.set(false);
    const localDesktop = isDesktopPlatform && Boolean(host.address()?.local);
    const blocked =
      factory && !localDesktop
        ? uiText("dataFactoryLocalOnly")
        : blockedReason();
    commandDialog.set({
      title: uiText(factory ? "dataFactoryTitle" : "dataResetTitle"),
      body: uiText(factory ? "dataFactoryHint" : "dataResetHint"),
      command: `${programName()} reset${factory ? " --factory" : ""} --yes`,
      action: { kind: "reset", factory },
      runLabel: uiText(factory ? "dataFactoryNow" : "dataResetNow"),
      typed: factory ? uiText("dataFactoryWord") : undefined,
      blocked,
    });
  };

  const runMaintenance = async () => {
    const dlg = commandDialog();
    if (!dlg || dlg.blocked) return;
    if (dlg.typed && confirmWord().trim() !== dlg.typed) return;
    runningMaintain.set(true);
    maintainError.set(undefined);
    try {
      await host.call("data", "maintain", dlg.action);
      commandDialog.set(undefined);
    } catch (err) {
      maintainError.set(problemText(err));
    } finally {
      runningMaintain.set(false);
    }
  };

  const measureDiskSpace = async () => {
    measuringSpace.set(true);
    spaceError.set(undefined);
    try {
      await host.call("data", "space", {});
    } catch (err) {
      spaceError.set(problemText(err));
    } finally {
      measuringSpace.set(false);
    }
  };

  const toggleWorktreesScan = async () => {
    worktreesBusy.set(true);
    try {
      if (walking()) {
        await host.call("data", "stopWorktrees", {});
      } else {
        await host.call("data", "measureWorktrees", {});
      }
    } catch (err) {
      spaceError.set(problemText(err));
    } finally {
      worktreesBusy.set(false);
    }
  };

  const copyPlacePath = async (place: DataPlace) => {
    try {
      await Clipboard.writeText(place.path);
      copiedPlace.set(place.key);
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(
        () => copiedPlace.set(undefined),
        COPY_FEEDBACK_MS,
      );
    } catch {
      // Clipboard unavailable
    }
  };

  const revealPlace = async (place: DataPlace) => {
    try {
      await host.call("data", "reveal", { place: place.key });
    } catch {
      // Ignore if host cannot reveal on this platform
    }
  };

  const allBackups = () => backups()?.backups ?? [];
  const visibleBackups = () =>
    showAllBackups()
      ? allBackups()
      : allBackups().slice(0, INITIAL_BACKUP_LIMIT);
  const allResets = () => backups()?.resets ?? [];

  const settingsSummary = () => {
    const s = settings();
    if (!s) return undefined;
    if (!s.auto) return uiText("dataBackupSettingsOff");
    const limit =
      s.maxBytes === null ? uiText("dataNoLimit") : formatFileSize(s.maxBytes);
    return uiText("dataBackupSettingsOn", {
      keep: String(s.keepDaily),
      limit,
    });
  };

  const keepOptions = () =>
    KEEP_DAILY.map((count) => ({
      value: String(count),
      label: uiText("dataKeepCount", { count: String(count) }),
    }));

  const limitOptions = () =>
    MAX_BACKUP_BYTES.map((bytes) => ({
      value: bytes === null ? "none" : String(bytes),
      label: bytes === null ? uiText("dataNoLimit") : formatFileSize(bytes),
    }));

  const isResetDelete = () => {
    const target = deletingName();
    return Boolean(target && allResets().some((r) => r.name === target));
  };

  const canRevealLocally = () =>
    isDesktopPlatform && Boolean(host.address()?.local);

  return (
    <View testID="next-diagnostics-tab-data" style={{ gap: space[20] }}>
      <If when={recentMaintain()}>
        {(st) => (
          <SetStatusBanner
            testID="next-data-maintenance-banner"
            tone={
              st().state === "failed"
                ? "red"
                : st().state === "done"
                  ? "green"
                  : "warning"
            }
            text={maintenanceSummary(st())}
            detail={st().error ?? st().output.at(-1)}
          />
        )}
      </If>

      {/* Database Section */}
      <SetSection searchRowId="diagnostics-data" title={uiText("dataDatabase")}>
        <SetRow
          title={uiText("dataCheck")}
          description={(() => {
            const res = checkResult();
            if (res && res.ok)
              return uiText("dataCheckedOk", { at: when(res.at) });
            const cAt = check()?.at;
            return cAt
              ? uiText("dataCheckedOk", { at: when(cAt) })
              : uiText("dataNeverChecked");
          })()}
          trailing={
            <SetButton
              testID="next-data-check-btn"
              label={uiText("dataCheckNow")}
              busy={checking()}
              disabled={!host.can("data.check")}
              onPress={() => void runIntegrityCheck()}
            />
          }
        />

        <If when={checkResult() && !checkResult()!.ok}>
          <View
            style={{ paddingHorizontal: space[16], paddingBottom: space[12] }}
          >
            <SetStatusBanner
              tone="red"
              text={(checkResult() as { ok: false; result: string }).result}
            />
          </View>
        </If>
        <If when={checkError()}>
          {(err) => (
            <View
              style={{ paddingHorizontal: space[16], paddingBottom: space[12] }}
            >
              <SetStatusBanner tone="red" text={err()} />
            </View>
          )}
        </If>
        <If when={check()?.ahead && check()!.ahead!.length > 0}>
          <View
            style={{ paddingHorizontal: space[16], paddingBottom: space[12] }}
          >
            <SetStatusBanner
              tone="red"
              text={uiText("overviewDatabaseAhead")}
              detail={uiText("overviewDatabaseAheadDetail", {
                count: String(check()!.ahead!.length),
                last: check()!.ahead!.at(-1) ?? "",
              })}
            />
          </View>
        </If>
      </SetSection>

      {/* Backups Section */}
      <SetSection
        searchRowId="data-backups"
        title={uiText("dataBackups")}
        trailing={
          <SetButton
            testID="next-data-backup-now-btn"
            label={uiText("dataBackupNow")}
            busy={backingUp()}
            disabled={!host.can("data.backupNow")}
            onPress={() => void triggerBackupNow()}
          />
        }
      >
        <If when={backupError() || backups()?.failed || backups()?.copyFailed}>
          <View style={{ padding: space[12], gap: space[8] }}>
            <If when={backupError()}>
              {(err) => <SetStatusBanner tone="red" text={err()} />}
            </If>
            <If when={backups()?.failed}>
              {(fail) => (
                <SetStatusBanner
                  tone="red"
                  text={uiText("overviewBackupFailed", { at: when(fail().at) })}
                  detail={fail().message}
                />
              )}
            </If>
            <If when={backups()?.copyFailed}>
              {(fail) => (
                <SetStatusBanner
                  tone="warning"
                  text={uiText("overviewCopyFailed", { at: when(fail().at) })}
                  detail={fail().message}
                />
              )}
            </If>
          </View>
        </If>

        <If
          when={visibleBackups().length > 0 || allResets().length > 0}
          else={
            <SetRow
              title={uiText("dataNoBackups")}
              description={uiText("dataAuto")}
            />
          }
        >
          <Each of={visibleBackups()} key={(b) => b.name}>
            {(b, idx) => (
              <SetRow
                divider={idx() > 0}
                testID={`next-data-backup-${b().name}`}
                title={when(b().at)}
                titleBadge={
                  damagedCopyWarning(b()) ? (
                    <SetPill
                      label={
                        isDamaged(b())
                          ? uiText("dataDamaged")
                          : uiText("dataOtherKey")
                      }
                      tone={isDamaged(b()) ? "red" : "warning"}
                    />
                  ) : undefined
                }
                description={backupSubtitle(b())}
                trailing={
                  <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                    <SetButton
                      label={uiText("dataRestore")}
                      tone="quiet"
                      onPress={() => openRestoreBackup(b())}
                    />
                    <SetButton
                      label={uiText("dataDelete")}
                      tone="danger"
                      onPress={() => {
                        deleteError.set(undefined);
                        deletingName.set(b().name);
                      }}
                    />
                  </View>
                }
              />
            )}
          </Each>

          <If
            when={
              allBackups().length > INITIAL_BACKUP_LIMIT && !showAllBackups()
            }
          >
            <SetRow
              divider
              title={uiText("dataAllBackups", {
                count: String(allBackups().length),
              })}
              onPress={() => showAllBackups.set(true)}
            />
          </If>

          <Each of={allResets()} key={(r) => `reset:${r.name}`}>
            {(r) => (
              <SetRow
                divider
                title={when(r().at)}
                description={`${uiText(BACKUP_REASON_LABELS.reset)} · ${r().entries.join(", ")}`}
                trailing={
                  <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                    <SetButton
                      label={uiText("dataRestore")}
                      tone="quiet"
                      onPress={() => openRestoreReset(r())}
                    />
                    <SetButton
                      label={uiText("dataDelete")}
                      tone="danger"
                      onPress={() => {
                        deleteError.set(undefined);
                        deletingName.set(r().name);
                      }}
                    />
                  </View>
                }
              />
            )}
          </Each>
        </If>

        {/* Collapsible Backup Settings */}
        <If when={settings()}>
          <SetRow
            divider
            testID="next-data-backup-settings-toggle"
            title={uiText("dataBackupSettings")}
            description={settingsSummary()}
            onPress={() => settingsOpen.update((v) => !v)}
          />
          <If when={settingsOpen() ? settings() : undefined}>
            {(s) => (
              <View
                style={{
                  padding: space[16],
                  gap: space[12],
                  backgroundColor: el().recessed,
                  borderTopWidth: border.hair,
                  borderTopColor: c().border,
                }}
              >
                <SetRow
                  title={uiText("dataAuto")}
                  trailing={
                    <SetToggle
                      label={uiText("dataAuto")}
                      checked={s().auto}
                      disabled={settingsSaving()}
                      onChange={(auto) => void updateSettings({ auto })}
                    />
                  }
                />
                <View
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: space[12],
                  }}
                >
                  <NextText variant="small" tone="ink">
                    {uiText("dataKeep")}
                  </NextText>
                  <View style={{ width: settingSelectWidth }}>
                    <SetSelect
                      label={uiText("dataKeep")}
                      value={String(s().keepDaily)}
                      options={keepOptions()}
                      disabled={settingsSaving()}
                      onChange={(v) =>
                        void updateSettings({ keepDaily: Number(v) })
                      }
                    />
                  </View>
                </View>
                <View
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: space[12],
                  }}
                >
                  <NextText variant="small" tone="ink">
                    {uiText("dataLimit")}
                  </NextText>
                  <View style={{ width: settingSelectWidth }}>
                    <SetSelect
                      label={uiText("dataLimit")}
                      value={
                        s().maxBytes === null ? "none" : String(s().maxBytes)
                      }
                      options={limitOptions()}
                      disabled={settingsSaving()}
                      onChange={(v) =>
                        void updateSettings({
                          maxBytes: v === "none" ? null : Number(v),
                        })
                      }
                    />
                  </View>
                </View>

                <SetFormField
                  label={uiText("dataCopyTo")}
                  hint={uiText("dataCopyToHint")}
                  error={copyToError() ?? settingsError()}
                >
                  <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                    <View style={{ ...grow, minWidth: copyToInputMinWidth }}>
                      <SetInput
                        label={uiText("dataCopyTo")}
                        value={copyToDraft()}
                        placeholder={uiText("dataCopyToNone")}
                        mono
                        onChange={copyToDraft.set}
                      />
                    </View>
                    <SetButton
                      label={uiText("save")}
                      busy={settingsSaving()}
                      onPress={() =>
                        void updateSettings({
                          copyTo: copyToDraft().trim() || null,
                        })
                      }
                    />
                  </View>
                </SetFormField>
              </View>
            )}
          </If>
        </If>
      </SetSection>

      {/* Space Used Section */}
      <SetSection
        title={uiText("dataSpace")}
        trailing={
          <SetButton
            testID="next-data-measure-space-btn"
            label={
              measuringSpace() ? uiText("dataMeasuring") : uiText("dataMeasure")
            }
            busy={measuringSpace()}
            disabled={!host.can("data.space")}
            onPress={() => void measureDiskSpace()}
          />
        }
      >
        <If when={spaceError()}>
          {(err) => (
            <View style={{ padding: space[12] }}>
              <SetStatusBanner tone="red" text={err()} />
            </View>
          )}
        </If>

        <If
          when={spaceData()}
          else={
            <SetRow
              title={uiText("dataSpace")}
              description={uiText("dataMeasure")}
              onPress={() => void measureDiskSpace()}
            />
          }
        >
          {(sp) => (
            <>
              <SetRow
                title={uiText("dataTotal", {
                  bytes: formatFileSize(sp().total),
                })}
                description={uiText("dataMeasuredAt", { at: when(sp().at) })}
              />
              <Each of={sp().entries} key={(e) => e.name}>
                {(entry) => (
                  <SetRow
                    divider
                    title={entry().name}
                    trailing={
                      <NextText variant="small" tone="mutedInk" mono>
                        {entry().bytes === null
                          ? "—"
                          : formatFileSize(entry().bytes!)}
                      </NextText>
                    }
                  />
                )}
              </Each>
            </>
          )}
        </If>

        <SetRow
          divider
          title={uiText("dataPlaceWorktrees")}
          description={
            walking()
              ? uiText("dataWorktreesWalking", {
                  files: String(walking()!.files),
                })
              : worktrees()
                ? uiText("dataWorktreesTasks", {
                    count: String(worktrees()!.entries.length),
                    at: when(worktrees()!.at),
                  })
                : uiText("dataWorktreesHint")
          }
          trailing={
            <View style={{ ...row, gap: space[8], alignItems: "center" }}>
              <If when={worktrees()}>
                {(wt) => (
                  <NextText variant="small" tone="mutedInk" mono>
                    {formatFileSize(wt().total)}
                  </NextText>
                )}
              </If>
              <SetButton
                testID="next-data-worktrees-btn"
                label={
                  walking()
                    ? uiText("dataStop")
                    : uiText("dataMeasureWorktrees")
                }
                busy={worktreesBusy()}
                onPress={() => void toggleWorktreesScan()}
              />
              <If when={(worktrees()?.entries.length ?? 0) > 0}>
                <SetButton
                  label={
                    worktreesOpen()
                      ? lang() === "zh"
                        ? "收起"
                        : "Hide"
                      : lang() === "zh"
                        ? "详情"
                        : "Details"
                  }
                  tone="quiet"
                  onPress={() => worktreesOpen.update((v) => !v)}
                />
              </If>
            </View>
          }
        />

        <If when={worktreesOpen() && (worktrees()?.entries.length ?? 0) > 0}>
          <Each of={worktrees()!.entries} key={(e) => e.name}>
            {(entry) => (
              <SetRow
                divider
                title={entry().name}
                trailing={
                  <NextText variant="caption" tone="muted" mono>
                    {formatFileSize(entry().bytes)}
                  </NextText>
                }
              />
            )}
          </Each>
        </If>
      </SetSection>

      {/* Locations Section */}
      <If when={places().length > 0}>
        <SetSection title={uiText("dataPlaces")}>
          <Each of={places()} key={(p) => p.key}>
            {(place, idx) => (
              <SetRow
                divider={idx() > 0}
                title={uiText(DATA_PLACE_LABELS[place().key])}
                description={place().path}
                descriptionMono
                trailing={
                  <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                    <SetButton
                      label={
                        copiedPlace() === place().key
                          ? uiText("copied")
                          : uiText("dataCopyPath")
                      }
                      icon={copiedPlace() === place().key ? "check" : "copy"}
                      tone="quiet"
                      onPress={() => void copyPlacePath(place())}
                    />
                    <If when={canRevealLocally()}>
                      <SetButton
                        label={uiText(
                          place().kind === "file"
                            ? "dataShowFile"
                            : "dataOpenFolder",
                        )}
                        tone="quiet"
                        onPress={() => void revealPlace(place())}
                      />
                    </If>
                  </View>
                }
              />
            )}
          </Each>
        </SetSection>
      </If>

      {/* Reset & Factory Reset Section */}
      <SetSection searchRowId="data-reset" title={uiText("dataReset")}>
        <SetRow
          title={uiText("dataResetTitle")}
          description={uiText("dataResetHint")}
          trailing={
            <SetButton
              testID="next-data-reset-btn"
              label={uiText("dataResetOpen")}
              tone="danger"
              onPress={() => openResetModal(false)}
            />
          }
        />
        <SetRow
          divider
          title={uiText("dataFactoryTitle")}
          description={uiText("dataFactoryHint")}
          trailing={
            <SetButton
              testID="next-data-factory-reset-btn"
              label={uiText("dataFactoryOpen")}
              tone="danger"
              onPress={() => openResetModal(true)}
            />
          }
        />
      </SetSection>

      {/* Delete Backup/Reset Confirmation Modal */}
      <If when={deletingName()}>
        {(name) => (
          <Modal
            testID="next-data-delete-modal"
            title={uiText(
              isResetDelete() ? "dataDeleteResetTitle" : "dataDeleteTitle",
            )}
            width={dataModalWidth}
            onClose={() => deletingName.set(undefined)}
            footer={
              <>
                <SetButton
                  label={uiText("cancel")}
                  onPress={() => deletingName.set(undefined)}
                />
                <SetButton
                  label={uiText("dataDeleteConfirm")}
                  tone="danger"
                  busy={deletingBusy()}
                  onPress={() => void confirmDelete()}
                />
              </>
            }
          >
            <View style={{ gap: space[12] }}>
              <NextText variant="small" tone="mutedInk">
                {uiText(
                  isResetDelete() ? "dataDeleteResetBody" : "dataDeleteBody",
                )}
              </NextText>
              <NextText variant="caption" tone="muted" mono>
                {name()}
              </NextText>
              <If when={deleteError()}>
                {(err) => <SetStatusBanner tone="red" text={err()} />}
              </If>
            </View>
          </Modal>
        )}
      </If>

      {/* Restore / Reset / Factory Reset Modal */}
      <If when={commandDialog()}>
        {(dlg) => {
          const confirmed = () =>
            !dlg().typed || confirmWord().trim() === dlg().typed;
          const copyCli = async () => {
            try {
              await Clipboard.writeText(dlg().command);
              commandCopied.set(true);
            } catch {
              // Clipboard unavailable
            }
          };
          return (
            <Modal
              testID="next-data-maintain-modal"
              title={dlg().title}
              width={dataModalWidth}
              onClose={() => commandDialog.set(undefined)}
              footer={
                <>
                  <SetButton
                    label={uiText("cancel")}
                    onPress={() => commandDialog.set(undefined)}
                  />
                  <If when={!dlg().blocked}>
                    <SetButton
                      testID="next-data-maintain-confirm-btn"
                      label={dlg().runLabel}
                      tone="danger"
                      disabled={!confirmed()}
                      busy={runningMaintain()}
                      onPress={() => void runMaintenance()}
                    />
                  </If>
                </>
              }
            >
              <View style={{ gap: space[12] }}>
                <NextText variant="small" tone="mutedInk">
                  {dlg().body}
                </NextText>

                <If
                  when={dlg().blocked}
                  else={
                    <NextText variant="caption" tone="muted">
                      {uiText("dataRestarts")}
                    </NextText>
                  }
                >
                  {(msg) => <SetStatusBanner tone="warning" text={msg()} />}
                </If>

                <If
                  when={!dlg().blocked && dlg().typed ? dlg().typed : undefined}
                >
                  {(word) => (
                    <SetFormField
                      label={uiText("dataTypeToConfirm", { word: word() })}
                    >
                      <SetInput
                        testID="next-data-factory-confirm-input"
                        label={word()}
                        value={confirmWord()}
                        placeholder={word()}
                        onChange={confirmWord.set}
                      />
                    </SetFormField>
                  )}
                </If>

                <View
                  style={{
                    padding: space[12],
                    gap: space[8],
                    backgroundColor: el().recessed,
                    borderWidth: border.hair,
                    borderColor: c().border,
                  }}
                >
                  <NextText variant="caption" tone="muted">
                    {uiText("dataOrRunIt")}
                  </NextText>
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: space[8],
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="ink"
                      mono
                      weight={weight.medium}
                      style={{ flex: 1 }}
                    >
                      {dlg().command}
                    </NextText>
                    <SetButton
                      label={
                        commandCopied() ? uiText("copied") : uiText("copy")
                      }
                      icon={commandCopied() ? "check" : "copy"}
                      tone="quiet"
                      onPress={() => void copyCli()}
                    />
                  </View>
                </View>

                <If when={maintainError()}>
                  {(err) => <SetStatusBanner tone="red" text={err()} />}
                </If>
              </View>
            </Modal>
          );
        }}
      </If>
    </View>
  );
}
