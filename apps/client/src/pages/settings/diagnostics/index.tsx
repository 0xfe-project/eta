import type { DiagnosticsStatus, ProblemGroup } from "@eta/client-contracts";
import type { ViewStyle } from "nsh";
import type { Layout } from "../../../components";
import type { Bundle } from "./bundle-dialog";
import { signal, View } from "nsh";
import { diagnosticsApi } from "../../../api/domains/diagnostics";
import { queryErrorText } from "../../../api/eta-query";
import { useSubmit } from "../../../api/use-submit";
import { createFileSaver } from "../../../app/artifact-file-saver";
import { ActionItem, ActionMenu, grow, Header } from "../../../components";
import { EmptyState } from "../../../components/empty-state";
import { showToast } from "../../../components/toast";
import { control, icon } from "../../../components/tokens";
import { uiText, useText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { logProblem, problemText } from "../../../services/problem-text";
import { savedNotice } from "../../../shared/artifact-preview";
import {
  hasSaveDialog,
  revealSaved,
  saveWithDialog,
} from "../../../shared/system-save";
import { ConfirmDialog, Tabs } from "../../../ui";
import { namedDownloadDir } from "../../chat/artifacts/system-downloads";
import { emptyStyle, SectionHeader } from "../section";
import { BundleDialog } from "./bundle-dialog";
import { DataPage } from "./data";
import { ExportPage } from "./export";
import { LogsPage, useLogs } from "./logs";
import { OverviewPage } from "./overview";
import { RunsPage, RunTimeline, useRuns } from "./runs";
import { ElementPickerRow, ToolsPage } from "./tools";

type Tab = "overview" | "runs" | "logs" | "data" | "tools" | "telemetry";

/** A page that keeps what it shows while another is in its place. */
const shownIf = (shown: boolean): ViewStyle => ({
  ...grow,
  flexDirection: "column",
  display: shown ? "flex" : "none",
});

/** Settings › Logs & debugging. */
export function DiagnosticsSettings(props: {
  layout: Layout;
  onBack: () => void;
}) {
  const host = useHost();
  const text = useText();
  const phone = () => props.layout === "phone";
  const supported = () => host.can("diagnostics.logs");
  follow(() => (supported() ? "diagnostics" : undefined));
  return (
    <If
      when={supported()}
      else={
        <>
          <If when={phone()}>
            <Header
              title={text("settings")}
              layout="phone"
              onBack={props.onBack}
              backIconSize={icon.md}
            />
          </If>
          <SectionHeader title={text("diagnostics")} phone={phone()} />
          <ElementPickerRow />
          <EmptyState
            size="page"
            width="narrow"
            style={emptyStyle}
            status={host.state().ops.length ? "error" : "loading"}
            loading={uiText("loadingEllipsis")}
            error={{
              art: "terminal",
              tone: "quiet",
              title: uiText("diagnosticsUnsupported"),
              description: uiText("diagnosticsUnsupportedHint"),
            }}
            empty={{ title: uiText("diagnosticsUnsupported") }}
          />
        </>
      }
    >
      <Diagnostics layout={props.layout} onBack={props.onBack} />
    </If>
  );
}

function Diagnostics(props: { layout: Layout; onBack: () => void }) {
  const host = useHost();
  const text = useText();
  const tab = signal<Tab>("overview");
  /** The run whose timeline is open, over whichever list it was opened from. */
  const run = signal<string | undefined>(undefined);
  const clearing = signal(false);
  const bundling = signal(false);
  /** Counts what was cleared here: the host's newest ids stay as they were. */
  const cleared = signal(0);
  const phone = () => props.layout === "phone";
  const tall = () => props.layout !== "desktop";
  const status = () => host.section<DiagnosticsStatus>("diagnostics", "status");
  const logs = useLogs(() => status()?.lastLogId, cleared);
  const files = createFileSaver();
  const runs = useRuns(() => status()?.lastSpanId, cleared);

  const reporting = useSubmit(diagnosticsApi.mutations.copyReport, {
    errorPolicy: "inline",
    lock: "open",
  });
  const bundleNow = useSubmit(diagnosticsApi.mutations.bundle, {
    errorPolicy: "inline",
    lock: "open",
  });
  const clear = useSubmit(diagnosticsApi.mutations.clear, {
    errorPolicy: "inline",
  });
  const toastProblem = (error: unknown) =>
    void showToast({ title: problemText(error), tone: "red" });
  const copyReport = () =>
    void reporting.run(undefined, {
      onSuccess: () =>
        void showToast({ title: uiText("diagnosticsReportCopied") }),
      onError: toastProblem,
    });
  /** A host that lets the user pick what goes in asks; an older one makes its one bundle. */
  function exportBundle() {
    if (
      host.can("diagnostics.bundleSessions") &&
      host.can("diagnostics.bundleSize")
    )
      bundling.set(true);
    else
      void bundleNow.run(
        {},
        {
          onSuccess: (bundle) => void saveBundle(bundle),
          onError: toastProblem,
        },
      );
  }
  async function saveBundle(bundle: Bundle) {
    try {
      // A desktop asks where, starting in Downloads; elsewhere the share sheet asks.
      if (await hasSaveDialog()) {
        const path = await saveWithDialog(bundle.name, bundle.text, {
          directory: (await namedDownloadDir()) ?? undefined,
          filters: [{ name: "JSON", extensions: ["json"] }],
        });
        if (path === null) return;
        bundling.set(false);
        showToast({
          title: uiText("diagnosticsBundleSaved"),
          body: path,
          action: {
            label: uiText("diagnosticsRevealSaved"),
            onPress: () => void revealSaved(path).catch(logProblem),
          },
        });
        return;
      }
      const saved = await files.save(
        new TextEncoder().encode(bundle.text),
        bundle.name,
        "application/json",
      );
      bundling.set(false);
      const notice = savedNotice(saved);
      if (notice !== undefined)
        showToast({ title: notice.title, body: notice.detail });
    } catch (error) {
      logProblem(error);
      showToast({ title: problemText(error), tone: "red" });
    }
  }
  const confirmClear = () =>
    void clear.run(
      {},
      {
        onSuccess: () => {
          clearing.set(false);
          logs.showAll();
          cleared.update((count) => count + 1);
        },
      },
    );
  const clearProblem = () => queryErrorText(clear.error());
  function narrow(problem: ProblemGroup) {
    logs.narrow(problem);
    tab.set("logs");
  }

  return (
    <View style={grow}>
      {/* The lists stay made under an open run, so closing it finds them as they were. */}
      <View style={shownIf(!run())}>
        <If when={phone()}>
          <Header
            title={text("settings")}
            layout="phone"
            onBack={props.onBack}
            backIconSize={icon.md}
          />
        </If>
        <SectionHeader
          title={text("diagnostics")}
          description={host.address()?.origin.replace(/^https?:\/\//, "")}
          phone={tall()}
        >
          <ExportMenu
            tall={tall()}
            onReport={copyReport}
            onBundle={host.can("diagnostics.bundle") ? exportBundle : undefined}
          />
        </SectionHeader>
        <Tabs<Tab>
          options={[
            { value: "overview", label: uiText("diagnosticsOverview") },
            { value: "runs", label: uiText("diagnosticsRuns") },
            { value: "logs", label: uiText("diagnosticsLogs") },
            ...(host.can("data.backupNow")
              ? [{ value: "data" as const, label: uiText("diagnosticsData") }]
              : []),
            { value: "tools", label: uiText("diagnosticsTools") },
            { value: "telemetry", label: uiText("diagnosticsTelemetry") },
          ]}
          value={tab()}
          stretch={phone() && "byLabel"}
          onChange={(next) => tab.set(next)}
        />
        <If when={tab() === "overview"}>
          <OverviewPage
            status={status()}
            runs={runs.items() ?? []}
            moved={() => status()?.lastLogId}
            cleared={cleared}
            phone={phone()}
            onOpen={(next) => tab.set(next)}
            onProblem={narrow}
            onRun={(traceId) => run.set(traceId)}
          />
        </If>
        <View style={shownIf(tab() === "logs")}>
          <LogsPage
            logs={logs}
            status={status()}
            phone={phone()}
            onRun={(traceId) => run.set(traceId)}
          />
        </View>
        <View style={shownIf(tab() === "runs")}>
          <RunsPage
            runs={runs}
            phone={phone()}
            onRun={(traceId) => run.set(traceId)}
          />
        </View>
        <If when={tab() === "telemetry"}>
          <ExportPage phone={phone()} status={status()} />
        </If>
        <If when={tab() === "data"}>
          <DataPage phone={phone()} />
        </If>
        <If when={tab() === "tools"}>
          <ToolsPage
            status={status()}
            phone={phone()}
            onClear={() => {
              clear.clearError();
              clearing.set(true);
            }}
          />
        </If>
      </View>
      <If when={run()}>
        {(traceId) => (
          <RunTimeline
            traceId={traceId()}
            onLogs={(id) => {
              logs.narrowRun(id);
              run.set(undefined);
              tab.set("logs");
            }}
            moved={() => status()?.lastSpanId}
            phone={phone()}
            tall={tall()}
            onClose={() => run.set(undefined)}
          />
        )}
      </If>
      {/* Where a bundle being saved shows its transfer. */}
      {files.writer()}
      <If when={bundling()}>
        <BundleDialog
          phone={phone()}
          onSave={(bundle) => void saveBundle(bundle)}
          onClose={() => bundling.set(false)}
        />
      </If>
      <If when={clearing()}>
        <ConfirmDialog
          title={uiText("diagnosticsClearTitle")}
          description={uiText("diagnosticsClearBody")}
          confirmLabel={uiText("diagnosticsClearConfirm")}
          tone="danger"
          phone={phone()}
          busy={clear.pending()}
          error={clearProblem()}
          onConfirm={confirmClear}
          onClose={() => clearing.set(false)}
        />
      </If>
    </View>
  );
}

/** What to send the eta team: the bundle, and the report to paste into a message. */
function ExportMenu(props: {
  tall: boolean;
  onReport: () => void;
  onBundle?: () => void;
}) {
  return (
    <ActionMenu
      label={uiText("diagnosticsExport")}
      value={uiText("diagnosticsExport")}
      triggerStyle={{ height: props.tall ? control.md : control.sm }}
    >
      <If when={props.onBundle}>
        {(bundle) => (
          <ActionItem
            label={uiText("diagnosticsBundle")}
            onSelect={() => bundle()()}
          />
        )}
      </If>
      <ActionItem
        label={uiText("diagnosticsCopyReport")}
        onSelect={props.onReport}
      />
    </ActionMenu>
  );
}
