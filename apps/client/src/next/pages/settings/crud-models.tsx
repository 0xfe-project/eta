import type {
  LlmAccounts,
  ProviderCheckResult,
  ProviderKind,
  ProviderRefreshResult,
  ProviderSummary,
  ProvidersView,
} from "@eta/client-contracts";
import {
  MODEL_SOURCES,
  modelSource,
  providerLabel,
} from "@eta/client-contracts";
import { signal, View } from "nsh";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { problemText } from "../../../services/problem-text";
import {
  buildProviderHeaders,
  validateProviderUrl,
} from "../../../shared/provider-connection";
import {
  buildProviderSavePayload,
  formatHeaderLines,
  parseHeaderLines,
  parseModelsCsv,
  uniqueProviderId,
} from "../../../shared/settings-builders";
import { row } from "../../../shared/theme";
import { space } from "../../../shared/tokens";
import { Modal, NextEmptyState, NextListSkeleton } from "../../ui";
import {
  SetButton,
  SetFormField,
  SetIconButton,
  SetInput,
  SetPill,
  SetRow,
  SetSection,
  SetSectionIntro,
  SetSelect,
  SetStatusBanner,
} from "./settings-primitives";

const modalWidth = 560;

const providerKinds: ProviderKind[] = Object.keys(
  MODEL_SOURCES,
) as ProviderKind[];

