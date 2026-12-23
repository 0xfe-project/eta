import type { RoutineSummary } from "@eta/client-contracts";
import { cleanup, Clipboard, signal, View } from "nsh";
import { Input } from "nsh/base";
import { uiText } from "../../../i18n";
import {
  WEBHOOK_SECRET_MASK,
  webhookAuthLabel,
} from "../../../shared/routines/automations";
import {
  isLoopbackWebhookUrl,
  webhookCurlCommand,
} from "../../../shared/routines/schedule";
import { useInboundWebhook } from "../../../shared/routines/use-inbound-webhook";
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
import { KubaiIcon, NextSpinner, NextStatusBanner, NextText } from "../../ui";
import { AutoButton, AutoIconButton, StatusPill } from "./automations-controls";

type CopiedWebhookField = "url" | "curl" | "secret";

const copiedFeedbackDurationMs = 1800;

/**
 * Inbound webhook endpoint, copyable curl snippet, secret reveal/copy/custom-secret form,
 * and credential rotation inside the Next UI Rule Editor modal.
 */
export function NextWebhookPanel(props: { routine: RoutineSummary }) {
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();

  const {
    info,
    loading,
    loadError,
    retry,
    fullUrl,
    canRotate,
    canSetSecret,
    actionError,
    secretVisible,
    customSecret,
    savingSecret,
    rotating,
    confirmRotate,
    saveSecret,
    rotateCredentials,
  } = useInboundWebhook(() => props.routine, {
    errorPolicy: "inline",
    releaseStale: false,
  });
  const copiedField = signal<CopiedWebhookField | null>(null);

  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    if (copyTimer !== undefined) clearTimeout(copyTimer);
  });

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

  const secretInputStyle = () => ({
    flex: 1,
    minWidth: 0,
    height: control.md,
    paddingHorizontal: space[8],
    color: c().ink,
    placeholderColor: c().faint,
    caretColor: c().ink,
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
          <NextStatusBanner
            tone="danger"
            title={uiText("webhookLoadError")}
            detail={loadError()}
          >
            <View style={{ ...row, paddingTop: space[4] }}>
              <AutoButton
                label={uiText("retry")}
                variant="secondary"
                compact
                onPress={retry}
              />
            </View>
          </NextStatusBanner>
        </If>

        {/* Action error */}
        <If when={actionError()}>
          <NextStatusBanner
            tone="danger"
            compact
            message={actionError()}
            trailing={
              <AutoIconButton
                icon="close"
                label={uiText("close")}
                onPress={() => actionError.set("")}
              />
            }
          />
        </If>

        {/* Rotate confirmation */}
        <If when={confirmRotate()}>
          <NextStatusBanner
            testID="next-auto-webhook-rotate-confirm-box"
            tone="danger"
            title={uiText("webhookRotateTitle")}
            detail={uiText("webhookRotateBody")}
          >
            <View
              style={{
                ...row,
                gap: space[8],
                justifyContent: "flex-end",
                paddingTop: space[4],
              }}
            >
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
                onPress={() => rotateCredentials()}
              />
            </View>
          </NextStatusBanner>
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
                <NextStatusBanner
                  testID="next-auto-webhook-loopback"
                  tone="warning"
                  compact
                  message={uiText("webhookLoopbackHint")}
                />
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
                        onSubmit={() => saveSecret()}
                        focusStyle={{ borderColor: c().strong }}
                        style={secretInputStyle()}
                      />
                      <AutoButton
                        testID="next-auto-webhook-save-secret"
                        label={uiText("save")}
                        variant="secondary"
                        compact
                        disabled={!customSecret().trim() || savingSecret()}
                        onPress={() => saveSecret()}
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
