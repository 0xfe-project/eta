import type {
  EtaModelConfig,
  LlmAccounts,
  LlmConnection,
  LlmConnector,
  LlmModel,
  LlmQuota,
  ProviderCheck,
  ProviderCheckResult,
  ProviderDiscoverResult,
  ProviderKind,
  ProviderRefreshResult,
  ProviderSummary,
  ProvidersView,
} from "@eta/client-contracts";
import {
  keyMissing,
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
  billingClock,
  localTime,
  percentText,
} from "../../../shared/model-quota";
import {
  discoveryErrorText,
  formatContext,
  llmProblemText,
} from "../../../shared/model-sources";
import {
  buildProviderHeaders,
  validateProviderUrl,
} from "../../../shared/provider-connection";
import {
  buildProviderSavePayload,
  formatHeaderLines,
  parseHeaderLines,
  uniqueProviderId,
} from "../../../shared/settings-builders";
import { logoKey, useSourceLogos } from "../../../shared/source-logos";
import { useSourceSummaries } from "../../../shared/source-summaries";
import { row } from "../../../shared/theme";
import { showToast } from "../../../shared/toast-store";
import { space, weight } from "../../../shared/tokens";
import {
  Modal,
  NextEmptyState,
  NextListSkeleton,
  NextText,
  SegControl,
} from "../../ui";
import { NextAddSourceModal, SourceLogoTile } from "./model-add-wizard";
import {
  SetButton,
  SetFormField,
  SetIconButton,
  SetInput,
  SetPill,
  SetProgressBar,
  SetRow,
  SetSection,
  SetSectionIntro,
  SetSelect,
  SetStatusBanner,
  SetToggle,
} from "./settings-primitives";

const modalWidth = 560;
const DISCOVER_TIMEOUT_MS = 60_000;

const providerKinds: ProviderKind[] = Object.keys(
  MODEL_SOURCES,
) as ProviderKind[];

