import type {
  BackupView,
  DataBackups,
  DatabaseCheck,
  DiagnosticsStatus,
  ProblemGroup,
  RunTrace,
} from "@eta/client-contracts";
import type { Reading } from "../../../shared/diagnostics-feed";
import type { DiagnosticsTabId } from "../../../shared/settings-sections";
import type { useNextRuns } from "./diagnostics-runs";
import { View } from "nsh";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import {
  duration,
  lasted,
  levelName,
  levelTone,
  runTitle,
  stamp,
  when,
} from "../../../shared/diagnostics-format";
import { formatFileSize } from "../../../shared/file-format";
import { space } from "../../../shared/tokens";
import { NextEmptyState, NextText } from "../../ui";
import {
  SetPill,
  SetRow,
  SetSection,
  SetStatusBanner,
} from "./settings-primitives";

const DAY_MS = 24 * 60 * 60 * 1000;
const STALE_BACKUP_MS = 3 * DAY_MS;
const STALE_CHECK_MS = 7 * DAY_MS;
const MAX_FAILED_RUNS = 3;

interface AttentionItem {
  id: string;
  tone: "red" | "warning";
  title: string;
  detail?: string;
  tab: DiagnosticsTabId;
}

function damagedCount(backups: readonly BackupView[]): number {
  return backups.filter((b) => b.check !== null && b.check !== "ok").length;
}

/**
 * Diagnostics Overview tab surfacing host runtime, health warnings, top problem groups, and recent failed runs.
 */
