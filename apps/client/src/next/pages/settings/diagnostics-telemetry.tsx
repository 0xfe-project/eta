import type {
  DiagnosticsSettings,
  DiagnosticsStatus,
  ExportSettings,
  ExportTest,
} from "@eta/client-contracts";
import { effect, signal, untracked, View } from "nsh";
import { diagnosticsApi } from "../../../api/domains/diagnostics";
import { queryErrorText } from "../../../api/eta-query";
import { useSubmit } from "../../../api/use-submit";
import { uiText } from "../../../i18n";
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
  const inline = { errorPolicy: "inline" } as const;
  const saving = useSubmit(diagnosticsApi.mutations.setExport, inline);
  const toggling = useSubmit(diagnosticsApi.mutations.setExport, inline);
  const heading = useSubmit(diagnosticsApi.mutations.setHeader, inline);
  const testing = useSubmit(diagnosticsApi.mutations.testExport, inline);

  const endpoint = signal("");
  const headerName = signal("");
  const headerValue = signal("");
  const testResult = signal<ExportTest | undefined>(undefined);

  const refusal = (error: unknown) =>
    error === undefined
      ? undefined
      : (settingProblem(error) ?? problemText(error));
  const testCallError = () => queryErrorText(testing.error());

  effect(() => {
    const saved = props.settings()?.export.endpoint ?? "";
    untracked(() => {
      if (!saving.pending()) endpoint.set(saved);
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

  /** With no address there is nowhere to export to, so clearing it turns the export off. */
  const saveEndpoint = () => {
    const next = endpoint().trim();
    void saving.run(
      next === "" ? { endpoint: next, enabled: false } : { endpoint: next },
    );
  };

  /** A header goes with the saved address, and the host takes none without a value. */
  const canAddHeader = () =>
    savedEndpoint().trim() !== "" &&
    headerName().trim() !== "" &&
    headerValue().trim() !== "";
  const addHeader = () => {
    if (!canAddHeader()) return;
    void heading.run(
      { name: headerName().trim(), value: headerValue() },
      {
        onSuccess: () => {
          headerName.set("");
          headerValue.set("");
        },
      },
    );
  };

  const removeHeader = (name: string) =>
    void heading.run({ name, value: null });

  const patchToggle = (patch: Partial<ExportSettings>) =>
    void toggling.run(patch);

  const runTest = () => {
    testResult.set(undefined);
    void testing.run({}, { onSuccess: testResult.set });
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
            error={refusal(saving.error())}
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
                  onSubmit={() => {
                    if (endpoint().trim() !== savedEndpoint()) saveEndpoint();
                  }}
                />
              </View>
              <SetButton
                testID="next-diagnostics-otel-save"
                label={uiText("save")}
                tone="primary"
                busy={saving.pending()}
                disabled={endpoint().trim() === savedEndpoint()}
                onPress={saveEndpoint}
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
              disabled={!savedEndpoint() || toggling.pending()}
              onChange={(enabled) => patchToggle({ enabled })}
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
              busy={testing.pending()}
              disabled={!savedEndpoint()}
              onPress={runTest}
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
              busy={heading.pending()}
              disabled={!canAddHeader()}
              onPress={addHeader}
            />
          </View>

          <If when={refusal(heading.error())}>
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
                  disabled={heading.pending()}
                  onPress={() => removeHeader(name())}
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
              disabled={toggling.pending()}
              onChange={(logs) => patchToggle({ logs })}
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
              disabled={toggling.pending()}
              onChange={(traces) => patchToggle({ traces })}
            />
          }
        />
        <If when={refusal(toggling.error())}>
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
