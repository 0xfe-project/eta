import type {
  DiagnosticsSettings,
  DiagnosticsStatus,
  ExportSettings,
  ExportTest,
} from "@eta/client-contracts";
import { effect, signal, untracked, View } from "nsh";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  leavesOrigin,
  settingProblem,
  stamp,
} from "../../../shared/diagnostics-format";
import { grow, row } from "../../../shared/theme";
import { space } from "../../../shared/tokens";
import { NextText } from "../../ui";
import {
  SetButton,
  SetFormField,
  SetInput,
  SetRow,
  SetSection,
  SetStatusBanner,
  SetToggle,
} from "./settings-primitives";

const endpointInputMinWidth = 240;
const headerFieldMinWidth = 160;

/**
 * Diagnostics OpenTelemetry tab: OTLP collector endpoint, custom headers, connection test, and export toggles.
 */
export function TelemetryTab(props: {
  settings: () => DiagnosticsSettings | undefined;
  status: () => DiagnosticsStatus | undefined;
}) {
  const host = useHost();

  const endpoint = signal("");
  const savingEndpoint = signal(false);
  const endpointError = signal<string | undefined>(undefined);

  const headerName = signal("");
  const headerValue = signal("");
  const headerBusy = signal(false);
  const headerError = signal<string | undefined>(undefined);

  const toggling = signal(false);
  const toggleError = signal<string | undefined>(undefined);

  const testing = signal(false);
  const testResult = signal<ExportTest | undefined>(undefined);
  const testCallError = signal<string | undefined>(undefined);

  effect(() => {
    const saved = props.settings()?.export.endpoint ?? "";
    untracked(() => {
      if (!savingEndpoint()) endpoint.set(saved);
    });
  });

  const savedEndpoint = () => props.settings()?.export.endpoint ?? "";
  const exportConfig = (): ExportSettings =>
    props.settings()?.export ?? {
      enabled: false,
      endpoint: "",
      logs: true,
      traces: true,
    };

  const originWillChange = () => {
    const s = savedEndpoint().trim();
    const n = endpoint().trim();
    return Boolean(
      s &&
        n &&
        (props.settings()?.headers.length ?? 0) > 0 &&
        leavesOrigin(s, n),
    );
  };

  const saveEndpoint = async () => {
    savingEndpoint.set(true);
    endpointError.set(undefined);
    try {
      await host.call("diagnostics", "setExport", {
        endpoint: endpoint().trim(),
      });
    } catch (err) {
      endpointError.set(settingProblem(err) ?? problemText(err));
    } finally {
      savingEndpoint.set(false);
    }
  };

  const addHeader = async () => {
    const name = headerName().trim();
    if (!name) return;
    headerBusy.set(true);
    headerError.set(undefined);
    try {
      await host.call("diagnostics", "setHeader", {
        name,
        value: headerValue(),
      });
      headerName.set("");
      headerValue.set("");
    } catch (err) {
      headerError.set(settingProblem(err) ?? problemText(err));
    } finally {
      headerBusy.set(false);
    }
  };

  const removeHeader = async (name: string) => {
    headerBusy.set(true);
    headerError.set(undefined);
    try {
      await host.call("diagnostics", "setHeader", { name, value: null });
    } catch (err) {
      headerError.set(settingProblem(err) ?? problemText(err));
    } finally {
      headerBusy.set(false);
    }
  };

  const patchToggle = async (patch: Partial<ExportSettings>) => {
    toggling.set(true);
    toggleError.set(undefined);
    try {
      await host.call("diagnostics", "setExport", patch);
    } catch (err) {
      toggleError.set(settingProblem(err) ?? problemText(err));
    } finally {
      toggling.set(false);
    }
  };

  const runTest = async () => {
    testing.set(true);
    testResult.set(undefined);
    testCallError.set(undefined);
    try {
      const res = await host.call<ExportTest>("diagnostics", "testExport", {});
      testResult.set(res);
    } catch (err) {
      testCallError.set(problemText(err));
    } finally {
      testing.set(false);
    }
  };

  const expStatus = () => props.status()?.export;

  return (
    <View testID="next-diagnostics-tab-telemetry" style={{ gap: space[20] }}>
      <NextText variant="small" tone="mutedInk">
        {uiText("diagnosticsExportWhat")}
      </NextText>

      <SetSection
        searchRowId="diagnostics-telemetry"
        title={uiText("diagnosticsConnection")}
      >
        <View style={{ padding: space[16], gap: space[12] }}>
          <SetFormField
            label={uiText("diagnosticsEndpoint")}
            hint={uiText("diagnosticsEndpointHint")}
            error={endpointError()}
          >
            <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
              <View style={{ ...grow, minWidth: endpointInputMinWidth }}>
                <SetInput
                  testID="next-diagnostics-otel-endpoint"
                  label={uiText("diagnosticsEndpoint")}
                  value={endpoint()}
                  placeholder="http://localhost:4318"
                  mono
                  onChange={endpoint.set}
                />
              </View>
              <SetButton
                testID="next-diagnostics-otel-save"
                label={uiText("save")}
                tone="primary"
                busy={savingEndpoint()}
                disabled={endpoint().trim() === savedEndpoint()}
                onPress={() => void saveEndpoint()}
              />
            </View>
          </SetFormField>

          <If when={originWillChange()}>
            <SetStatusBanner
              tone="warning"
              text={uiText("diagnosticsEndpointDropsHeaders")}
            />
          </If>
        </View>

        <SetRow
          divider
          title={uiText("diagnosticsEnabled")}
          description={
            savedEndpoint() ? undefined : uiText("diagnosticsEnabledHint")
          }
          trailing={
            <SetToggle
              testID="next-diagnostics-otel-enabled"
              label={uiText("diagnosticsEnabled")}
              checked={exportConfig().enabled}
              disabled={!savedEndpoint() || toggling()}
              onChange={(enabled) => void patchToggle({ enabled })}
            />
          }
        />

        <SetRow
          divider
          title={uiText("diagnosticsTest")}
          description={uiText("diagnosticsTestHint")}
          trailing={
            <SetButton
              testID="next-diagnostics-otel-test"
              label={uiText("diagnosticsTest")}
              busy={testing()}
              disabled={!savedEndpoint()}
              onPress={() => void runTest()}
            />
          }
        />

        <If when={testResult() || testCallError()}>
          <View
            style={{ paddingHorizontal: space[16], paddingBottom: space[12] }}
          >
            <If when={testCallError()}>
              {(err) => <SetStatusBanner tone="red" text={err()} />}
            </If>
            <If when={testResult()}>
              {(res) => (
                <SetStatusBanner
                  tone={res().ok ? "green" : "red"}
                  text={
                    res().ok
                      ? uiText("diagnosticsTestOk")
                      : (res() as { ok: false; error: string }).error
                  }
                />
              )}
            </If>
          </View>
        </If>
      </SetSection>

      <SetSection title={uiText("diagnosticsHeaders")}>
        <View style={{ padding: space[16], gap: space[12] }}>
          <NextText variant="caption" tone="muted">
            {uiText("diagnosticsHeadersHint")}
          </NextText>
          <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
            <View style={{ ...grow, minWidth: headerFieldMinWidth }}>
              <SetInput
                label={uiText("diagnosticsHeaderNameField")}
                value={headerName()}
                placeholder={uiText("diagnosticsHeaderNameField")}
                mono
                onChange={headerName.set}
              />
            </View>
            <View style={{ ...grow, minWidth: headerFieldMinWidth }}>
              <SetInput
                label={uiText("diagnosticsHeaderValueField")}
                value={headerValue()}
                placeholder={uiText("diagnosticsHeaderValueField")}
                mono
                masked
                onChange={headerValue.set}
              />
            </View>
            <SetButton
              label={uiText("diagnosticsHeaderAdd")}
              icon="plus"
              busy={headerBusy()}
              disabled={!headerName().trim()}
              onPress={() => void addHeader()}
            />
          </View>

          <If when={headerError()}>
            {(err) => <SetStatusBanner tone="red" text={err()} />}
          </If>
        </View>

        <Each of={props.settings()?.headers ?? []} key={(h) => h}>
          {(name) => (
            <SetRow
              divider
              title={name()}
              descriptionMono
              trailing={
                <SetButton
                  label={uiText("diagnosticsHeaderRemove", { name: name() })}
                  icon="close"
                  tone="quiet"
                  disabled={headerBusy()}
                  onPress={() => void removeHeader(name())}
                />
              }
            />
          )}
        </Each>
      </SetSection>

      <SetSection title={uiText("diagnosticsWhatToSend")}>
        <SetRow
          title={uiText("diagnosticsLogs")}
          trailing={
            <SetToggle
              label={uiText("diagnosticsLogs")}
              checked={exportConfig().logs}
              disabled={toggling()}
              onChange={(logs) => void patchToggle({ logs })}
            />
          }
        />
        <SetRow
          divider
          title={uiText("diagnosticsRuns")}
          trailing={
            <SetToggle
              label={uiText("diagnosticsRuns")}
              checked={exportConfig().traces}
              disabled={toggling()}
              onChange={(traces) => void patchToggle({ traces })}
            />
          }
        />
        <If when={toggleError()}>
          {(err) => (
            <View style={{ padding: space[12] }}>
              <SetStatusBanner tone="red" text={err()} />
            </View>
          )}
        </If>
      </SetSection>

      <SetSection title={uiText("diagnosticsStatus")}>
        <SetRow
          title={uiText("diagnosticsSentAt")}
          trailing={
            <NextText variant="small" tone="mutedInk" mono>
              {expStatus()?.sentAt
                ? stamp(expStatus()!.sentAt!)
                : uiText("diagnosticsNeverSent")}
            </NextText>
          }
        />
        <SetRow
          divider
          title={uiText("diagnosticsPending")}
          trailing={
            <NextText variant="small" tone="mutedInk" mono>
              {String(expStatus()?.pending ?? 0)}
            </NextText>
          }
        />
        <If when={expStatus()?.error}>
          {(err) => (
            <SetRow
              divider
              title={uiText("diagnosticsExportError")}
              description={err()}
              descriptionMono
            />
          )}
        </If>
      </SetSection>
    </View>
  );
}
