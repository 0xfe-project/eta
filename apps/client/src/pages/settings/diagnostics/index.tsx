import type { DiagnosticsStatus, ProblemGroup } from "@eta/client-contracts";
import type { ViewStyle } from "nsh";
import type { Layout } from "../../../components";
import type { Bundle } from "./bundle-dialog";
import { Clipboard, signal, View } from "nsh";
import { ActionItem, ActionMenu, grow, Header } from "../../../components";
import { ElementPicking } from "../../../components/element-picker";
import { EmptyState } from "../../../components/empty-state";
import { showToast } from "../../../components/toast";
import { control, icon } from "../../../components/tokens";
import { uiText, useText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { logProblem, problemText } from "../../../services/problem-text";
import { ConfirmDialog, Tabs } from "../../../ui";
import { createFileSaver, savedNotice } from "../../chat/artifacts/file";
import { namedDownloadDir } from "../../chat/artifacts/system-downloads";
import {
  hasSaveDialog,
  revealSaved,
  saveWithDialog,
} from "../../chat/artifacts/system-save";
import { emptyStyle, SectionHeader } from "../section";
import { BundleDialog } from "./bundle-dialog";
import { DataPage } from "./data";
import { ExportPage } from "./export";
import { LogsPage, useLogs } from "./logs";
import { OverviewPage } from "./overview";
import { RunsPage, RunTimeline, useRuns } from "./runs";

type Tab = "overview" | "runs" | "logs" | "data" | "telemetry";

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
          <SectionHeader title={text("diagnostics")} phone={phone()}>
            <PanelMenu tall={phone()} />
          </SectionHeader>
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
  const clearBusy = signal(false);
  const clearProblem = signal("");
  /** Counts what was cleared here: the host's newest ids stay as they were. */
  const cleared = signal(0);
  const phone = () => props.layout === "phone";
  const tall = () => props.layout !== "desktop";
  const status = () => host.section<DiagnosticsStatus>("diagnostics", "status");
  const logs = useLogs(() => status()?.lastLogId, cleared);
  const files = createFileSaver();
  const runs = useRuns(() => status()?.lastSpanId, cleared);

  async function copyReport() {
    try {
      const report = await host.call<{ text: string }>(
        "diagnostics",
        "report",
        {},
      );
      await Clipboard.writeText(report.text);
      showToast({ title: uiText("diagnosticsReportCopied") });
    } catch (error) {
      logProblem(error);
      showToast({ title: problemText(error), tone: "red" });
    }
  }
  /** A host that lets the user pick what goes in asks; an older one makes its one bundle. */
  function exportBundle() {
    if (
      host.can("diagnostics.bundleSessions") &&
      host.can("diagnostics.bundleSize")
    )
      bundling.set(true);
    else
      void host
        .call<Bundle>("diagnostics", "bundle", {})
        .then(saveBundle, (error: unknown) => {
          logProblem(error);
          showToast({ title: problemText(error), tone: "red" });
        });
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
  async function clear() {
    if (clearBusy()) return;
    clearBusy.set(true);
    clearProblem.set("");
    try {
      await host.call("diagnostics", "clear", {});
      clearing.set(false);
      logs.showAll();
      cleared.update((count) => count + 1);
    } catch (error) {
      logProblem(error);
      clearProblem.set(problemText(error));
    } finally {
      clearBusy.set(false);
    }
  }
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
          <PanelMenu
            tall={tall()}
            onReport={() => void copyReport()}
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
            { value: "telemetry", label: uiText("diagnosticsTelemetry") },
          ]}
          value={tab()}
          stretch={phone()}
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
            onBundle={host.can("diagnostics.bundle") ? exportBundle : undefined}
            onReport={() => void copyReport()}
          />
        </If>
        <View style={shownIf(tab() === "logs")}>
          <LogsPage
            logs={logs}
            status={status()}
            phone={phone()}
            onRun={(traceId) => run.set(traceId)}
            onClear={() => {
              clearProblem.set("");
              clearing.set(true);
            }}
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
          busy={clearBusy()}
          error={clearProblem() || undefined}
          onConfirm={() => void clear()}
          onClose={() => clearing.set(false)}
        />
      </If>
    </View>
  );
}

/** The panel's own actions: what to send the eta team, and the element picker. */
function PanelMenu(props: {
  tall: boolean;
  onReport?: () => void;
  onBundle?: () => void;
}) {
  const picker = ElementPicking();
  return (
    <ActionMenu
      label={uiText("diagnosticsMenu")}
      triggerStyle={{
        minWidth: props.tall ? control.md : control.sm,
        height: props.tall ? control.md : control.sm,
        paddingHorizontal: 0,
      }}
    >
      <If when={props.onReport}>
        {(report) => (
          <ActionItem
            label={uiText("diagnosticsCopyReport")}
            onSelect={() => report()()}
          />
        )}
      </If>
      <If when={props.onBundle}>
        {(bundle) => (
          <ActionItem
            label={uiText("diagnosticsBundle")}
            onSelect={() => bundle()()}
          />
        )}
      </If>
      <If when={picker}>
        {(setting) => (
          <ActionItem
            label={uiText("elementPicker")}
            checked={setting().enabled()}
            onSelect={() => {
              const on = !setting().enabled();
              setting().set(on);
              if (on)
                showToast({
                  title: uiText("elementPicker"),
                  body: uiText("elementPickerHint", { keys: setting().keys }),
                });
            }}
          />
        )}
      </If>
    </ActionMenu>
  );
}
