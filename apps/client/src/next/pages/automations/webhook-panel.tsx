import type {
  RoutineResults,
  RoutineSummary,
  WebhookTriggerInfo,
} from "@eta/client-contracts";
import { cleanup, Clipboard, effect, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  WEBHOOK_SECRET_MASK,
  webhookAuthLabel,
} from "../../../shared/routines/automations";
import {
  isLoopbackWebhookUrl,
  webhookCurlCommand,
  webhookFullUrl,
} from "../../../shared/routines/schedule";
import {
  colors,
  fontFamily,
  Fonts,
  nextElevation,
  nextMonoFont,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import { showToast } from "../../../shared/toast-store";
import {
  border,
  control,
  icon,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextSpinner, NextText } from "../../ui";
import { AutoButton, AutoIconButton, StatusPill } from "./automations-controls";

type CopiedWebhookField = "url" | "curl" | "secret";

const copiedFeedbackDurationMs = 1800;

/**
 * Inbound webhook endpoint, copyable curl snippet, secret reveal/copy/custom-secret form,
 * and credential rotation inside the Next UI Rule Editor modal.
 */
export function NextWebhookPanel(props: { routine: RoutineSummary }) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();

  const info = signal<WebhookTriggerInfo | null>(null);
  const loading = signal(false);
  const loadError = signal("");
  const actionError = signal("");
  const secretVisible = signal(false);
  const customSecret = signal("");
  const savingSecret = signal(false);
  const rotating = signal(false);
  const confirmRotate = signal(false);
  const copiedField = signal<CopiedWebhookField | null>(null);

  let requestSeq = 0;
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    if (copyTimer !== undefined) clearTimeout(copyTimer);
  });

  async function fetchInfo(routineId: string) {
    const seq = ++requestSeq;
    loading.set(true);
    loadError.set("");
    try {
      const result = await host.call<RoutineResults["webhookInfo"]>(
        "routines",
        "webhookInfo",
        { routineId },
      );
      if (seq !== requestSeq) return;
      if (result && typeof result.path === "string" && result.path !== "") {
        info.set(result);
      } else {
        info.set(null);
      }
    } catch (error) {
      if (seq !== requestSeq) return;
      loadError.set(problemText(error));
    } finally {
      if (seq === requestSeq) loading.set(false);
    }
  }

  effect(() => {
    const routineId = props.routine.id;
    const provider = props.routine.trigger?.provider;
    const configKey = JSON.stringify(props.routine.trigger?.config ?? {});
    const updatedAt = props.routine.updatedAt;
    void configKey;
    void updatedAt;
    untracked(() => {
      secretVisible.set(false);
      customSecret.set("");
      confirmRotate.set(false);
      savingSecret.set(false);
      rotating.set(false);
      actionError.set("");
      if (provider !== "webhook") {
        requestSeq++;
        info.set(null);
        loading.set(false);
        loadError.set("");
        return;
      }
      if (!host.can("routines.webhookInfo") && host.state().ops.length > 0) {
        return;
      }
      void fetchInfo(routineId);
    });
  });

  const fullUrl = () => {
    const current = info();
    if (!current) return "";
    return webhookFullUrl(current, host.address()?.origin);
  };

  const canRotate = () =>
    host.can("routines.webhookRotate") || host.state().ops.length === 0;
  const canSetSecret = () =>
    host.can("routines.webhookSetSecret") || host.state().ops.length === 0;

  async function copyValue(field: CopiedWebhookField, value: string) {
    if (!value) return;
    try {
      await Clipboard.writeText(value);
      copiedField.set(field);
      if (copyTimer !== undefined) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copiedField.set(null);
      }, copiedFeedbackDurationMs);
      showToast({ title: uiText("copied") });
    } catch {
      // Clipboard may be unavailable in restricted headless contexts.
    }
  }

  async function saveSecret() {
    const trimmed = customSecret().trim();
    if (!trimmed || savingSecret()) return;
    const targetId = props.routine.id;
    const seq = ++requestSeq;
    savingSecret.set(true);
    actionError.set("");
    try {
      const updated = await host.call<RoutineResults["webhookSetSecret"]>(
        "routines",
        "webhookSetSecret",
        { routineId: targetId, secret: trimmed },
      );
      if (seq !== requestSeq || props.routine.id !== targetId) return;
      if (updated && typeof updated.path === "string") {
        info.set(updated);
        customSecret.set("");
        showToast({ title: uiText("webhookSecretSaved"), tone: "green" });
      }
    } catch (error) {
      if (seq === requestSeq) actionError.set(problemText(error));
    } finally {
      if (seq === requestSeq) savingSecret.set(false);
    }
  }

  async function rotateCredentials() {
    if (rotating()) return;
    const targetId = props.routine.id;
    const seq = ++requestSeq;
    rotating.set(true);
    actionError.set("");
    try {
      const updated = await host.call<RoutineResults["webhookRotate"]>(
        "routines",
        "webhookRotate",
        { routineId: targetId },
      );
      if (seq !== requestSeq || props.routine.id !== targetId) return;
      if (updated && typeof updated.path === "string") {
        info.set(updated);
        confirmRotate.set(false);
        secretVisible.set(false);
        showToast({ title: uiText("webhookRotated"), tone: "green" });
      }
    } catch (error) {
      if (seq === requestSeq) actionError.set(problemText(error));
    } finally {
      if (seq === requestSeq) rotating.set(false);
    }
  }

  const secretInputStyle = () => ({
    flex: 1,
    minWidth: 0,
    height: control.md,
    paddingHorizontal: space[8],
    color: c().ink,
    placeholderColor: c().faint,
    backgroundColor: c().canvas,
    fontFamily: fontFamily(fonts().interface, nextSansFont),
    ...textStyle(type("small")),
    borderWidth: border.hair,
    borderColor: c().border,
    borderRadius: radius.md,
  });

  return (
    <If when={info() || loading() || loadError()}>
      <View
        testID="next-auto-webhook-panel"
        style={{
          ...nextElevation(c()).surfaceStyle,
          borderRadius: radius.lg,
          padding: space[12],
          gap: space[12],
        }}
      >
        {/* Header */}
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            gap: space[8],
            flexWrap: "wrap",
          }}
        >
          <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
            <KubaiIcon name="lock" sm />
            <NextText variant="small" tone="ink" weight={weight.strong}>
              {uiText("webhookPanelTitle")}
            </NextText>
            <If when={info()}>
              {(current) => (
                <StatusPill label={webhookAuthLabel(current())} tone="muted" />
              )}
            </If>
          </View>
          <If when={info() && canRotate()}>
            <AutoButton
              testID="next-auto-webhook-rotate-btn"
              label={uiText("webhookRotate")}
              icon="refresh"
              variant="secondary"
              compact
              onPress={() => confirmRotate.set(true)}
            />
          </If>
        </View>

        {/* Loading */}
        <If when={loading() && !info()}>
          <View style={{ ...row, gap: space[8] }}>
            <NextSpinner size={icon.sm} />
            <NextText variant="caption" tone="muted">
              {uiText("webhookLoading")}
            </NextText>
          </View>
        </If>

        {/* Load error */}
        <If when={loadError()}>
          <View
            style={{
              padding: space[12],
              borderRadius: radius.md,
              backgroundColor: c().redFill,
              gap: space[8],
            }}
          >
            <NextText variant="small" tone="red" weight={weight.strong}>
              {uiText("webhookLoadError")}
            </NextText>
            <NextText variant="caption" tone="red">
              {loadError()}
            </NextText>
            <View style={row}>
              <AutoButton
                label={uiText("retry")}
                variant="secondary"
                compact
                onPress={() => void fetchInfo(props.routine.id)}
              />
            </View>
          </View>
        </If>

        {/* Action error */}
        <If when={actionError()}>
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              gap: space[8],
              paddingVertical: space[8],
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: c().redFill,
            }}
          >
            <NextText variant="caption" tone="red" style={{ flex: 1 }}>
              {actionError()}
            </NextText>
            <AutoIconButton
              icon="close"
              label={uiText("close")}
              onPress={() => actionError.set("")}
            />
          </View>
        </If>

        {/* Rotate confirmation */}
        <If when={confirmRotate()}>
          <View
            testID="next-auto-webhook-rotate-confirm-box"
            style={{
              padding: space[12],
              borderRadius: radius.md,
              backgroundColor: c().redFill,
              gap: space[8],
            }}
          >
            <NextText variant="small" tone="red" weight={weight.strong}>
              {uiText("webhookRotateTitle")}
            </NextText>
            <NextText variant="caption" tone="mutedInk">
              {uiText("webhookRotateBody")}
            </NextText>
            <View style={{ ...row, gap: space[8], justifyContent: "flex-end" }}>
              <AutoButton
                testID="next-auto-webhook-rotate-cancel"
                label={uiText("cancel")}
                variant="secondary"
                compact
                onPress={() => confirmRotate.set(false)}
              />
              <AutoButton
                testID="next-auto-webhook-rotate-confirm"
                label={uiText("webhookRotateConfirm")}
                variant="danger"
                compact
                disabled={rotating()}
                onPress={() => void rotateCredentials()}
              />
            </View>
          </View>
        </If>

        {/* Webhook details */}
        <If when={info()}>
          {(current) => (
            <View style={{ gap: space[12] }}>
              <View
                style={{
                  padding: space[8],
                  borderRadius: radius.md,
                  backgroundColor: c().canvas,
                  borderWidth: border.hair,
                  borderColor: c().border,
                  gap: space[8],
                }}
              >
                <View testID="next-auto-webhook-url">
                  <NextText variant="small" tone="ink" mono>
                    {fullUrl()}
                  </NextText>
                </View>
                <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                  <AutoButton
                    testID="next-auto-webhook-copy-url"
                    label={
                      copiedField() === "url"
                        ? uiText("copied")
                        : uiText("webhookCopyUrl")
                    }
                    icon={copiedField() === "url" ? "check" : "copy"}
                    variant="secondary"
                    compact
                    onPress={() => void copyValue("url", fullUrl())}
                  />
                  <AutoButton
                    testID="next-auto-webhook-copy-curl"
                    label={
                      copiedField() === "curl"
                        ? uiText("copied")
                        : uiText("webhookCopyCurl")
                    }
                    icon={copiedField() === "curl" ? "check" : "copy"}
                    variant="secondary"
                    compact
                    onPress={() =>
                      void copyValue(
                        "curl",
                        webhookCurlCommand(fullUrl(), current()),
                      )
                    }
                  />
                </View>
              </View>

              <If when={isLoopbackWebhookUrl(fullUrl())}>
                <View
                  testID="next-auto-webhook-loopback"
                  style={{
                    padding: space[8],
                    borderRadius: radius.md,
                    backgroundColor: c().warningFill,
                  }}
                >
                  <NextText variant="caption" tone="warningInk">
                    {uiText("webhookLoopbackHint")}
                  </NextText>
                </View>
              </If>

              <If when={current().authMode !== "none"}>
                <View
                  testID="next-auto-webhook-secret-section"
                  style={{ gap: space[8] }}
                >
                  <NextText
                    variant="caption"
                    tone="mutedInk"
                    weight={weight.strong}
                  >
                    {uiText("webhookSecretLabel")}
                  </NextText>
                  <View
                    style={{
                      ...row,
                      gap: space[8],
                      padding: space[8],
                      borderRadius: radius.md,
                      backgroundColor: c().canvas,
                      borderWidth: border.hair,
                      borderColor: c().border,
                      flexWrap: "wrap",
                    }}
                  >
                    <View
                      testID="next-auto-webhook-secret-value"
                      style={{ flex: 1, minWidth: 0 }}
                    >
                      <NextText
                        variant="small"
                        tone="ink"
                        mono
                        style={{
                          fontFamily: fontFamily(fonts().mono, nextMonoFont),
                        }}
                      >
                        {secretVisible()
                          ? (current().secret ?? "")
                          : WEBHOOK_SECRET_MASK}
                      </NextText>
                    </View>
                    <AutoButton
                      testID="next-auto-webhook-toggle-secret"
                      label={
                        secretVisible()
                          ? uiText("webhookHideSecret")
                          : uiText("webhookShowSecret")
                      }
                      variant="secondary"
                      compact
                      disabled={!current().secret}
                      onPress={() => secretVisible.set(!secretVisible())}
                    />
                    <AutoButton
                      testID="next-auto-webhook-copy-secret"
                      label={
                        copiedField() === "secret"
                          ? uiText("copied")
                          : uiText("webhookCopySecret")
                      }
                      icon={copiedField() === "secret" ? "check" : "copy"}
                      variant="secondary"
                      compact
                      disabled={!current().secret}
                      onPress={() =>
                        void copyValue("secret", current().secret ?? "")
                      }
                    />
                  </View>

                  <If when={canSetSecret()}>
                    <View
                      style={{ ...row, gap: space[8], alignItems: "center" }}
                    >
                      <Input
                        testID="next-auto-webhook-custom-secret"
                        accessibilityLabel={uiText("webhookCustomSecretLabel")}
                        value={customSecret()}
                        placeholder={uiText("webhookCustomSecretPlaceholder")}
                        masked
                        onChange={({ value }) => customSecret.set(value)}
                        onSubmit={() => void saveSecret()}
                        focusStyle={{ borderColor: c().strong }}
                        style={secretInputStyle()}
                      />
                      <AutoButton
                        testID="next-auto-webhook-save-secret"
                        label={uiText("save")}
                        variant="secondary"
                        compact
                        disabled={!customSecret().trim() || savingSecret()}
                        onPress={() => void saveSecret()}
                      />
                    </View>
                  </If>
                </View>
              </If>
            </View>
          )}
        </If>
      </View>
    </If>
  );
}
