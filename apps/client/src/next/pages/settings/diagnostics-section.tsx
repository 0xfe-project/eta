import type {
  BackupSettings,
  DataBackups,
  DatabaseCheck,
  DiagnosticsSettings,
  DiagnosticsStatus,
  ProblemGroup,
} from "@eta/client-contracts";
import type { DiagnosticsTabId } from "../../../shared/settings-sections";
import type { LogFilter } from "./diagnostics-logs";
import { cleanup, signal, View } from "nsh";
import { diagnosticsApi } from "../../../api/domains/diagnostics";
import { useSubmit } from "../../../api/use-submit";
import { formatLocale, uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { createReading } from "../../../shared/diagnostics-feed";
import { row } from "../../../shared/theme";
import { space } from "../../../shared/tokens";
import { SegControl } from "../../ui";
import { NextBundleModal } from "./diagnostics-bundle";
import { DataTab } from "./diagnostics-data";
import { LogsTab, useNextLogs } from "./diagnostics-logs";
import { OverviewTab } from "./diagnostics-overview";
import { NextRunTimeline, RunsTab, useNextRuns } from "./diagnostics-runs";
import { TelemetryTab } from "./diagnostics-telemetry";
import { ToolsTab } from "./diagnostics-tools";
import { SetButton, SetPill, SetStatusBanner } from "./settings-primitives";

const COPY_FEEDBACK_MS = 1800;

function formatErrorPillLabel(errors: number, zh: boolean): string {
  if (zh) return `${errors} 个错误`;
  return errors === 1 ? "1 error" : `${errors} errors`;
}

/**
 * Full 6-tab live Next Diagnostics workbench with Trace waterfall, Data maintenance, Bundle export, and OTel settings.
 */
export function DiagnosticsSection(props: {
  activeTab?: DiagnosticsTabId;
  onTabChange?: (tab: DiagnosticsTabId) => void;
}) {
  const host = useHost();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");

  const supported = () => host.can("diagnostics.logs");
  follow(() => (supported() ? "diagnostics" : undefined));
  follow(() => (host.can("data.check") ? "data" : undefined));

  const localTab = signal<DiagnosticsTabId>("overview");
  const activeTab = () => props.activeTab ?? localTab();
  const setActiveTab = (tab: DiagnosticsTabId) => {
    if (props.onTabChange) props.onTabChange(tab);
    else localTab.set(tab);
  };

  const revision = signal(0);
  const logFilter = signal<LogFilter>({});
  const openTraceId = signal<string | undefined>(undefined);
  const bundleOpen = signal(false);
  const reportCopied = signal(false);

  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(copyTimer));

  const status = () => host.section<DiagnosticsStatus>("diagnostics", "status");
  const settings = () =>
    host.section<DiagnosticsSettings>("diagnostics", "settings");
  const dataBackups = () => host.section<DataBackups>("data", "backups");
  const dataCheck = () => host.section<DatabaseCheck>("data", "check");
  const dataSettings = () => host.section<BackupSettings>("data", "settings");

  const problems = createReading<ProblemGroup[]>({
    key: () =>
      `problems:${supported() && host.can("diagnostics.problems") ? "yes" : "no"}:${revision()}`,
    moved: () => [status()?.lastLogId, revision()],
    read: () =>
      supported() && host.can("diagnostics.problems")
        ? host.call<ProblemGroup[]>("diagnostics", "problems", {})
        : Promise.resolve([]),
  });

  const logs = useNextLogs(logFilter, revision, () => status()?.lastLogId);
  const runs = useNextRuns(revision, () => status()?.lastSpanId);

  const openRunTimeline = (traceId: string) => openTraceId.set(traceId);
  const openProblemInLogs = (problem: ProblemGroup) => {
    logFilter.set({ fingerprint: problem.fingerprint });
    setActiveTab("logs");
  };
  const openRunLogs = (traceId: string) => {
    logFilter.set({ traceId });
    setActiveTab("logs");
  };

  const reporting = useSubmit(diagnosticsApi.mutations.copyReport, {
    errorPolicy: "inline",
  });
  const copyReport = () =>
    void reporting.run(undefined, {
      onSuccess: () => {
        reportCopied.set(true);
        clearTimeout(copyTimer);
        copyTimer = setTimeout(() => reportCopied.set(false), COPY_FEEDBACK_MS);
      },
    });

  const tabOptions = (): { value: DiagnosticsTabId; label: string }[] => [
    { value: "overview", label: uiText("diagnosticsOverview") },
    { value: "runs", label: uiText("diagnosticsRuns") },
    { value: "logs", label: uiText("diagnosticsLogs") },
    { value: "data", label: uiText("diagnosticsData") },
    { value: "tools", label: uiText("diagnosticsTools") },
    { value: "telemetry", label: uiText("diagnosticsTelemetry") },
  ];

  const errorCount = () => status()?.errors ?? 0;

  return (
    <View testID="next-settings-diagnostics" style={{ gap: space[16] }}>
      {/* Header status pill & quick actions */}
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          alignItems: "center",
          gap: space[12],
          flexWrap: "wrap",
        }}
      >
        <View style={{ ...row, gap: space[8], alignItems: "center" }}>
          <SetPill
            testID="next-diagnostics-error-pill"
            label={formatErrorPillLabel(errorCount(), lang() === "zh")}
            tone={errorCount() > 0 ? "red" : "green"}
            mono
          />
        </View>

        <View
          style={{
            ...row,
            gap: space[8],
            flexWrap: "wrap",
            flexShrink: 1,
            minWidth: 0,
          }}
        >
          <If when={supported() && host.can("diagnostics.report")}>
            <SetButton
              testID="next-diagnostics-copy-report-btn"
              label={
                reportCopied()
                  ? uiText("diagnosticsReportCopied")
                  : uiText("diagnosticsCopyReport")
              }
              icon={reportCopied() ? "check" : "copy"}
              busy={reporting.pending()}
              onPress={copyReport}
            />
          </If>
          <If when={supported() && host.can("diagnostics.bundle")}>
            <SetButton
              testID="next-diagnostics-export-bundle-btn"
              label={uiText("diagnosticsBundle")}
              icon="download"
              onPress={() => bundleOpen.set(true)}
            />
          </If>
        </View>
      </View>

      {/* 6-tab bar */}
      <SegControl
        testID="next-diagnostics-tabs"
        options={tabOptions()}
        value={activeTab()}
        onChange={setActiveTab}
        style={{ flexWrap: "wrap" }}
      />

      <If
        when={!supported() && activeTab() !== "data" && activeTab() !== "tools"}
      >
        <SetStatusBanner
          tone="warning"
          text={uiText("diagnosticsUnsupported")}
          detail={uiText("diagnosticsUnsupportedHint")}
        />
      </If>

      <If when={activeTab() === "overview"}>
        <OverviewTab
          status={status}
          dataBackups={dataBackups}
          dataCheck={dataCheck}
          problems={problems}
          runs={runs}
          onOpenTab={setActiveTab}
          onOpenProblem={openProblemInLogs}
          onOpenRun={openRunTimeline}
        />
      </If>

      <If when={activeTab() === "runs"}>
        <RunsTab runs={runs} onOpenRun={openRunTimeline} />
      </If>

      <If when={activeTab() === "logs"}>
        <LogsTab
          filter={logFilter}
          onFilter={logFilter.set}
          logs={logs}
          status={status}
          revision={revision}
          onOpenRun={openRunTimeline}
        />
      </If>

      <If when={activeTab() === "data"}>
        <DataTab
          backups={dataBackups}
          check={dataCheck}
          settings={dataSettings}
        />
      </If>

      <If when={activeTab() === "tools"}>
        <ToolsTab onCleared={() => revision.update((r) => r + 1)} />
      </If>

      <If when={activeTab() === "telemetry"}>
        <TelemetryTab settings={settings} status={status} />
      </If>

      <If when={openTraceId()}>
        {(traceId) => (
          <NextRunTimeline
            traceId={traceId()}
            onClose={() => openTraceId.set(undefined)}
            onOpenLogs={openRunLogs}
          />
        )}
      </If>

      <If when={bundleOpen()}>
        <NextBundleModal onClose={() => bundleOpen.set(false)} />
      </If>
    </View>
  );
}
