import type {
  EtaModelConfig,
  ProviderCheck,
  ProviderCheckResult,
  ProviderHeaders,
  ProviderInput,
  ProviderRefreshResult,
  ProviderSummary,
  ProvidersView,
} from "@eta/client-contracts";
import type { TextStyle } from "nsh";
import type { HeaderDraft, HeaderValidationError } from "./provider-connection";
import { providerLabel } from "@eta/client-contracts";
import { signal, View } from "nsh";
import {
  Button,
  colors,
  dialogWidth,
  Field,
  Fonts,
  grow,
  Icon,
  Label,
  Modal,
  monoFontFamily,
  row,
  SmoothScroll,
  textFaces,
  textStyle,
} from "../../../components";
import { StatusDot } from "../../../components/status-dot";
import { ToggleSwitch } from "../../../components/toggle-switch";
import {
  border,
  control,
  icon,
  space,
  weight,
} from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { Tabs } from "../../../ui";
import { createDismissable } from "../../../ui/behaviors";
import { LetterBox, PaneBack, SectionHeader, WarningLine } from "../section";
import { saveErrorText } from "./add-source-model";
import { logoKey, useSourceLogos } from "./logos";
import {
  buildProviderHeaders,
  draftsFromHeaders,
  formatHeadersSummary,
  MAX_PROVIDER_HEADERS,
  validateProviderUrl,
} from "./provider-connection";

/** The source's name field (narrower on phones) and the model search. */
const nameWidth = 200;
const phoneNameWidth = 160;
const searchWidth = 240;

interface ProviderSavePatch {
  name?: string;
  baseUrl?: string;
  apiKey?: string | null;
  headers?: ProviderHeaders | null;
  models?: EtaModelConfig[];
}

function buildSavePayload(
  current: ProviderSummary,
  patch: ProviderSavePatch,
): ProviderInput {
  const headers = "headers" in patch ? patch.headers : current.headers;
  return {
    id: current.id,
    name: "name" in patch ? patch.name : current.name,
    baseUrl: patch.baseUrl ?? current.baseUrl,
    kind: current.kind,
    ...(headers === undefined ? {} : { headers }),
    ...("apiKey" in patch && patch.apiKey !== undefined
      ? { apiKey: patch.apiKey }
      : {}),
    models: patch.models ?? current.models,
  };
}

let nextHeaderId = 1;
const allocHeaderId = () => nextHeaderId++;