export function ModelServicesSection() {
  const host = useHost();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");

  const config = () => host.section<ProvidersView>("providers", "config");
  const providersLoad = useLoadState({ targets: () => ["providers"] });
  const providers = () => config()?.providers ?? [];
  const llmAccounts = () =>
    host.section<LlmAccounts>("llm", "accounts")?.connections ?? [];

  const modalOpen = signal(false);
  const editingId = signal<string | undefined>(undefined);
  const name = signal("");
  const kind = signal<ProviderKind>("openai-compatible");
  const baseUrl = signal("");
  const apiKey = signal("");
  const headersText = signal("");
  const modelsText = signal("");
  const busy = signal(false);
  const refreshingSubs = signal(false);
  const testing = signal(false);
  const testResult = signal<
    { tone: "green" | "red"; text: string } | undefined
  >(undefined);
  const error = signal("");
  const listError = signal("");

  const editingProvider = () =>
    editingId() ? providers().find((p) => p.id === editingId()) : undefined;

  function openModal(provider?: ProviderSummary) {
    error.set("");
    testResult.set(undefined);
    if (provider) {
      editingId.set(provider.id);
      name.set(provider.name || provider.id);
      kind.set(provider.kind);
      baseUrl.set(provider.baseUrl);
      apiKey.set("");
      headersText.set(formatHeaderLines(provider.headers));
      modelsText.set(provider.models.map((m) => m.id).join(", "));
    } else {
      editingId.set(undefined);
      name.set("");
      kind.set("openai-compatible");
      baseUrl.set("");
      apiKey.set("");
      headersText.set("");
      modelsText.set("");
    }
    modalOpen.set(true);
  }

  async function testConnection() {
    const id = editingId();
    if (!id || testing()) return;
    testing.set(true);
    testResult.set(undefined);
    try {
      const res = await host.call<ProviderCheckResult>("providers", "check", {
        id,
      });
      const check = res.checks[id];
      if (check?.state === "ok") {
        testResult.set({
          tone: "green",
          text: lang() === "zh" ? "连接测试通过" : "Connection verified",
        });
      } else {
        testResult.set({
          tone: "red",
          text:
            check?.error ||
            (check?.state === "invalid_key"
              ? lang() === "zh"
                ? "API Key 无效"
                : "Invalid API Key"
              : lang() === "zh"
                ? "无法连接到端点"
                : "Endpoint unreachable"),
        });
      }
    } catch (cause) {
      testResult.set({ tone: "red", text: problemText(cause) });
    } finally {
      testing.set(false);
    }
  }

  async function refreshModels() {
    const id = editingId();
    if (!id || busy()) return;
    busy.set(true);
    error.set("");
    try {
      const res = await host.call<ProviderRefreshResult>(
        "providers",
        "refresh",
        { id },
      );
      if (res.models.length > 0) {
        modelsText.set(res.models.map((m) => m.id).join(", "));
      }
    } catch (cause) {
      error.set(problemText(cause));
    } finally {
      busy.set(false);
    }
  }

  async function saveProvider() {
    const state = config();
    if (!state || busy() || !name().trim()) return;
    const urlCheck = validateProviderUrl(baseUrl());
    if (!urlCheck.ok) {
      error.set(
        lang() === "zh"
          ? "请输入有效的 http:// 或 https:// Base URL"
          : "Enter a valid http:// or https:// Base URL",
      );
      return;
    }
    const headersResult = buildProviderHeaders(parseHeaderLines(headersText()));
    if (!headersResult.ok) {
      error.set(
        lang() === "zh"
          ? `自定义 Header 格式无效 (${headersResult.error.kind})`
          : `Invalid custom header (${headersResult.error.kind})`,
      );
      return;
    }
    const current = editingProvider();
    const id =
      current?.id ??
      uniqueProviderId(
        name(),
        providers().map((p) => p.id),
      );
    const models = parseModelsCsv(modelsText(), current?.models ?? []);
    const payload = buildProviderSavePayload(current, {
      id,
      name: name().trim(),
      kind: kind(),
      baseUrl: urlCheck.url,
      headers: headersResult.headers,
      ...(apiKey().trim() ? { apiKey: apiKey().trim() } : {}),
      models,
    });

    busy.set(true);
    error.set("");
    try {
      await host.call("providers", "save", {
        revision: state.revision,
        provider: payload,
      });
      modalOpen.set(false);
    } catch (cause) {
      if (cause instanceof Error && cause.message === "config_changed") {
        void host
          .call("providers", "reload", undefined, { silent: true })
          .catch(() => undefined);
      }
      error.set(problemText(cause));
    } finally {
      busy.set(false);
    }
  }

  async function deleteProvider(id: string) {
    const state = config();
    if (!state || busy()) return;
    busy.set(true);
    error.set("");
    listError.set("");
    try {
      await host.call("providers", "delete", {
        revision: state.revision,
        id,
      });
      if (editingId() === id) modalOpen.set(false);
    } catch (cause) {
      if (cause instanceof Error && cause.message === "config_changed") {
        void host
          .call("providers", "reload", undefined, { silent: true })
          .catch(() => undefined);
      }
      const msg = problemText(cause);
      if (modalOpen()) error.set(msg);
      else listError.set(msg);
    } finally {
      busy.set(false);
    }
  }

  async function refreshSubscriptions() {
    if (refreshingSubs() || !host.can("llm.refresh")) return;
    refreshingSubs.set(true);
    listError.set("");
    try {
      await host.call("llm", "refresh", {});
    } catch (cause) {
      listError.set(problemText(cause));
    } finally {
      refreshingSubs.set(false);
    }
  }

  return (
    <View testID="next-settings-models" style={{ gap: space[20] }}>
      <SetSectionIntro
        description={
          lang() === "zh"
            ? "管理 API 模型源与本地 CLI 订阅，配置 Key、Base URL、自定义 Headers 与启用模型"
            : "Manage API model providers and CLI subscriptions, keys, endpoints, and enabled models"
        }
        action={
          <SetButton
            testID="next-models-add-btn"
            label={uiText("addSource")}
            tone="primary"
            icon="plus"
            onPress={() => openModal()}
          />
        }
      />

      <If when={llmAccounts().length}>
        <SetSection
          title={
            lang() === "zh"
              ? `订阅与连接器 · ${llmAccounts().length}`
              : `Subscriptions & Connectors · ${llmAccounts().length}`
          }
          trailing={
            host.can("llm.refresh") ? (
              <SetButton
                label={uiText("refreshList")}
                icon="refresh"
                disabled={refreshingSubs()}
                onPress={() => void refreshSubscriptions()}
              />
            ) : undefined
          }
        >
          <Each of={llmAccounts()} key={(acc) => acc.id}>
            {(acc, idx) => (
              <SetRow
                divider={idx() > 0}
                title={acc().label || acc().connector}
                titleBadge={
                  <SetPill
                    label={
                      acc().state === "active"
                        ? lang() === "zh"
                          ? "已连接"
                          : "Connected"
                        : acc().state === "rate_limited"
                          ? lang() === "zh"
                            ? "受限"
                            : "Rate limited"
                          : acc().state
                    }
                    tone={
                      acc().state === "active"
                        ? "green"
                        : acc().state === "error" ||
                            acc().state === "rate_limited"
                          ? "red"
                          : "warning"
                    }
                  />
                }
                description={acc().connector}
                descriptionMono
              />
            )}
          </Each>
        </SetSection>
      </If>

      <SetSection
        title={
          lang() === "zh"
            ? `已配置的 API 模型来源 · ${providers().length}`
            : `Configured API Sources · ${providers().length}`
        }
      >
        <If
          when={providers().length}
          else={
            <NextEmptyState
              testID="next-settings-models-empty"
              size="card"
              load={providersLoad}
              loading={
                <NextListSkeleton
                  label={uiText("loadingModelSources")}
                  compact
                  rows={3}
                />
              }
              empty={{ title: uiText("noModelSources") }}
            />
          }
        >
          <Each of={providers()} key={(m) => m.id}>
            {(m, idx) => (
              <SetRow
                testID={`next-model-row-${m().id}`}
                divider={idx() > 0}
                title={providerLabel(m())}
                titleBadge={
                  <SetPill
                    label={
                      m().models.length > 0
                        ? lang() === "zh"
                          ? "正常"
                          : "Ready"
                        : lang() === "zh"
                          ? "无模型"
                          : "No models"
                    }
                    tone={m().models.length > 0 ? "green" : "warning"}
                  />
                }
                description={`${m().baseUrl} · ${m().models.length} ${lang() === "zh" ? "个模型" : "models"}`}
                descriptionMono
                onPress={() => openModal(m())}
                trailing={
                  <View style={{ ...row, gap: space[4] }}>
                    <SetIconButton
                      testID={`next-model-edit-${m().id}`}
                      icon="pencil"
                      label={uiText("edit")}
                      onPress={() => openModal(m())}
                    />
                    <SetIconButton
                      testID={`next-model-delete-${m().id}`}
                      icon="close"
                      label={uiText("delete")}
                      onPress={() => void deleteProvider(m().id)}
                    />
                  </View>
                }
              />
            )}
          </Each>
        </If>
      </SetSection>

      <If when={listError()}>
        {(msg) => <SetStatusBanner tone="red" text={msg()} />}
      </If>

      <If when={modalOpen()}>
        <Modal
          testID="next-model-modal"
          title={
            editingId()
              ? `${lang() === "zh" ? "模型来源" : "Model Source"} · ${name()}`
              : uiText("addSource")
          }
          width={modalWidth}
          dismissible={!busy()}
          onClose={() => modalOpen.set(false)}
          footer={
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                flex: 1,
                gap: space[8],
              }}
            >
              <View style={{ ...row, gap: space[8] }}>
                <If when={editingId()}>
                  <SetButton
                    testID="next-model-modal-test"
                    label={lang() === "zh" ? "测试连接" : "Test"}
                    disabled={testing() || busy()}
                    onPress={() => void testConnection()}
                  />
                  <SetButton
                    testID="next-model-modal-delete"
                    label={uiText("delete")}
                    tone="danger"
                    disabled={busy()}
                    onPress={() => void deleteProvider(editingId()!)}
                  />
                </If>
              </View>
              <View style={{ ...row, gap: space[8] }}>
                <SetButton
                  label={uiText("cancel")}
                  disabled={busy()}
                  onPress={() => modalOpen.set(false)}
                />
                <SetButton
                  testID="next-model-modal-save"
                  label={uiText("save")}
                  tone="primary"
                  disabled={busy() || !name().trim() || !baseUrl().trim()}
                  onPress={() => void saveProvider()}
                />
              </View>
            </View>
          }
        >
          <View style={{ gap: space[12] }}>
            <View style={{ ...row, gap: space[12], alignItems: "flex-start" }}>
              <SetFormField
                label={lang() === "zh" ? "名称" : "Name"}
                style={{ flex: 1 }}
              >
                <SetInput
                  testID="next-model-name-input"
                  label="Name"
                  value={name()}
                  placeholder="OpenRouter / DeepSeek"
                  onChange={name.set}
                />
              </SetFormField>
              <SetFormField
                label={lang() === "zh" ? "协议类型" : "Protocol"}
                style={{ flex: 1 }}
              >
                <SetSelect
                  label="Protocol"
                  value={kind()}
                  fullWidth
                  options={providerKinds.map((k) => ({
                    value: k,
                    label: modelSource(k)?.name ?? k,
                  }))}
                  onChange={(v) => {
                    const nextKind = v as ProviderKind;
                    kind.set(nextKind);
                    const defaultUrl = modelSource(nextKind)?.baseUrl;
                    if (!baseUrl().trim() && defaultUrl) {
                      baseUrl.set(defaultUrl);
                    }
                  }}
                />
              </SetFormField>
            </View>

            <SetFormField label="Base URL">
              <SetInput
                testID="next-model-url-input"
                label="Base URL"
                value={baseUrl()}
                placeholder="https://api.openai.com/v1"
                mono
                onChange={baseUrl.set}
              />
            </SetFormField>

            <SetFormField
              label={
                editingProvider()?.hasApiKey
                  ? lang() === "zh"
                    ? "API Key（已配置，留空保持不变）"
                    : "API Key (configured, leave empty to keep existing)"
                  : lang() === "zh"
                    ? "API Key"
                    : "API Key"
              }
            >
              <SetInput
                testID="next-model-key-input"
                label="API Key"
                value={apiKey()}
                placeholder="sk-…"
                mono
                masked
                onChange={apiKey.set}
              />
            </SetFormField>

            <SetFormField
              label={
                lang() === "zh"
                  ? "启用模型（逗号分隔）"
                  : "Enabled Models (comma-separated)"
              }
              trailing={
                editingId() ? (
                  <SetButton
                    label={lang() === "zh" ? "拉取模型列表" : "Fetch Models"}
                    tone="quiet"
                    disabled={busy()}
                    onPress={() => void refreshModels()}
                  />
                ) : undefined
              }
            >
              <SetInput
                testID="next-model-models-input"
                label="Models"
                value={modelsText()}
                placeholder="gpt-5.4, o4-mini"
                mono
                onChange={modelsText.set}
              />
            </SetFormField>

            <SetFormField
              label={
                lang() === "zh"
                  ? "自定义 Headers（每行 Name: Value）"
                  : "Custom Headers (one Name: Value per line)"
              }
            >
              <SetInput
                testID="next-model-headers-input"
                label="Headers"
                value={headersText()}
                placeholder="HTTP-Referer: https://eta.app"
                mono
                multiline
                onChange={headersText.set}
              />
            </SetFormField>

            <If when={testResult()}>
              {(res) => <SetStatusBanner tone={res().tone} text={res().text} />}
            </If>
            <If when={error()}>
              {(msg) => <SetStatusBanner tone="red" text={msg()} />}
            </If>
          </View>
        </Modal>
      </If>
    </View>
  );
}