export function ModelServicesSection() {
  const host = useHost();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");
  const logo = useSourceLogos();
  const now = billingClock();
  const summaries = useSourceSummaries(() => true);

  const config = () => host.section<ProvidersView>("providers", "config");
  const providersLoad = useLoadState({ targets: () => ["providers", "llm"] });
  const providers = () => config()?.providers ?? [];
  const checks = () =>
    host.section<Record<string, ProviderCheck>>("providers", "checks") ?? {};
  const llmAccountsState = () => host.section<LlmAccounts>("llm", "accounts");
  const rawConnections = () => llmAccountsState()?.connections ?? [];
  const connectors = () => llmAccountsState()?.connectors ?? [];
  const llmModels = () => host.list<LlmModel>("llm", "models");
  const llmQuota = () => host.section<LlmQuota[]>("llm", "quota") ?? [];

  const pendingEnabled = signal<Record<string, boolean>>({});
  const llmAccounts = (): LlmConnection[] => {
    const overrides = pendingEnabled();
    if (!Object.keys(overrides).length) return rawConnections();
    return rawConnections().map((account) => {
      if (!(account.id in overrides)) return account;
      const enabled = overrides[account.id];
      return {
        ...account,
        state: enabled
          ? account.state === "disabled"
            ? ("active" as const)
            : account.state
          : ("disabled" as const),
      };
    });
  };

  const wizardOpen = signal(false);
  const wizardConnector = signal<string | undefined>(undefined);
  const inspectConnector = signal<string | undefined>(undefined);

  const editOpen = signal(false);
  const editingId = signal<string | undefined>(undefined);
  const name = signal("");
  const kind = signal<ProviderKind>("openai-compatible");
  const baseUrl = signal("");
  const apiKey = signal("");
  const clearSavedKey = signal(false);
  const headersText = signal("");
  /** Enabled models of the draft, toggled per row; sent as-is on save. */
  const modelsDraft = signal<EtaModelConfig[]>([]);
  /** What the provider's catalog offers, from refresh/discover; the toggles list draws on it. */
  const catalog = signal<EtaModelConfig[]>([]);
  const modelQuery = signal("");
  const busy = signal(false);
  const discovering = signal(false);
  const refreshingSubs = signal(false);
  const testing = signal(false);
  const testResult = signal<
    { tone: "green" | "red"; text: string } | undefined
  >(undefined);
  const error = signal("");
  const listError = signal("");

  const editingProvider = () =>
    editingId() ? providers().find((p) => p.id === editingId()) : undefined;

  function openAddWizard(connectorId?: string) {
    wizardConnector.set(connectorId);
    wizardOpen.set(true);
  }

  function openEditModal(provider: ProviderSummary) {
    error.set("");
    testResult.set(undefined);
    editingId.set(provider.id);
    name.set(provider.name || provider.id);
    kind.set(provider.kind);
    baseUrl.set(provider.baseUrl);
    apiKey.set("");
    clearSavedKey.set(false);
    headersText.set(formatHeaderLines(provider.headers));
    modelsDraft.set([...provider.models]);
    catalog.set([]);
    modelQuery.set("");
    editOpen.set(true);
  }

  /** The catalog plus whatever the draft enabled that the catalog does not list. */
  const candidates = () => {
    const found = new Map(catalog().map((model) => [model.id, model]));
    for (const model of modelsDraft()) found.set(model.id, model);
    return [...found.values()];
  };
  const shownModels = () => {
    const needle = modelQuery().trim().toLowerCase();
    return needle
      ? candidates().filter((model) =>
          `${model.name ?? ""} ${model.id}`.toLowerCase().includes(needle),
        )
      : candidates();
  };
  const modelEnabled = (id: string) =>
    modelsDraft().some((model) => model.id === id);
  function toggleModel(model: EtaModelConfig, enabled: boolean) {
    modelsDraft.update((all) =>
      enabled
        ? all.some((entry) => entry.id === model.id)
          ? all
          : [...all, model]
        : all.filter((entry) => entry.id !== model.id),
    );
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
              ? uiText("sourceKeyRefused")
              : uiText("sourceUnreachable")),
        });
      }
    } catch (cause) {
      testResult.set({ tone: "red", text: problemText(cause) });
    } finally {
      testing.set(false);
    }
  }

  async function refreshOrDiscoverModels() {
    const id = editingId();
    const current = editingProvider();
    if (!id || !current || discovering() || busy()) return;
    discovering.set(true);
    error.set("");
    try {
      const urlCheck = validateProviderUrl(baseUrl());
      const dirtyUrlOrKey =
        (urlCheck.ok && urlCheck.url !== current.baseUrl) ||
        apiKey().trim().length > 0;
      if (dirtyUrlOrKey && urlCheck.ok && host.can("providers.discover")) {
        const headersRes = buildProviderHeaders(
          parseHeaderLines(headersText()),
        );
        const discovered = await host.call<ProviderDiscoverResult>(
          "providers",
          "discover",
          {
            id,
            kind: kind(),
            baseUrl: urlCheck.url,
            ...(apiKey().trim() ? { apiKey: apiKey().trim() } : {}),
            ...(headersRes.ok && headersRes.headers
              ? { headers: headersRes.headers }
              : {}),
          },
          { timeoutMs: DISCOVER_TIMEOUT_MS },
        );
        if (discovered.models.length > 0) {
          catalog.set(discovered.models);
        }
      } else {
        const res = await host.call<ProviderRefreshResult>(
          "providers",
          "refresh",
          { id },
        );
        if (res.models.length > 0) {
          catalog.set(res.models);
        }
      }
    } catch (cause) {
      error.set(discoveryErrorText(cause));
    } finally {
      discovering.set(false);
    }
  }

  async function saveProvider() {
    const state = config();
    if (!state || busy() || !name().trim()) return;
    const urlCheck = validateProviderUrl(baseUrl());
    if (!urlCheck.ok) {
      error.set(uiText("sourceUrlInvalid"));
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
    const models = modelsDraft();
    const payload = buildProviderSavePayload(current, {
      id,
      name: name().trim(),
      kind: kind(),
      baseUrl: urlCheck.url,
      headers: headersResult.headers,
      ...(clearSavedKey()
        ? { apiKey: null }
        : apiKey().trim()
          ? { apiKey: apiKey().trim() }
          : {}),
      models,
    });

    busy.set(true);
    error.set("");
    try {
      await host.call("providers", "save", {
        revision: state.revision,
        provider: payload,
      });
      editOpen.set(false);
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
      if (editingId() === id) editOpen.set(false);
    } catch (cause) {
      if (cause instanceof Error && cause.message === "config_changed") {
        void host
          .call("providers", "reload", undefined, { silent: true })
          .catch(() => undefined);
      }
      const msg = problemText(cause);
      if (editOpen()) error.set(msg);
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
      showToast({ title: uiText("refreshList") });
    } catch (cause) {
      listError.set(problemText(cause));
    } finally {
      refreshingSubs.set(false);
    }
  }

  function toggleAccount(id: string, enabled: boolean) {
    if (!host.can("llm.setEnabled")) return;
    pendingEnabled.update((all) => ({ ...all, [id]: enabled }));
    void host
      .call("llm", "setEnabled", { id, enabled })
      .then(() => {
        setTimeout(() => {
          pendingEnabled.update((all) => {
            if (all[id] !== enabled) return all;
            const { [id]: _, ...rest } = all;
            return rest;
          });
        }, 1500);
      })
      .catch((cause) => {
        pendingEnabled.update((all) => {
          if (all[id] !== enabled) return all;
          const { [id]: _, ...rest } = all;
          return rest;
        });
        listError.set(problemText(cause));
      });
  }

  const connectorName = (id: string) =>
    connectors().find((cItem) => cItem.id === id)?.name ?? id;

  const accountTitle = (account: LlmConnection) => {
    const base = connectorName(account.connector);
    const peers = llmAccounts().filter(
      (a) => a.connector === account.connector,
    );
    if (peers.length < 2) {
      return account.label ? `${base} · ${account.label}` : base;
    }
    const ambiguous = peers.some(
      (a) => a.id !== account.id && a.label === account.label,
    );
    return `${base} · ${account.label}${ambiguous ? ` (${account.id})` : ""}`;
  };

  const quotaSummaryFor = (account: LlmConnection) => {
    if (account.state !== "active") return undefined;
    const match = summaries().find(
      (s) => s.source === "account" && s.id === account.id,
    );
    if (
      account.quotaRevision &&
      match?.source === "account" &&
      match.quotaRevision === account.quotaRevision
    ) {
      const val = match.value?.quota;
      if (val && (!val.resetsAt || Date.parse(val.resetsAt) > now())) {
        return val;
      }
    }
    const direct = llmQuota().find((item) => item.connectionId === account.id);
    const win =
      direct?.windows.find((w) => w.kind === "weekly") ?? direct?.windows[0];
    if (!win) return undefined;
    if (win.resetsAt && Date.parse(win.resetsAt) <= now()) return undefined;
    return { usedPercent: win.used, resetsAt: win.resetsAt };
  };

  const providerBalanceFor = (provider: ProviderSummary) => {
    const match = summaries().find(
      (s) => s.source === "provider" && s.id === provider.id,
    );
    if (
      !provider.balanceRevision ||
      match?.source !== "provider" ||
      match.balanceRevision !== provider.balanceRevision ||
      !match.value
    ) {
      return undefined;
    }
    return match.value.balance.lines
      .map(
        (line) =>
          `${line.currency} ${/^-?0+(?:\.0+)?$/.test(line.available) ? "0.00" : line.available}`,
      )
      .join(" · ");
  };

  const accountPill = (acc: LlmConnection) => {
    if (acc.state === "disabled") {
      return { label: uiText("sourceDisabled"), tone: "muted" as const };
    }
    if (acc.state === "needs_login") {
      return { label: uiText("sourceNeedsLogin"), tone: "warning" as const };
    }
    if (acc.state === "error") {
      return acc.error?.code === "invalid_api_key"
        ? { label: uiText("sourceKeyRefused"), tone: "red" as const }
        : { label: uiText("sourceNeedsLogin"), tone: "warning" as const };
    }
    if (acc.state === "rate_limited") {
      return {
        label: lang() === "zh" ? "限流" : "Rate limited",
        tone: "red" as const,
      };
    }
    return { label: uiText("sourceWorking"), tone: "green" as const };
  };

  const providerPill = (p: ProviderSummary) => {
    const check = checks()[p.id];
    if (keyMissing(p)) {
      return { label: uiText("sourceNeedsKey"), tone: "warning" as const };
    }
    if (check?.state === "invalid_key") {
      return { label: uiText("sourceKeyRefused"), tone: "red" as const };
    }
    if (check?.state === "unreachable") {
      return { label: uiText("sourceUnreachable"), tone: "red" as const };
    }
    if (p.models.length === 0) {
      return {
        label: lang() === "zh" ? "无模型" : "No models",
        tone: "warning" as const,
      };
    }
    return { label: uiText("sourceWorking"), tone: "green" as const };
  };

  const showSubscriptionsSection = () => llmAccounts().length > 0;

  return (
    <View testID="next-settings-models" style={{ gap: space[20] }}>
      <SetSectionIntro
        description={
          lang() === "zh"
            ? "管理 API 模型源与订阅连接器（OAuth / 设备码登录、本地服务自动发现与启用模型）"
            : "Manage API model providers and subscription connectors (OAuth / device code, auto-discovery, and enabled models)"
        }
        action={
          <SetButton
            testID="next-models-add-btn"
            label={uiText("addSource")}
            tone="primary"
            icon="plus"
            onPress={() => openAddWizard()}
          />
        }
      />

      <If when={showSubscriptionsSection()}>
        <SetSection
          searchRowId="models-subscriptions"
          testID="next-models-subscriptions-section"
          title={
            lang() === "zh"
              ? `订阅与连接器 · ${llmAccounts().length}`
              : `Subscriptions & Connectors · ${llmAccounts().length}`
          }
          trailing={
            <View style={{ ...row, gap: space[8] }}>
              <If when={host.can("llm.refresh")}>
                <SetButton
                  testID="next-models-refresh-subs-btn"
                  label={uiText("refreshList")}
                  icon="refresh"
                  busy={refreshingSubs()}
                  disabled={refreshingSubs()}
                  onPress={() => void refreshSubscriptions()}
                />
              </If>
            </View>
          }
        >
          <Each of={llmAccounts()} key={(acc) => acc.id}>
            {(acc, idx) => {
              const pill = () => accountPill(acc());
              const modelCount = () =>
                llmModels().filter(
                  (m) => m.connector === acc().connector && m.available,
                ).length;
              const q = () => quotaSummaryFor(acc());
              const needsAuth = () =>
                acc().state === "needs_login" || acc().state === "error";
              return (
                <SetRow
                  testID={`next-model-sub-${acc().id}`}
                  divider={idx() > 0}
                  leading={
                    <SourceLogoTile
                      name={connectorName(acc().connector)}
                      svg={logo(logoKey.connector(acc().connector))}
                    />
                  }
                  onPress={() => inspectConnector.set(acc().connector)}
                  trailing={
                    <View style={{ ...row, gap: space[8] }}>
                      <If when={needsAuth() && host.can("llm.loginStart")}>
                        <SetButton
                          testID={`next-model-sub-reauth-${acc().id}`}
                          label={uiText("signIn")}
                          tone="primary"
                          onPress={() => openAddWizard(acc().connector)}
                        />
                      </If>
                      <If when={host.can("llm.setEnabled")}>
                        <SetToggle
                          testID={`next-model-sub-toggle-${acc().id}`}
                          label={accountTitle(acc())}
                          checked={acc().state !== "disabled"}
                          onChange={(next) => toggleAccount(acc().id, next)}
                        />
                      </If>
                    </View>
                  }
                >
                  <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
                    <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                      <NextText
                        variant="body"
                        weight={weight.medium}
                        style={{ paddingRight: space[4] }}
                      >
                        {accountTitle(acc())}
                      </NextText>
                      <SetPill label={pill().label} tone={pill().tone} />
                      <If when={acc().plan}>
                        {(plan) => <SetPill label={plan()} />}
                      </If>
                    </View>
                    <NextText variant="small" tone="muted" mono>
                      {[
                        acc().connector,
                        uiText("sourceModelCount", { count: modelCount() }),
                        acc().error ? llmProblemText(acc().error!) : undefined,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </NextText>
                    <If when={q()}>
                      {(val) => (
                        <View style={{ gap: space[4], paddingTop: space[2] }}>
                          <SetProgressBar
                            percent={val().usedPercent}
                            label={uiText("modelWeeklyUsed", {
                              percent: percentText(val().usedPercent),
                            })}
                            tone={
                              val().usedPercent >= 90
                                ? "red"
                                : val().usedPercent >= 70
                                  ? "warning"
                                  : "blue"
                            }
                          />
                          <NextText variant="caption" tone="muted">
                            {[
                              uiText("modelWeeklyUsed", {
                                percent: percentText(val().usedPercent),
                              }),
                              val().resetsAt
                                ? uiText("modelQuotaResetsAt", {
                                    time: localTime(val().resetsAt),
                                  })
                                : undefined,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </NextText>
                        </View>
                      )}
                    </If>
                  </View>
                </SetRow>
              );
            }}
          </Each>
        </SetSection>
      </If>

      <SetSection
        searchRowId="models-providers"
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
            {(m, idx) => {
              const pill = () => providerPill(m());
              const bal = () => providerBalanceFor(m());
              return (
                <SetRow
                  testID={`next-model-row-${m().id}`}
                  divider={idx() > 0}
                  leading={
                    <SourceLogoTile
                      name={providerLabel(m())}
                      svg={logo(logoKey.provider(m().id))}
                    />
                  }
                  title={providerLabel(m())}
                  titleBadge={
                    <SetPill label={pill().label} tone={pill().tone} />
                  }
                  description={[
                    m().baseUrl,
                    uiText("sourceModelCount", { count: m().models.length }),
                    bal(),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  descriptionMono
                  onPress={() => openEditModal(m())}
                  trailing={
                    <View style={{ ...row, gap: space[4] }}>
                      <SetIconButton
                        testID={`next-model-edit-${m().id}`}
                        icon="pencil"
                        label={uiText("edit")}
                        onPress={() => openEditModal(m())}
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
              );
            }}
          </Each>
        </If>
      </SetSection>

      <If when={listError()}>
        {(msg) => <SetStatusBanner tone="red" text={msg()} />}
      </If>

      {/* 3-step Add Source / OAuth / Discovery Wizard */}
      <If when={wizardOpen()}>
        <NextAddSourceModal
          initialConnector={wizardConnector()}
          onClose={() => wizardOpen.set(false)}
        />
      </If>

      {/* Subscription Detail Modal (Models + Connection + Quota + Sign out) */}
      <If when={inspectConnector()}>
        {(connId) => (
          <NextSubscriptionDetailModal
            connectorId={connId()}
            connectors={connectors()}
            connections={llmAccounts().filter((a) => a.connector === connId())}
            models={llmModels().filter((m) => m.connector === connId())}
            quotas={llmQuota()}
            onReauth={() => {
              const target = connId();
              inspectConnector.set(undefined);
              openAddWizard(target);
            }}
            onToggle={toggleAccount}
            onRefresh={() => void refreshSubscriptions()}
            refreshing={refreshingSubs()}
            onClose={() => inspectConnector.set(undefined)}
          />
        )}
      </If>

      {/* Edit Existing API Provider Modal */}
      <If when={editOpen()}>
        <Modal
          testID="next-model-edit-modal"
          title={`${lang() === "zh" ? "模型来源" : "Model Source"} · ${name()}`}
          width={modalWidth}
          dismissible={!busy() && !discovering()}
          onClose={() => editOpen.set(false)}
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
                    label={uiText("test")}
                    busy={testing()}
                    disabled={testing() || busy() || discovering()}
                    onPress={() => void testConnection()}
                  />
                  <SetButton
                    testID="next-model-modal-delete"
                    label={uiText("delete")}
                    tone="danger"
                    disabled={busy() || discovering()}
                    onPress={() => void deleteProvider(editingId()!)}
                  />
                </If>
              </View>
              <View style={{ ...row, gap: space[8] }}>
                <SetButton
                  label={uiText("cancel")}
                  disabled={busy() || discovering()}
                  onPress={() => editOpen.set(false)}
                />
                <SetButton
                  testID="next-model-modal-save"
                  label={uiText("save")}
                  tone="primary"
                  busy={busy()}
                  disabled={
                    busy() ||
                    discovering() ||
                    !name().trim() ||
                    !baseUrl().trim()
                  }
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
                label={uiText("addSourceProtocol")}
                style={{ flex: 1 }}
              >
                <SetSelect
                  label={uiText("addSourceProtocol")}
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
                editingProvider()?.hasApiKey && !clearSavedKey()
                  ? lang() === "zh"
                    ? "API Key（已配置，留空保持不变）"
                    : "API Key (configured, leave empty to keep existing)"
                  : uiText("sourceApiKey")
              }
              trailing={
                editingProvider()?.hasApiKey && !clearSavedKey() ? (
                  <SetButton
                    label={uiText("sourceApiKeyClear")}
                    tone="quiet"
                    size="sm"
                    onPress={() => {
                      clearSavedKey.set(true);
                      apiKey.set("");
                    }}
                  />
                ) : undefined
              }
            >
              <SetInput
                testID="next-model-key-input"
                label="API Key"
                value={apiKey()}
                placeholder={clearSavedKey() ? uiText("noApiKeySaved") : "sk-…"}
                mono
                masked
                onChange={(v) => {
                  apiKey.set(v);
                  if (v) clearSavedKey.set(false);
                }}
              />
            </SetFormField>

            <SetFormField
              label={
                lang() === "zh"
                  ? `启用模型 · ${modelsDraft().length}`
                  : `Enabled Models · ${modelsDraft().length}`
              }
              trailing={
                <SetButton
                  testID="next-model-modal-discover"
                  label={lang() === "zh" ? "自动探测模型" : "Discover Models"}
                  icon="refresh"
                  tone="quiet"
                  size="sm"
                  busy={discovering()}
                  disabled={busy() || discovering()}
                  onPress={() => void refreshOrDiscoverModels()}
                />
              }
            >
              <View style={{ gap: space[8] }}>
                <SetInput
                  testID="next-model-models-search"
                  label={uiText("searchModels")}
                  value={modelQuery()}
                  placeholder={uiText("searchModels")}
                  onChange={modelQuery.set}
                />
                <If
                  when={shownModels().length}
                  else={
                    <NextText variant="caption" tone="muted">
                      {catalog().length || modelsDraft().length
                        ? lang() === "zh"
                          ? "没有匹配的模型"
                          : "No models match"
                        : lang() === "zh"
                          ? "尚无模型目录 — 点「自动探测模型」拉取"
                          : "No catalog yet — use Discover Models to fetch it"}
                    </NextText>
                  }
                >
                  <Each of={shownModels()} key={(model) => model.id}>
                    {(model, idx) => (
                      <SetRow
                        divider={idx() > 0}
                        title={model().name || model().id}
                        description={
                          model().name === model().id ? undefined : model().id
                        }
                        descriptionMono
                        trailing={
                          <SetToggle
                            testID={`next-model-model-toggle:${model().id}`}
                            label={model().name || model().id}
                            checked={modelEnabled(model().id)}
                            onChange={(next) => toggleModel(model(), next)}
                          />
                        }
                      />
                    )}
                  </Each>
                </If>
              </View>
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

function NextSubscriptionDetailModal(props: {
  connectorId: string;
  connectors: readonly LlmConnector[];
  connections: readonly LlmConnection[];
  models: readonly LlmModel[];
  quotas: readonly LlmQuota[];
  refreshing: boolean;
  onRefresh: () => void;
  onReauth: () => void;
  onToggle: (id: string, enabled: boolean) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");
  const tab = signal<"models" | "connection">("models");
  const removingId = signal<string | undefined>(undefined);
  const busy = signal(false);
  const error = signal("");

  const connectorName = () =>
    props.connectors.find((cItem) => cItem.id === props.connectorId)?.name ??
    props.connectorId;

  async function removeConnection(id: string) {
    if (busy() || !host.can("llm.remove")) return;
    busy.set(true);
    error.set("");
    try {
      await host.call("llm", "remove", { id });
      removingId.set(undefined);
      if (props.connections.length <= 1) props.onClose();
    } catch (cause) {
      error.set(problemText(cause));
    } finally {
      busy.set(false);
    }
  }

  return (
    <Modal
      testID="next-model-sub-detail-modal"
      title={connectorName()}
      width={modalWidth}
      onClose={props.onClose}
      headerActions={
        <SegControl
          testID="next-model-sub-detail-tabs"
          value={tab()}
          options={[
            {
              value: "models" as const,
              label: uiText("models2"),
              meta: props.models.length,
            },
            {
              value: "connection" as const,
              label: uiText("sourceConnectionTab"),
            },
          ]}
          onChange={tab.set}
        />
      }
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
            <If when={host.can("llm.refresh")}>
              <SetButton
                label={uiText("refreshList")}
                icon="refresh"
                busy={props.refreshing}
                disabled={props.refreshing}
                onPress={props.onRefresh}
              />
            </If>
            <If when={host.can("llm.loginStart")}>
              <SetButton
                testID="next-model-sub-detail-reauth"
                label={uiText("signIn")}
                onPress={props.onReauth}
              />
            </If>
          </View>
          <SetButton label={uiText("close")} onPress={props.onClose} />
        </View>
      }
    >
      <View style={{ gap: space[12] }}>
        <If
          when={tab() === "models"}
          else={
            <View style={{ gap: space[12] }}>
              <SetSection title={uiText("sourceConnectionTab")}>
                <If
                  when={props.connections.length}
                  else={<SetRow description={uiText("addSourceNoModels")} />}
                >
                  <Each of={props.connections} key={(cItem) => cItem.id}>
                    {(conn, idx) => {
                      const quota = () =>
                        props.quotas.find(
                          (q) =>
                            q.connectionId === conn().id &&
                            q.quotaRevision === conn().quotaRevision,
                        );
                      const plan = () => quota()?.plan || conn().plan;
                      return (
                        <SetRow
                          divider={idx() > 0}
                          trailing={
                            <View style={{ ...row, gap: space[8] }}>
                              <If when={host.can("llm.setEnabled")}>
                                <SetToggle
                                  label={conn().label}
                                  checked={conn().state !== "disabled"}
                                  onChange={(next) =>
                                    props.onToggle(conn().id, next)
                                  }
                                />
                              </If>
                              <If when={host.can("llm.remove")}>
                                <If
                                  when={removingId() === conn().id}
                                  else={
                                    <SetButton
                                      testID={`next-model-sub-signout-${conn().id}`}
                                      label={uiText("signOut")}
                                      tone="danger"
                                      onPress={() => removingId.set(conn().id)}
                                    />
                                  }
                                >
                                  <SetButton
                                    testID={`next-model-sub-signout-confirm-${conn().id}`}
                                    label={uiText("confirmRemove")}
                                    tone="danger"
                                    busy={busy()}
                                    onPress={() =>
                                      void removeConnection(conn().id)
                                    }
                                  />
                                </If>
                              </If>
                            </View>
                          }
                        >
                          <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
                            <View
                              style={{
                                ...row,
                                gap: space[8],
                                flexWrap: "wrap",
                              }}
                            >
                              <NextText variant="body" weight={weight.medium}>
                                {conn().label}
                              </NextText>
                              <If when={plan()}>
                                {(p) => <SetPill label={p()} />}
                              </If>
                              <SetPill
                                label={conn().state}
                                tone={
                                  conn().state === "active"
                                    ? "green"
                                    : conn().state === "disabled"
                                      ? "muted"
                                      : "warning"
                                }
                              />
                            </View>
                            <If when={quota()?.windows.length}>
                              <Each of={quota()!.windows} key={(w) => w.kind}>
                                {(w) => (
                                  <View style={{ gap: space[4] }}>
                                    <SetProgressBar
                                      percent={w().used}
                                      label={`${w().kind} ${percentText(w().used)}`}
                                      tone={
                                        w().used >= 90
                                          ? "red"
                                          : w().used >= 70
                                            ? "warning"
                                            : "blue"
                                      }
                                    />
                                    <NextText variant="caption" tone="muted">
                                      {[
                                        `${w().kind}: ${uiText("modelQuotaUsed", { percent: percentText(w().used) })}`,
                                        w().resetsAt
                                          ? uiText("modelQuotaResetsAt", {
                                              time: localTime(w().resetsAt),
                                            })
                                          : undefined,
                                      ]
                                        .filter(Boolean)
                                        .join(" · ")}
                                    </NextText>
                                  </View>
                                )}
                              </Each>
                            </If>
                            <If when={conn().error}>
                              {(err) => (
                                <NextText variant="caption" tone="red">
                                  {llmProblemText(err())}
                                </NextText>
                              )}
                            </If>
                          </View>
                        </SetRow>
                      );
                    }}
                  </Each>
                </If>
              </SetSection>
              <If when={error()}>
                {(msg) => <SetStatusBanner tone="red" text={msg()} />}
              </If>
            </View>
          }
        >
          <SetSection title={`${uiText("models2")} · ${props.models.length}`}>
            <If
              when={props.models.length}
              else={
                <SetRow
                  description={
                    lang() === "zh"
                      ? "暂无可用模型"
                      : uiText("addSourceNoModels")
                  }
                />
              }
            >
              <Each of={props.models} key={(m) => m.id}>
                {(model, idx) => (
                  <SetRow
                    divider={idx() > 0}
                    title={model().name}
                    description={model().id}
                    descriptionMono
                    trailing={
                      <View style={{ ...row, gap: space[8] }}>
                        <NextText variant="caption" tone="muted" mono>
                          {formatContext(model().contextWindow)}
                        </NextText>
                        <SetPill
                          label={
                            model().available
                              ? uiText("addSourceWorking")
                              : model().reason
                                ? llmProblemText(model().reason!)
                                : uiText("addSourceUnavailable")
                          }
                          tone={model().available ? "green" : "red"}
                        />
                      </View>
                    }
                  />
                )}
              </Each>
            </If>
          </SetSection>
        </If>
      </View>
    </Modal>
  );
}