export function ProviderDetail(props: {
  id: string;
  phone: boolean;
  onClose: () => void;
}) {
  const host = useHost();
  createDismissable({ onDismiss: props.onClose });
  const logo = useSourceLogos();
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();
  const config = () => host.section<ProvidersView>("providers", "config");
  const provider = () =>
    config()?.providers.find((item) => item.id === props.id);
  const catalog = signal<EtaModelConfig[]>(provider()?.models ?? []);
  const name = signal(provider()?.name ?? "");
  const busy = signal("");
  const check = signal<ProviderCheck | undefined>(undefined);
  const tab = signal<"models" | "connection">("models");
  const query = signal("");
  const advanced = signal(false);
  const removing = signal(false);

  const editingKey = signal(false);
  const keyDraft = signal("");
  const keyError = signal("");

  const editingUrl = signal(false);
  const urlDraft = signal("");
  const urlError = signal("");

  const editingHeaders = signal(false);
  const headerDrafts = signal<HeaderDraft[]>([]);
  const headersError = signal("");
  const headersErrorTarget = signal<
    { rowId: number; field: "name" | "value" } | undefined
  >(undefined);

  const candidates = () => {
    const found = new Map(catalog().map((model) => [model.id, model]));
    for (const model of provider()?.models ?? []) found.set(model.id, model);
    return [...found.values()];
  };
  const shown = () => {
    const needle = query().trim().toLowerCase();
    return needle
      ? candidates().filter((model) =>
          `${model.name ?? ""} ${model.id}`.toLowerCase().includes(needle),
        )
      : candidates();
  };
  const configured = (id: string) =>
    provider()?.models.some((model) => model.id === id) ?? false;

  async function refresh() {
    if (busy()) return;
    busy.set("refresh");
    const result = await host.action(() =>
      host.call<ProviderRefreshResult>("providers", "refresh", {
        id: props.id,
      }),
    );
    if (result) catalog.set(result.models);
    busy.set("");
  }

  async function test() {
    if (busy()) return;
    busy.set("check");
    const result = await host.action(() =>
      host.call<ProviderCheckResult>("providers", "check", { id: props.id }),
    );
    if (result) check.set(result.checks[props.id]);
    busy.set("");
  }

  async function toggle(model: EtaModelConfig, enabled: boolean) {
    const current = provider();
    const state = config();
    if (busy() || !current || !state) return;
    if (enabled === configured(model.id)) return;
    busy.set("toggle");
    await host.action(() =>
      host.call("providers", "save", {
        revision: state.revision,
        provider: buildSavePayload(current, {
          models: enabled
            ? [...current.models, model]
            : current.models.filter((entry) => entry.id !== model.id),
        }),
      }),
    );
    busy.set("");
  }

  async function remove() {
    const state = config();
    if (!state || busy()) return;
    busy.set("remove");
    const result = await host.action(() =>
      host.call("providers", "delete", {
        revision: state.revision,
        id: props.id,
      }),
    );
    busy.set("");
    if (result) props.onClose();
  }

  async function rename() {
    const current = provider();
    const state = config();
    const next = name().trim();
    if (busy() || !current || !state || !next || next === current.name) return;
    busy.set("rename");
    await host.action(() =>
      host.call("providers", "save", {
        revision: state.revision,
        provider: buildSavePayload(current, { name: next }),
      }),
    );
    busy.set("");
  }

  async function saveInline(
    busyKey: string,
    patch: ProviderSavePatch,
    options?: { resetCheck?: boolean },
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const current = provider();
    const state = config();
    if (busy() || !current || !state) return { ok: false, error: "" };
    busy.set(busyKey);
    try {
      await host.call("providers", "save", {
        revision: state.revision,
        provider: buildSavePayload(current, patch),
      });
      if (options?.resetCheck) check.set(undefined);
      return { ok: true };
    } catch (cause) {
      if (cause instanceof Error && cause.message === "config_changed")
        void host
          .call("providers", "reload", undefined, { silent: true })
          .catch(() => undefined);
      return { ok: false, error: saveErrorText(cause) };
    } finally {
      busy.set("");
    }
  }

  function openApiKey() {
    if (busy()) return;
    keyDraft.set("");
    keyError.set("");
    editingKey.set(true);
  }

  function cancelApiKey() {
    if (busy()) return;
    keyDraft.set("");
    keyError.set("");
    editingKey.set(false);
  }

  async function saveApiKey() {
    const next = keyDraft().trim();
    if (!next || busy()) return;
    keyError.set("");
    const result = await saveInline(
      "apiKey",
      { apiKey: next },
      { resetCheck: true },
    );
    if (result.ok) {
      keyDraft.set("");
      editingKey.set(false);
    } else if (result.error) {
      keyError.set(result.error);
    }
  }

  async function clearApiKey() {
    if (busy()) return;
    keyError.set("");
    const result = await saveInline(
      "clearKey",
      { apiKey: null },
      { resetCheck: true },
    );
    if (result.ok) {
      keyDraft.set("");
      editingKey.set(false);
    } else if (result.error) {
      keyError.set(result.error);
    }
  }

  function openUrl() {
    if (busy()) return;
    urlDraft.set(provider()?.baseUrl ?? "");
    urlError.set("");
    editingUrl.set(true);
  }

  function cancelUrl() {
    if (busy()) return;
    urlDraft.set("");
    urlError.set("");
    editingUrl.set(false);
  }

  async function saveUrl() {
    const current = provider();
    if (!current || busy()) return;
    const checked = validateProviderUrl(urlDraft());
    if (!checked.ok) {
      urlError.set(
        checked.reason === "too_long"
          ? uiText("sourceUrlTooLong")
          : uiText("sourceUrlInvalid"),
      );
      return;
    }
    if (checked.url === current.baseUrl) {
      urlError.set("");
      editingUrl.set(false);
      return;
    }
    urlError.set("");
    const result = await saveInline(
      "url",
      { baseUrl: checked.url },
      { resetCheck: true },
    );
    if (result.ok) {
      editingUrl.set(false);
    } else if (result.error) {
      urlError.set(result.error);
    }
  }

  function clearHeaderValidation() {
    headersError.set("");
    headersErrorTarget.set(undefined);
  }

  function openHeaders() {
    if (busy()) return;
    headerDrafts.set(draftsFromHeaders(provider()?.headers, allocHeaderId));
    clearHeaderValidation();
    editingHeaders.set(true);
  }

  function cancelHeaders() {
    if (busy()) return;
    headerDrafts.set([]);
    clearHeaderValidation();
    editingHeaders.set(false);
  }

  function patchHeader(id: number, change: Partial<HeaderDraft>) {
    clearHeaderValidation();
    headerDrafts.update((rows) =>
      rows.map((entry) => (entry.id === id ? { ...entry, ...change } : entry)),
    );
  }

  function addHeaderRow() {
    if (busy() || headerDrafts().length >= MAX_PROVIDER_HEADERS) return;
    clearHeaderValidation();
    headerDrafts.update((rows) => [
      ...rows,
      { id: allocHeaderId(), name: "", value: "" },
    ]);
  }

  function removeHeaderRow(id: number) {
    if (busy()) return;
    clearHeaderValidation();
    headerDrafts.update((rows) => rows.filter((entry) => entry.id !== id));
  }

  function clearAllHeaders() {
    if (busy()) return;
    clearHeaderValidation();
    headerDrafts.set([]);
  }

  function headerErrorDetails(error: HeaderValidationError): {
    message: string;
    target?: { rowId: number; field: "name" | "value" };
  } {
    switch (error.kind) {
      case "name_required":
        return {
          message: uiText("sourceHeaderNameRequired"),
          target: { rowId: error.rowId, field: "name" },
        };
      case "invalid_name":
        return {
          message: uiText("sourceHeaderInvalidName", { name: error.name }),
          target: { rowId: error.rowId, field: "name" },
        };
      case "duplicate_name":
        return {
          message: uiText("sourceHeaderDuplicate", { name: error.name }),
          target: { rowId: error.rowId, field: "name" },
        };
      case "value_newline":
        return {
          message: uiText("sourceHeaderValueNewline", { name: error.name }),
          target: { rowId: error.rowId, field: "value" },
        };
      case "value_too_long":
        return {
          message: uiText("sourceHeaderValueTooLong", { name: error.name }),
          target: { rowId: error.rowId, field: "value" },
        };
      case "too_many":
        return {
          message: uiText("sourceHeadersTooMany", { max: error.max }),
        };
    }
  }

  async function saveHeaders() {
    const current = provider();
    if (!current || busy()) return;
    const built = buildProviderHeaders(headerDrafts());
    if (!built.ok) {
      const details = headerErrorDetails(built.error);
      headersError.set(details.message);
      headersErrorTarget.set(details.target);
      return;
    }
    if (built.headers === null && current.headers === undefined) {
      clearHeaderValidation();
      editingHeaders.set(false);
      return;
    }
    clearHeaderValidation();
    const result = await saveInline(
      "headers",
      { headers: built.headers },
      { resetCheck: true },
    );
    if (result.ok) {
      editingHeaders.set(false);
    } else if (result.error) {
      headersError.set(result.error);
    }
  }

  const modelMeta = (model: EtaModelConfig) =>
    [
      model.contextWindow
        ? `${Math.round(model.contextWindow / 1000)}K context`
        : "",
      model.reasoning ? "Reasoning" : "",
      model.input?.includes("image") ? "Images" : "",
      model.reasoning
        ? uiText("modelThinking", {
            level: model.defaultThinking ?? uiText("modelThinkingDefault"),
          })
        : "",
      model.deprecated ? "Deprecated" : "",
    ]
      .filter(Boolean)
      .join(" · ");

  const preference = {
    ...row,
    minHeight: space[40],
    gap: space[16],
    paddingHorizontal: space[16],
    paddingVertical: space[8],
    borderBottomWidth: 1,
    borderColor: c().border,
  } as const;

  const editorSection = {
    paddingHorizontal: space[16],
    paddingVertical: space[12],
    gap: space[8],
    borderBottomWidth: 1,
    borderColor: c().border,
  } as const;

  const headerRow = (draft: () => HeaderDraft, index: () => number) => {
    const nameField = (style?: TextStyle) => (
      <Field
        label={uiText("sourceHeaderName")}
        placeholder={uiText("sourceHeaderNamePlaceholder")}
        value={draft().name}
        compact
        invalid={
          headersErrorTarget()?.rowId === draft().id &&
          headersErrorTarget()?.field === "name"
        }
        onChange={(value) => patchHeader(draft().id, { name: value })}
        style={{
          ...style,
          fontFamily: monoFontFamily(fonts()),
        }}
      />
    );
    const valueField = (style?: TextStyle) => (
      <Field
        label={uiText("sourceHeaderValue")}
        placeholder={uiText("sourceHeaderValuePlaceholder")}
        value={draft().value}
        compact
        invalid={
          headersErrorTarget()?.rowId === draft().id &&
          headersErrorTarget()?.field === "value"
        }
        onChange={(value) => patchHeader(draft().id, { value })}
        onSubmit={() => void saveHeaders()}
        style={{
          ...style,
          fontFamily: monoFontFamily(fonts()),
        }}
      />
    );
    const removeButton = () => (
      <Button
        label={uiText("sourceHeaderRemove", {
          name: draft().name.trim() || String(index() + 1),
        })}
        icon="close"
        iconOnly
        tone="ghost"
        size={control.md}
        disabled={!!busy()}
        onPress={() => removeHeaderRow(draft().id)}
      />
    );
    return (
      <If
        when={props.phone}
        else={
          <View style={{ ...row, gap: space[8], alignItems: "center" }}>
            {nameField({ flex: 2, minWidth: 0 })}
            {valueField({ flex: 3, minWidth: 0 })}
            {removeButton()}
          </View>
        }
      >
        <View
          style={{
            gap: space[4],
            paddingTop: index() > 0 ? space[8] : 0,
            borderTopWidth: index() > 0 ? 1 : 0,
            borderColor: c().border,
          }}
        >
          <View style={{ ...row, gap: space[8], alignItems: "center" }}>
            {nameField({ flex: 1, minWidth: 0 })}
            {removeButton()}
          </View>
          {valueField()}
        </View>
      </If>
    );
  };

  /** Removing the source: muted consequence copy plus one clear danger button. */
  const removeRow = () => (
    <If
      when={props.phone}
      else={
        <View
          style={{
            ...row,
            minHeight: space[40],
            gap: space[16],
            paddingHorizontal: space[16],
            paddingVertical: space[12],
            borderTopWidth: 1,
            borderColor: c().border,
          }}
        >
          <Label variant="small" tone="muted" style={{ flex: 1, minWidth: 0 }}>
            {uiText("agentsUsingTheseModelsWillNeed")}
          </Label>
          <Button
            label={uiText("removeThisSource")}
            icon="trash"
            tone="danger"
            disabled={!!busy()}
            style={{ gap: space[4], paddingHorizontal: space[12] }}
            onPress={() => removing.set(true)}
          />
        </View>
      }
    >
      <View
        style={{
          paddingHorizontal: space[16],
          paddingVertical: space[16],
          gap: space[8],
        }}
      >
        <Label variant="small" tone="muted">
          {uiText("agentsUsingTheseModelsWillNeed")}
        </Label>
        <Button
          label={uiText("removeThisSource")}
          icon="trash"
          tone="danger"
          size={control.lg}
          disabled={!!busy()}
          style={{
            width: "100%",
            justifyContent: "center",
            gap: space[4],
            paddingHorizontal: space[12],
          }}
          onPress={() => removing.set(true)}
        />
      </View>
    </If>
  );

  return (
    <View style={grow}>
      <SectionHeader
        title={provider() ? providerLabel(provider()!) : props.id}
        leading={
          <>
            <PaneBack onPress={props.onClose} />
            {/* The phone's header names the source by its logo too; the desktop pane does not. */}
            <If when={props.phone}>
              <LetterBox
                name={provider() ? providerLabel(provider()!) : props.id}
                logo={logo(logoKey.provider(props.id))}
              />
            </If>
          </>
        }
        phone={props.phone}
      >
        <If when={check()}>
          <View style={{ ...row, gap: space[4] }}>
            <StatusDot
              color={check()?.state === "ok" ? c().green : c().warning}
            />
            <Label variant="small" tone="mutedInk">
              {check()?.state === "ok"
                ? uiText("sourceWorking")
                : check()?.state === "invalid_key"
                  ? uiText("sourceKeyRefused")
                  : uiText("sourceUnreachable")}
            </Label>
          </View>
        </If>
        <Button
          label={uiText("check")}
          disabled={!!busy() && busy() !== "check"}
          busy={busy() === "check"}
          style={{ paddingHorizontal: space[12] }}
          onPress={() => void test()}
        />
      </SectionHeader>
      <Tabs
        value={tab()}
        stretch={props.phone}
        options={[
          {
            value: "models" as const,
            label: uiText("models2"),
            count: props.phone ? undefined : (provider()?.models.length ?? 0),
          },
          {
            value: "connection" as const,
            label: uiText("sourceConnectionTab"),
          },
        ]}
        onChange={tab.set}
      />
      <If when={check()?.error}>
        <Label
          tone="red"
          variant="small"
          style={{
            paddingHorizontal: space[16],
            paddingVertical: space[8],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          {problemText(check()?.error ?? "")}
        </Label>
      </If>
      <If
        when={tab() === "models"}
        else={
          <>
            <SmoothScroll style={grow} scrollbar={false}>
              <View style={preference}>
                <Label style={{ flex: 1, minWidth: 0 }}>{uiText("name")}</Label>
                <Field
                  label={uiText("name")}
                  value={name()}
                  onChange={name.set}
                  onSubmit={() => void rename()}
                  onBlur={() => void rename()}
                  style={{
                    width: props.phone ? phoneNameWidth : nameWidth,
                    height: space[24],
                    ...textStyle(type("small")),
                    paddingHorizontal: space[12],
                    paddingVertical: space[4],
                    borderColor: c().strong,
                  }}
                />
              </View>
              <If
                when={editingKey()}
                else={
                  <View style={preference}>
                    <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                      <Label>{uiText("sourceApiKey")}</Label>
                      <Label variant="small" tone="muted">
                        {provider()?.hasApiKey
                          ? uiText("apiKeySavedOnTheHost")
                          : uiText("noApiKeySaved")}
                      </Label>
                    </View>
                    <Button
                      label={uiText("settingsChange")}
                      accessibilityLabel={uiText("sourceApiKeyChange")}
                      disabled={!!busy()}
                      style={{ paddingHorizontal: space[12] }}
                      onPress={openApiKey}
                    />
                  </View>
                }
              >
                <View style={editorSection}>
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      gap: space[8],
                    }}
                  >
                    <Label>{uiText("sourceApiKey")}</Label>
                    <Label variant="small" tone="muted">
                      {provider()?.hasApiKey
                        ? uiText("apiKeySavedOnTheHost")
                        : uiText("noApiKeySaved")}
                    </Label>
                  </View>
                  <Field
                    label={uiText("sourceApiKeyNew")}
                    placeholder={uiText("sourceApiKeyPlaceholder")}
                    value={keyDraft()}
                    masked
                    autoFocus
                    compact
                    invalid={!!keyError()}
                    onChange={(value) => {
                      keyDraft.set(value);
                      keyError.set("");
                    }}
                    onSubmit={() => void saveApiKey()}
                    style={{ fontFamily: monoFontFamily(fonts()) }}
                  />
                  <If when={keyError()}>
                    <Label variant="small" tone="red">
                      {keyError()}
                    </Label>
                  </If>
                  <View
                    style={{
                      ...row,
                      gap: space[8],
                      flexWrap: "wrap",
                      justifyContent: "flex-end",
                    }}
                  >
                    <If when={provider()?.hasApiKey}>
                      <Button
                        label={uiText("sourceApiKeyClear")}
                        tone="danger"
                        disabled={!!busy()}
                        busy={busy() === "clearKey"}
                        style={{ paddingHorizontal: space[12] }}
                        onPress={() => void clearApiKey()}
                      />
                      <View style={{ flex: 1 }} />
                    </If>
                    <Button
                      label={uiText("cancel")}
                      accessibilityLabel={uiText("sourceApiKeyCancel")}
                      disabled={!!busy()}
                      style={{ paddingHorizontal: space[12] }}
                      onPress={cancelApiKey}
                    />
                    <Button
                      label={uiText("save")}
                      accessibilityLabel={uiText("sourceApiKeySave")}
                      tone="primary"
                      disabled={!!busy() || !keyDraft().trim()}
                      busy={busy() === "apiKey"}
                      style={{ paddingHorizontal: space[12] }}
                      onPress={() => void saveApiKey()}
                    />
                  </View>
                </View>
              </If>
              <View
                role="button"
                accessibilityLabel={uiText("sourceAdvanced")}
                accessibilityState={{ expanded: advanced() }}
                onPress={() => advanced.set(!advanced())}
                hoverStyle={{ backgroundColor: c().selected }}
                style={{ ...preference, gap: space[8], cursor: "pointer" }}
              >
                <Icon
                  name={advanced() ? "down" : "right"}
                  size={icon.sm}
                  tone="mutedInk"
                />
                <Label>{uiText("sourceAdvanced")}</Label>
              </View>
              <If when={advanced()}>
                <If
                  when={editingUrl()}
                  else={
                    <View style={preference}>
                      <Label style={{ flexShrink: 0 }}>
                        {uiText("sourceUrl")}
                      </Label>
                      <Label
                        variant="small"
                        lines={1}
                        tone="mutedInk"
                        style={{
                          flex: 1,
                          minWidth: 0,
                          textAlign: "right",
                          fontFamily: monoFontFamily(fonts()),
                        }}
                      >
                        {provider()?.baseUrl ?? ""}
                      </Label>
                      <Button
                        label={uiText("settingsChange")}
                        accessibilityLabel={uiText("sourceUrlChange")}
                        disabled={!!busy()}
                        style={{ paddingHorizontal: space[12] }}
                        onPress={openUrl}
                      />
                    </View>
                  }
                >
                  <View style={editorSection}>
                    <Label>{uiText("sourceUrl")}</Label>
                    <Field
                      label={uiText("sourceUrl")}
                      placeholder="https://example.com/v1"
                      value={urlDraft()}
                      autoFocus
                      compact
                      invalid={!!urlError()}
                      onChange={(value) => {
                        urlDraft.set(value);
                        urlError.set("");
                      }}
                      onSubmit={() => void saveUrl()}
                      style={{ fontFamily: monoFontFamily(fonts()) }}
                    />
                    <If when={urlError()}>
                      <Label variant="small" tone="red">
                        {urlError()}
                      </Label>
                    </If>
                    <View
                      style={{
                        ...row,
                        gap: space[8],
                        justifyContent: "flex-end",
                      }}
                    >
                      <Button
                        label={uiText("cancel")}
                        accessibilityLabel={uiText("sourceUrlCancel")}
                        disabled={!!busy()}
                        style={{ paddingHorizontal: space[12] }}
                        onPress={cancelUrl}
                      />
                      <Button
                        label={uiText("save")}
                        accessibilityLabel={uiText("sourceUrlSave")}
                        tone="primary"
                        disabled={!!busy() || !urlDraft().trim()}
                        busy={busy() === "url"}
                        style={{ paddingHorizontal: space[12] }}
                        onPress={() => void saveUrl()}
                      />
                    </View>
                  </View>
                </If>
                <If
                  when={editingHeaders()}
                  else={
                    <View style={preference}>
                      <Label style={{ flexShrink: 0 }}>
                        {uiText("sourceHeaders")}
                      </Label>
                      <Label
                        variant="small"
                        lines={2}
                        tone="mutedInk"
                        style={{ flex: 1, minWidth: 0, textAlign: "right" }}
                      >
                        {formatHeadersSummary(provider()?.headers, {
                          none: uiText("sourceNoHeaders"),
                          suppressed: uiText("sourceHeaderSuppressed"),
                        })}
                      </Label>
                      <Button
                        label={uiText("settingsChange")}
                        accessibilityLabel={uiText("sourceHeadersChange")}
                        disabled={!!busy()}
                        style={{ paddingHorizontal: space[12] }}
                        onPress={openHeaders}
                      />
                    </View>
                  }
                >
                  <View style={editorSection}>
                    <View style={{ gap: space[2] }}>
                      <Label>{uiText("sourceHeaders")}</Label>
                      <Label variant="small" tone="muted">
                        {uiText("sourceHeadersHint")}
                      </Label>
                    </View>
                    <If
                      when={headerDrafts().length}
                      else={
                        <Label variant="small" tone="muted">
                          {uiText("sourceHeadersEmpty")}
                        </Label>
                      }
                    >
                      <View style={{ gap: space[8] }}>
                        <Each of={headerDrafts()} key={(draft) => draft.id}>
                          {(draft, index) => headerRow(draft, index)}
                        </Each>
                      </View>
                    </If>
                    <If when={headersError()}>
                      <Label variant="small" tone="red">
                        {headersError()}
                      </Label>
                    </If>
                    <View
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        flexWrap: "wrap",
                        gap: space[8],
                        paddingTop: space[4],
                      }}
                    >
                      <View style={{ ...row, gap: space[8] }}>
                        <Button
                          label={uiText("sourceHeaderAdd")}
                          icon="plus"
                          disabled={
                            !!busy() ||
                            headerDrafts().length >= MAX_PROVIDER_HEADERS
                          }
                          style={{ paddingHorizontal: space[12] }}
                          onPress={addHeaderRow}
                        />
                        <If when={headerDrafts().length > 0}>
                          <Button
                            label={uiText("sourceHeadersClearAll")}
                            tone="ghost"
                            disabled={!!busy()}
                            onPress={clearAllHeaders}
                          />
                        </If>
                      </View>
                      <View style={{ ...row, gap: space[8] }}>
                        <Button
                          label={uiText("cancel")}
                          accessibilityLabel={uiText("sourceHeadersCancel")}
                          disabled={!!busy()}
                          style={{ paddingHorizontal: space[12] }}
                          onPress={cancelHeaders}
                        />
                        <Button
                          label={uiText("save")}
                          accessibilityLabel={uiText("sourceHeadersSave")}
                          tone="primary"
                          disabled={!!busy()}
                          busy={busy() === "headers"}
                          style={{ paddingHorizontal: space[12] }}
                          onPress={() => void saveHeaders()}
                        />
                      </View>
                    </View>
                  </View>
                </If>
              </If>
              <If when={props.phone}>{removeRow()}</If>
            </SmoothScroll>
            <If when={!props.phone}>{removeRow()}</If>
          </>
        }
      >
        <View
          style={{
            ...row,
            gap: space[8],
            paddingHorizontal: space[16],
            paddingVertical: space[8],
            flexShrink: 0,
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <View
            style={{
              ...row,
              height: space[24],
              gap: space[8],
              paddingHorizontal: space[12],
              borderWidth: 1,
              borderColor: c().strong,
              ...(props.phone
                ? { flex: 1, minWidth: 0 }
                : { width: searchWidth }),
            }}
          >
            <Icon name="search" size={icon.sm} tone="muted" />
            <Field
              label={uiText("searchModels")}
              placeholder={uiText("searchModels")}
              value={query()}
              onChange={query.set}
              style={{
                flex: 1,
                height: control.sm - 2 * border.hair,
                paddingHorizontal: 0,
                paddingVertical: space[4],
                borderWidth: 0,
                ...textStyle(type("small")),
              }}
            />
          </View>
          <If when={!props.phone}>
            <View style={grow} />
          </If>
          <Button
            label={uiText("refreshList")}
            icon="refresh"
            spinIcon
            disabled={!!busy() && busy() !== "refresh"}
            busy={busy() === "refresh"}
            style={{ gap: space[4], paddingHorizontal: space[12] }}
            onPress={() => void refresh()}
          />
        </View>
        <SmoothScroll style={grow} scrollbar={false}>
          <Each of={shown()} key={(model) => model.id}>
            {(model) => (
              <View
                style={{
                  ...row,
                  gap: space[8],
                  paddingHorizontal: space[16],
                  paddingVertical: space[8],
                  borderBottomWidth: 1,
                  borderColor: c().border,
                }}
              >
                <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                  <Label
                    weight={weight.regular}
                    tone={configured(model().id) ? "ink" : "muted"}
                  >
                    {model().name ?? model().id}
                  </Label>
                  <If
                    when={model().delisted}
                    else={
                      <Label variant="small" tone="muted">
                        {modelMeta(model())}
                      </Label>
                    }
                  >
                    <WarningLine text={uiText("modelDelisted")} />
                  </If>
                </View>
                <ToggleSwitch
                  label={model().name ?? model().id}
                  checked={configured(model().id)}
                  disabled={!!busy()}
                  onChange={(checked) => void toggle(model(), checked)}
                />
              </View>
            )}
          </Each>
          <If when={!shown().length}>
            <Label variant="small" tone="muted" style={{ padding: space[16] }}>
              {query().trim()
                ? uiText("noMatchingModels")
                : uiText("refreshTheListToFindModels")}
            </Label>
          </If>
        </SmoothScroll>
      </If>
      <If when={removing()}>
        <Modal
          title={uiText("removeThisSource2")}
          phone={props.phone}
          sheet={props.phone}
          width={props.phone ? undefined : dialogWidth.md}
          modalFocus
          overPhoneNavigation
          dismissible={busy() !== "remove"}
          onClose={() => {
            if (busy() !== "remove") removing.set(false);
          }}
        >
          <View style={{ padding: space[16], gap: space[12] }}>
            <Label>{uiText("agentsUsingTheseModelsWillNeed")}</Label>
            <View style={{ ...row, gap: space[8], justifyContent: "flex-end" }}>
              <Button
                label={uiText("cancel")}
                disabled={!!busy()}
                onPress={() => removing.set(false)}
              />
              <Button
                label={uiText("removeSource")}
                tone="danger"
                busy={busy() === "remove"}
                disabled={!!busy()}
                onPress={() => void remove()}
              />
            </View>
          </View>
        </Modal>
      </If>
    </View>
  );
}
