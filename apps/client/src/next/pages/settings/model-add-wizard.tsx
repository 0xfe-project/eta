import type {
  LlmAccounts,
  LlmConnector,
  LlmModel,
  ProviderKind,
} from "@eta/client-contracts";
import type { SourcePreset } from "../../../shared/model-sources";
import type { Listing } from "../../../shared/source-setup";
import { modelSource } from "@eta/client-contracts";
import { cleanup, Clipboard, Image, signal, View } from "nsh";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { openExternalLink } from "../../../shared/browsers";
import {
  abilityTags,
  connectorHint,
  connectorKeyUrl,
  formatContext,
  keyLinkText,
  keyNote,
  llmProblemText,
  presetName,
  protocolName,
  SOURCE_GROUPS,
  sourcePresets,
  unsupportedReason,
} from "../../../shared/model-sources";
import { useDeviceLogin, useKeyLogin } from "../../../shared/source-login";
import {
  logoKey,
  tintedLogo,
  useSourceLogos,
} from "../../../shared/source-logos";
import { useSourceSetup } from "../../../shared/source-setup";
import { colors, nextElevation, row } from "../../../shared/theme";
import {
  border,
  control,
  icon,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, Modal, NextText } from "../../ui";
import {
  SetButton,
  SetFormField,
  SetInput,
  SetPill,
  SetRow,
  SetSection,
  SetSelect,
  SetStatusBanner,
} from "./settings-primitives";

const wizardWidth = 600;
const logoTileSize = control.lg;
const logoImgSize = icon.md;
const checkBoxSize = icon.md;
const contextColWidth = 56;
const stateColWidth = 96;
const pickerSearchMinWidth = 160;