export function OverviewTab(props: {
  status: () => DiagnosticsStatus | undefined;
  dataBackups: () => DataBackups | undefined;
  dataCheck: () => DatabaseCheck | undefined;
  problems: Reading<ProblemGroup[]>;
  runs: ReturnType<typeof useNextRuns>;
  onOpenTab: (tab: DiagnosticsTabId) => void;
  onOpenProblem: (problem: ProblemGroup) => void;
  onOpenRun: (traceId: string) => void;
}) {
  const host = useHost();

  const attention = (): AttentionItem[] => {
    const items: AttentionItem[] = [];
    const st = props.status();
    const check = props.dataCheck();
    const backups = props.dataBackups();
    const now = Date.now();

    if (check?.ahead && check.ahead.length > 0) {
      items.push({
        id: "db-ahead",
        tone: "red",
        title: uiText("overviewDatabaseAhead"),
        detail: uiText("overviewDatabaseAheadDetail", {
          count: String(check.ahead.length),
          last: check.ahead.at(-1) ?? "",
        }),
        tab: "data",
      });
    } else if (check && check.at === null) {
      items.push({
        id: "db-never-checked",
        tone: "warning",
        title: uiText("overviewNeverChecked"),
        tab: "data",
      });
    } else if (
      check?.at !== null &&
      check?.at !== undefined &&
      now - check.at > STALE_CHECK_MS
    ) {
      items.push({
        id: "db-check-old",
        tone: "warning",
        title: uiText("overviewCheckOld", { at: when(check.at) }),
        tab: "data",
      });
    }

    if (backups?.failed) {
      items.push({
        id: "backup-failed",
        tone: "red",
        title: uiText("overviewBackupFailed", { at: when(backups.failed.at) }),
        detail: backups.failed.message,
        tab: "data",
      });
    }
    if (backups?.copyFailed) {
      items.push({
        id: "copy-failed",
        tone: "warning",
        title: uiText("overviewCopyFailed", {
          at: when(backups.copyFailed.at),
        }),
        detail: backups.copyFailed.message,
        tab: "data",
      });
    }
    if (backups && backups.backups.length === 0) {
      items.push({
        id: "no-backups",
        tone: "warning",
        title: uiText("overviewNoBackups"),
        tab: "data",
      });
    } else if (
      backups &&
      backups.backups[0] &&
      now - backups.backups[0].at > STALE_BACKUP_MS
    ) {
      items.push({
        id: "backup-old",
        tone: "warning",
        title: uiText("overviewBackupOld", {
          at: when(backups.backups[0].at),
        }),
        tab: "data",
      });
    }
    if (backups) {
      const damaged = damagedCount(backups.backups);
      if (damaged > 0) {
        items.push({
          id: "backups-damaged",
          tone: "red",
          title: uiText("overviewBackupsDamaged", { count: String(damaged) }),
          tab: "data",
        });
      }
    }

    if (st?.host?.previous?.kind === "unclean") {
      items.push({
        id: "unclean-shutdown",
        tone: "warning",
        title: st.host.previous.at
          ? uiText("overviewUnclean", { at: when(st.host.previous.at) })
          : uiText("overviewUncleanUnknown"),
        tab: "logs",
      });
    }

    if (st?.export.error) {
      items.push({
        id: "export-failing",
        tone: "warning",
        title: uiText("overviewExportFailing", { error: st.export.error }),
        tab: "telemetry",
      });
    }

    return items;
  };

  const failedRuns = (): RunTrace[] =>
    props.runs
      .items()
      .filter((r) => r.status === "failed")
      .slice(0, MAX_FAILED_RUNS);

  return (
    <View testID="next-diagnostics-tab-overview" style={{ gap: space[20] }}>
      <If when={props.status()?.host}>
        {(h) => (
          <SetSection
            searchRowId="diagnostics-overview"
            title={
              host.address()?.local
                ? uiText("overviewHostLocal")
                : uiText("overviewHostRemote")
            }
          >
            <SetRow
              title={uiText("overviewHostRun", {
                version: h().version,
                for: lasted(Math.max(0, Date.now() - h().startedAt)),
              })}
              description={
                h().previous?.kind === "stopped" && h().previous?.at
                  ? uiText("overviewStopped", { at: when(h().previous!.at!) })
                  : undefined
              }
              trailing={
                <If when={props.status()}>
                  {(st) => (
                    <NextText variant="caption" tone="muted" mono>
                      {formatFileSize(st().bytes)}
                    </NextText>
                  )}
                </If>
              }
            />
          </SetSection>
        )}
      </If>

      <SetSection title={uiText("overviewAttention")}>
        <If
          when={attention().length > 0}
          else={
            <View style={{ padding: space[12] }}>
              <SetStatusBanner tone="green" text={uiText("overviewAllGood")} />
            </View>
          }
        >
          <Each of={attention()} key={(item) => item.id}>
            {(item, idx) => (
              <SetRow
                divider={idx() > 0}
                title={item().title}
                titleBadge={
                  <SetPill
                    label={uiText(
                      item().tab === "data"
                        ? "diagnosticsData"
                        : item().tab === "telemetry"
                          ? "diagnosticsTelemetry"
                          : "diagnosticsLogs",
                    )}
                    tone={item().tone === "red" ? "red" : "warning"}
                  />
                }
                description={item().detail}
                onPress={() => props.onOpenTab(item().tab)}
              />
            )}
          </Each>
        </If>
      </SetSection>

      <SetSection title={uiText("diagnosticsProblems")}>
        <If
          when={(props.problems.value()?.length ?? 0) > 0}
          else={
            <View style={{ padding: space[16] }}>
              <NextEmptyState
                status={props.problems.status()}
                loading={uiText("diagnosticsLoadingProblems")}
                error={{
                  title: uiText("diagnosticsProblemsDidNotLoad"),
                  retry: () => props.problems.retry(),
                  retrying: props.problems.retrying(),
                }}
                empty={{ title: uiText("diagnosticsNoProblems") }}
              />
            </View>
          }
        >
          <Each of={props.problems.value() ?? []} key={(p) => p.fingerprint}>
            {(problem, idx) => {
              const problemTone = () => {
                const t = levelTone(problem().level);
                return t === "strong" ? ("muted" as const) : t;
              };
              return (
                <SetRow
                  divider={idx() > 0}
                  testID={`next-diagnostics-problem-${problem().fingerprint}`}
                  title={problem().message}
                  titleBadge={
                    <SetPill
                      label={levelName(problem().level)}
                      tone={problemTone()}
                    />
                  }
                  description={`${problem().source} · ${problem().count === 1 ? uiText("diagnosticsOnce") : uiText("diagnosticsTimes", { count: String(problem().count) })} · ${uiText("diagnosticsLastSeen", { at: stamp(problem().lastAt) })}`}
                  onPress={() => props.onOpenProblem(problem())}
                />
              );
            }}
          </Each>
        </If>
      </SetSection>

      <If when={failedRuns().length > 0}>
        <SetSection title={uiText("overviewFailedRuns")}>
          <Each of={failedRuns()} key={(r) => String(r.id)}>
            {(run, idx) => (
              <SetRow
                divider={idx() > 0}
                title={runTitle(
                  run().agentId ?? undefined,
                  run().sessionId,
                  run().title,
                )}
                titleBadge={
                  <SetPill label={uiText("diagnosticsRunFailed")} tone="red" />
                }
                description={`${stamp(run().startedAt)} · ${duration(Math.max(0, run().endedAt - run().startedAt))}`}
                onPress={() => props.onOpenRun(run().traceId)}
              />
            )}
          </Each>
        </SetSection>
      </If>
    </View>
  );
}