export function SourceLogoTile(props: { name: string; svg?: string }) {
  const c = colors();
  const el = () => nextElevation(c());
  return (
    <View
      style={{
        width: logoTileSize,
        height: logoTileSize,
        borderRadius: radius.md,
        backgroundColor: el().card,
        borderWidth: border.hair,
        borderColor: c().border,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <If
        when={props.svg}
        else={
          <NextText variant="small" weight={weight.strong} tone="mutedInk">
            {props.name.slice(0, 1).toUpperCase()}
          </NextText>
        }
      >
        {(svg) => (
          <Image
            src={tintedLogo(svg(), c().ink)}
            fadeDuration={0}
            accessibilityLabel={props.name}
            style={{ width: logoImgSize, height: logoImgSize }}
          />
        )}
      </If>
    </View>
  );
}

/**
 * 3-step modal for adding API providers (via auto-discovery) and gateway subscriptions (via
 * device-code OAuth or gateway API key).
 */
export function NextAddSourceModal(props: {
  initialConnector?: string;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");
  const logo = useSourceLogos();

  const connectors = () =>
    host.section<LlmAccounts>("llm", "accounts")?.connectors ?? [];

  const initialPreset = (): SourcePreset | undefined => {
    if (!props.initialConnector) return undefined;
    const match = sourcePresets().find(
      (entry) =>
        "connector" in entry && entry.connector === props.initialConnector,
    );
    return (
      match ?? {
        id: props.initialConnector,
        group: "subscription",
        connector: props.initialConnector,
      }
    );
  };

  const {
    step,
    preset,
    baseUrl,
    kind,
    apiKey,
    error,
    listing,
    selected,
    signingIn,
    custom,
    name,
    keyRequired,
    connecting,
    saving,
    busy,
    pick: pickSource,
    connect,
    finish,
    back,
  } = useSourceSetup({
    initial: initialPreset(),
    onClose: () => props.onClose(),
  });
  const modelSearch = signal("");

  const connector = (): LlmConnector | undefined => {
    const current = preset();
    if (!current || !("connector" in current)) return undefined;
    return (
      connectors().find((candidate) => candidate.id === current.connector) ?? {
        id: current.connector,
        name: current.connector,
        flow: current.connector === "gemini" ? "api_key" : "oauth_device",
      }
    );
  };

  const title = () =>
    step() === 0 || preset() === undefined ? uiText("addModelSource") : name();

  const subtitle = () =>
    step() === 0
      ? uiText("pickWhereTheModelsComeFrom")
      : step() === 1
        ? connector()?.flow === "oauth_device"
          ? uiText("addSourceSignInHint")
          : uiText("addSourceConnectHint")
        : connector()
          ? uiText("addSourceAccountHint")
          : uiText("addSourceModelsHint");

  function pick(next: SourcePreset) {
    modelSearch.set("");
    pickSource(next);
  }

  let gatewaySubmit: (() => void) | undefined;
  const showBack = () =>
    !props.initialConnector && step() > 0 && !(step() === 2 && connector());

  const offered = () =>
    sourcePresets().filter(
      (entry) =>
        !("connector" in entry) ||
        connectors().some((item) => item.id === entry.connector),
    );

  const logoOf = (entry: SourcePreset) =>
    "connector" in entry
      ? logo(logoKey.connector(entry.connector))
      : entry.custom === "local"
        ? logo(logoKey.local)
        : entry.custom === undefined
          ? logo(logoKey.kind(entry.kind))
          : undefined;

  const groupTitle = (group: (typeof SOURCE_GROUPS)[number]) =>
    group === "subscription"
      ? uiText("subscriptions")
      : group === "key"
        ? uiText("providerApiKeys")
        : uiText("custom");

  const presetMeta = (entry: SourcePreset) => {
    if ("connector" in entry) {
      const conn = connectors().find((cItem) => cItem.id === entry.connector);
      return conn?.flow === "oauth_device"
        ? lang() === "zh"
          ? "OAuth / 设备码授权"
          : "OAuth / Device code"
        : "API Key";
    }
    if (entry.custom === "local") return uiText("localModelsHint");
    if (entry.custom === "endpoint") return uiText("openaiCompatibleHint");
    return entry.baseUrl;
  };

  return (
    <Modal
      testID="next-model-modal"
      title={title()}
      subtitle={subtitle()}
      width={wizardWidth}
      dismissible={!busy()}
      onBack={() => {
        if (showBack() && !busy()) {
          back();
          return true;
        }
        return false;
      }}
      onClose={props.onClose}
      footer={
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            flex: 1,
            gap: space[8],
          }}
        >
          <SetButton
            testID="next-model-wizard-cancel"
            label={uiText("cancel")}
            disabled={busy()}
            onPress={props.onClose}
          />
          <View style={{ ...row, gap: space[8] }}>
            <If when={showBack()}>
              <SetButton
                testID="next-model-wizard-back"
                label={uiText("addSourceBack")}
                disabled={busy()}
                onPress={back}
              />
            </If>
            <If when={step() === 1 && !connector()}>
              <SetButton
                testID="next-model-wizard-connect"
                label={uiText("addSourceConnect")}
                tone="primary"
                busy={connecting()}
                disabled={
                  busy() ||
                  (keyRequired() && apiKey().trim().length === 0) ||
                  baseUrl().trim().length === 0
                }
                onPress={connect}
              />
            </If>
            <If when={step() === 1 && connector()?.flow === "api_key"}>
              <SetButton
                testID="next-model-wizard-gateway-connect"
                label={uiText("addSourceConnect")}
                tone="primary"
                busy={connecting()}
                disabled={busy()}
                onPress={() => gatewaySubmit?.()}
              />
            </If>
            <If when={step() === 2}>
              <SetButton
                testID="next-model-wizard-done"
                label={uiText("addSourceDone")}
                tone="primary"
                busy={!connector() && saving()}
                disabled={!connector() && (selected().size === 0 || saving())}
                onPress={() => (connector() ? props.onClose() : finish())}
              />
            </If>
          </View>
        </View>
      }
    >
      <View style={{ gap: space[16] }}>
        {/* Step indicator */}
        <View
          testID="next-model-wizard-steps"
          style={{
            ...row,
            gap: space[8],
            borderBottomWidth: border.hair,
            borderColor: c().border,
            paddingBottom: space[12],
          }}
        >
          <Each
            of={[
              uiText("sourceStepSource"),
              uiText("sourceStepConnect"),
              uiText("sourceStepModels"),
            ]}
          >
            {(label, idx) => (
              <View style={{ ...row, gap: space[4], flex: 1 }}>
                <SetPill
                  label={idx() < step() ? "✓" : String(idx() + 1)}
                  tone={
                    idx() < step()
                      ? "green"
                      : idx() === step()
                        ? "blue"
                        : "muted"
                  }
                  mono
                />
                <NextText
                  variant="small"
                  weight={idx() === step() ? weight.strong : weight.regular}
                  tone={idx() === step() ? "ink" : "muted"}
                  lines={1}
                >
                  {label()}
                </NextText>
              </View>
            )}
          </Each>
        </View>

        {/* Step 0: Pick source */}
        <If when={step() === 0 || preset() === undefined}>
          <View style={{ gap: space[16] }}>
            <If when={offered().some((p) => p.group === "recommended")}>
              <SetSection title={uiText("sourceRecommended")}>
                <Each
                  of={offered().filter((p) => p.group === "recommended")}
                  key={(p) => p.id}
                >
                  {(entry, idx) => (
                    <SetRow
                      testID={`next-model-preset-${entry().id}`}
                      divider={idx() > 0}
                      leading={
                        <SourceLogoTile
                          name={presetName(entry(), connectors())}
                          svg={logoOf(entry())}
                        />
                      }
                      title={presetName(entry(), connectors())}
                      titleBadge={
                        <SetPill
                          label={uiText("sourceRecommended")}
                          tone="blue"
                        />
                      }
                      description={uiText("etasOwnGatewayOneKeyFor")}
                      onPress={() => pick(entry())}
                      trailing={<KubaiIcon name="right" sm tone="muted" />}
                    />
                  )}
                </Each>
              </SetSection>
            </If>

            <Each of={[...SOURCE_GROUPS]}>
              {(group) => (
                <If when={offered().some((p) => p.group === group())}>
                  <SetSection title={groupTitle(group())}>
                    <Each
                      of={offered().filter((p) => p.group === group())}
                      key={(p) => p.id}
                    >
                      {(entry, idx) => (
                        <SetRow
                          testID={`next-model-preset-${entry().id}`}
                          divider={idx() > 0}
                          leading={
                            <SourceLogoTile
                              name={presetName(entry(), connectors())}
                              svg={logoOf(entry())}
                            />
                          }
                          title={presetName(entry(), connectors())}
                          description={presetMeta(entry())}
                          descriptionMono={
                            !("connector" in entry()) && !("custom" in entry())
                          }
                          onPress={() => pick(entry())}
                          trailing={<KubaiIcon name="right" sm tone="muted" />}
                        />
                      )}
                    </Each>
                  </SetSection>
                </If>
              )}
            </Each>
          </View>
        </If>

        {/* Step 1: Connector (OAuth Device Code or Gateway API Key) */}
        <If when={step() === 1 ? connector() : undefined}>
          {(account) => (
            <If
              when={account().flow === "api_key"}
              else={
                <NextDeviceLogin
                  connector={account()}
                  onDone={() => step.set(2)}
                />
              }
            >
              <NextGatewayKeyForm
                connector={account()}
                onPendingChange={signingIn.set}
                bind={(submit) => {
                  gatewaySubmit = submit;
                }}
                onDone={() => step.set(2)}
              />
            </If>
          )}
        </If>

        {/* Step 1: API Provider / Custom / Local discovery form */}
        <If when={step() === 1 && preset() && !connector()}>
          <View style={{ gap: space[12] }}>
            <If
              when={custom() !== undefined}
              else={
                <SetFormField label={uiText("addSourceUrl")}>
                  <SetInput
                    testID="next-model-wizard-url-input"
                    label={uiText("addSourceUrl")}
                    value={baseUrl()}
                    mono
                    onChange={(v) => {
                      baseUrl.set(v);
                      error.set(undefined);
                    }}
                    onSubmit={connect}
                  />
                </SetFormField>
              }
            >
              <SetFormField label={uiText("addSourceUrl")}>
                <SetInput
                  testID="next-model-wizard-url-input"
                  label={uiText("addSourceUrl")}
                  value={baseUrl()}
                  placeholder="http://127.0.0.1:11434/v1"
                  mono
                  onChange={(v) => {
                    baseUrl.set(v);
                    error.set(undefined);
                  }}
                  onSubmit={connect}
                />
              </SetFormField>
            </If>

            <If when={custom() === "endpoint"}>
              <SetFormField label={uiText("addSourceProtocol")}>
                <SetSelect
                  testID="next-model-wizard-protocol-select"
                  label={uiText("addSourceProtocol")}
                  value={kind()}
                  fullWidth
                  options={[
                    {
                      value: "openai-compatible" as const,
                      label: protocolName("openai-compatible"),
                    },
                    {
                      value: "openai-responses" as const,
                      label: protocolName("openai-responses"),
                    },
                    {
                      value: "anthropic-messages" as const,
                      label: protocolName("anthropic-messages"),
                    },
                  ]}
                  onChange={(v) => kind.set(v as ProviderKind)}
                />
              </SetFormField>
            </If>

            <SetFormField
              label={
                custom() === undefined
                  ? uiText("addSourceKeyLabel", { name: name() })
                  : uiText("addSourceKeyOptional")
              }
              hint={keyNote(kind())}
            >
              <SetInput
                testID="next-model-wizard-key-input"
                label="API Key"
                value={apiKey()}
                placeholder="sk-…"
                mono
                masked
                onChange={(v) => {
                  apiKey.set(v);
                  error.set(undefined);
                }}
                onSubmit={connect}
              />
            </SetFormField>

            <If when={modelSource(kind())?.keysUrl}>
              {(url) => (
                <View style={{ alignSelf: "flex-start" }}>
                  <SetButton
                    label={keyLinkText(kind())}
                    icon="external"
                    tone="quiet"
                    onPress={() =>
                      void host.action(() => openExternalLink(url()))
                    }
                  />
                </View>
              )}
            </If>

            <If when={error()}>
              {(msg) => <SetStatusBanner tone="red" text={msg()} />}
            </If>
          </View>
        </If>

        {/* Step 2: Connector Account Ready */}
        <If when={step() === 2 ? connector() : undefined}>
          {(account) => <NextAccountReady connector={account()} />}
        </If>

        {/* Step 2: Discovered Model Picker */}
        <If when={step() === 2 && !connector() ? listing() : undefined}>
          {(list) => (
            <NextModelPicker
              listing={list()}
              search={modelSearch()}
              onSearch={modelSearch.set}
              selected={selected()}
              onToggle={(id, on) => {
                const next = new Set(selected());
                if (on) next.add(id);
                else next.delete(id);
                selected.set(next);
              }}
              onSelectAll={() =>
                selected.set(new Set(list().models.map((m) => m.id)))
              }
              onClearAll={() => selected.set(new Set())}
            />
          )}
        </If>

        <If when={step() === 2 ? error() : undefined}>
          {(msg) => <SetStatusBanner tone="red" text={msg()} />}
        </If>
      </View>
    </Modal>
  );
}

/**
 * Device-code OAuth login panel for subscription connectors (Codex, Grok).
 */
function NextDeviceLogin(props: {
  connector: LlmConnector;
  onDone: () => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const copied = signal(false);
  const device = useDeviceLogin(props.connector, () => props.onDone());
  const { login, starting, seconds, error } = device;

  function retry() {
    copied.set(false);
    device.start();
  }
  const hint = () => connectorHint(props.connector.id);

  return (
    <View testID="next-model-device-login" style={{ gap: space[12] }}>
      <NextText variant="small" tone="muted">
        {uiText("addSourceLoginInstructions")}
      </NextText>

      <If when={error() ? undefined : login()?.userCode}>
        {(code) => (
          <View
            testID="next-model-device-code"
            style={{
              ...row,
              justifyContent: "space-between",
              gap: space[12],
              paddingHorizontal: space[16],
              paddingVertical: space[12],
              borderRadius: radius.md,
              ...el().surfaceStyle,
            }}
          >
            <NextText
              variant="subtitle"
              weight={weight.bold}
              mono
              tracking="caps"
              style={{ userSelect: "text" }}
            >
              {code()}
            </NextText>
            <SetButton
              testID="next-model-device-copy-code"
              label={copied() ? uiText("copied") : uiText("addSourceCopyCode")}
              icon="copy"
              onPress={() =>
                void Clipboard.writeText(code()).then(() => copied.set(true))
              }
            />
          </View>
        )}
      </If>

      <If
        when={error()}
        else={
          <View style={{ ...row, flexWrap: "wrap", gap: space[12] }}>
            <SetButton
              testID="next-model-device-open-auth"
              label={uiText("addSourceOpenAuthorization")}
              icon="external"
              tone="primary"
              disabled={!login()?.url}
              onPress={() => {
                const url = login()?.url;
                if (url) void host.action(() => openExternalLink(url));
              }}
            />
            <SetPill
              busy
              tone="blue"
              label={
                login()
                  ? uiText("addSourceWaiting", {
                      minutes: Math.floor(seconds() / 60),
                      seconds: String(seconds() % 60).padStart(2, "0"),
                    })
                  : uiText("addSourceLoadingCode")
              }
            />
          </View>
        }
      >
        {(msg) => (
          <View style={{ gap: space[8] }}>
            <SetStatusBanner tone="red" text={msg()} />
            <View style={{ alignSelf: "flex-start" }}>
              <SetButton
                testID="next-model-device-retry"
                label={uiText("addSourceRetry")}
                icon="refresh"
                busy={starting()}
                onPress={retry}
              />
            </View>
          </View>
        )}
      </If>

      <If when={hint()}>
        {(text) => (
          <NextText variant="caption" tone="muted">
            {text()}
          </NextText>
        )}
      </If>
    </View>
  );
}

function NextGatewayKeyForm(props: {
  connector: LlmConnector;
  onPendingChange: (pending: boolean) => void;
  bind: (submit: (() => void) | undefined) => void;
  onDone: () => void;
}) {
  const host = useHost();
  const { apiKey, failure, save } = useKeyLogin(props.connector, {
    pending: (pending) => props.onPendingChange(pending),
    done: () => props.onDone(),
  });
  props.bind(save);
  cleanup(() => props.bind(undefined));

  const keyUrl = () => connectorKeyUrl(props.connector.id);
  const label = () =>
    uiText("addSourceKeyLabel", { name: props.connector.name });

  return (
    <View testID="next-model-gateway-key-form" style={{ gap: space[12] }}>
      <SetFormField
        label={label()}
        hint={connectorHint(props.connector.id)}
        error={failure()}
      >
        <SetInput
          testID="next-model-gateway-key-input"
          label={label()}
          value={apiKey()}
          placeholder="AIza…"
          mono
          masked
          invalid={Boolean(failure())}
          onChange={(v) => {
            apiKey.set(v);
            failure.set(undefined);
          }}
          onSubmit={save}
        />
      </SetFormField>
      <If when={keyUrl()}>
        {(url) => (
          <View style={{ alignSelf: "flex-start" }}>
            <SetButton
              label={uiText("addSourceGetKey")}
              icon="external"
              tone="quiet"
              onPress={() => void host.action(() => openExternalLink(url()))}
            />
          </View>
        )}
      </If>
    </View>
  );
}

function NextAccountReady(props: { connector: LlmConnector }) {
  const host = useHost();
  const models = () =>
    (host.section<LlmModel[]>("llm", "models") ?? []).filter(
      (model) => model.connector === props.connector.id,
    );

  return (
    <View testID="next-model-account-ready" style={{ gap: space[12] }}>
      <SetStatusBanner
        tone="green"
        text={
          models().length === 1
            ? uiText("addSourceAccountReadyOne", { name: props.connector.name })
            : uiText("addSourceAccountReady", {
                name: props.connector.name,
                count: models().length,
              })
        }
      />
      <If
        when={models().length}
        else={
          <NextText variant="small" tone="muted">
            {uiText("addSourceNoModels")}
          </NextText>
        }
      >
        <SetSection title={uiText("models2")}>
          <Each of={models()} key={(m) => m.id}>
            {(model, idx) => (
              <SetRow
                divider={idx() > 0}
                title={model().name}
                description={model().id}
                descriptionMono
                trailing={
                  <View style={{ ...row, gap: space[8] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      mono
                      style={{ width: contextColWidth, textAlign: "right" }}
                    >
                      {formatContext(model().contextWindow)}
                    </NextText>
                    <View
                      style={{
                        width: stateColWidth,
                        alignItems: "flex-end",
                      }}
                    >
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
                  </View>
                }
              />
            )}
          </Each>
        </SetSection>
      </If>
    </View>
  );
}

function NextModelPicker(props: {
  listing: Listing;
  search: string;
  onSearch: (next: string) => void;
  selected: ReadonlySet<string>;
  onToggle: (id: string, on: boolean) => void;
  onSelectAll: () => void;
  onClearAll: () => void;
}) {
  const c = colors();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");
  const matches = (model: { id: string; name?: string | undefined }) =>
    `${model.id} ${model.name ?? ""}`
      .toLowerCase()
      .includes(props.search.trim().toLowerCase());
  const models = () => props.listing.models.filter(matches);
  const unsupported = () => (props.listing.unsupported ?? []).filter(matches);

  return (
    <View testID="next-model-picker" style={{ gap: space[12] }}>
      <If
        when={
          props.listing.models.length > 0 ||
          (props.listing.unsupported?.length ?? 0) > 0
        }
        else={
          <SetStatusBanner tone="warning" text={uiText("addSourceNoModels")} />
        }
      >
        <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
          <SetInput
            testID="next-model-picker-search"
            label={uiText("addSourceSearch")}
            placeholder={uiText("addSourceSearch")}
            value={props.search}
            onChange={props.onSearch}
            style={{ flex: 1, minWidth: pickerSearchMinWidth }}
          />
          <SetPill
            label={uiText("addSourceSelected", { count: props.selected.size })}
            tone="blue"
            mono
          />
          <SetButton
            label={lang() === "zh" ? "全选" : "Select all"}
            tone="quiet"
            onPress={props.onSelectAll}
          />
          <SetButton
            label={lang() === "zh" ? "清空" : "Clear"}
            tone="quiet"
            onPress={props.onClearAll}
          />
        </View>

        <SetSection title={uiText("sourceStepModels")}>
          <If when={models().length === 0 && unsupported().length === 0}>
            <SetRow description={uiText("addSourceNoMatches")} />
          </If>
          <Each of={models()} key={(m) => m.id}>
            {(model, idx) => {
              const checked = () => props.selected.has(model().id);
              const tags = () => abilityTags(model());
              return (
                <SetRow
                  testID={`next-model-pick-${model().id}`}
                  divider={idx() > 0}
                  onPress={() => props.onToggle(model().id, !checked())}
                  leading={
                    <View
                      style={{
                        width: checkBoxSize,
                        height: checkBoxSize,
                        borderRadius: radius.sm,
                        borderWidth: border.hair,
                        borderColor: checked() ? c().button : c().strong,
                        backgroundColor: checked() ? c().button : "transparent",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <If when={checked()}>
                        <KubaiIcon name="check" sm tone="buttonInk" />
                      </If>
                    </View>
                  }
                  title={model().name ?? model().id}
                  titleBadge={
                    <View style={{ ...row, gap: space[4], flexWrap: "wrap" }}>
                      <If when={model().deprecated}>
                        <SetPill
                          label={uiText("addSourceDeprecated")}
                          tone="warning"
                        />
                      </If>
                      <Each of={tags()}>
                        {(tag) => <SetPill label={tag()} />}
                      </Each>
                    </View>
                  }
                  description={
                    model().name && model().name !== model().id
                      ? model().id
                      : undefined
                  }
                  descriptionMono
                  trailing={
                    <NextText variant="caption" tone="muted" mono>
                      {formatContext(model().contextWindow)}
                    </NextText>
                  }
                />
              );
            }}
          </Each>
          <Each of={unsupported()} key={(m) => m.id}>
            {(model, idx) => (
              <SetRow
                divider={models().length > 0 || idx() > 0}
                title={model().name ?? model().id}
                description={unsupportedReason(model())}
                style={{ opacity: opacity.disabled }}
              />
            )}
          </Each>
        </SetSection>
      </If>
    </View>
  );
}
