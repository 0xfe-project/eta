import type { MarketSource } from "@eta/client-contracts";
import { signal, View, windowSize } from "nsh";
import { uiText } from "../../../i18n";
import {
  NEXT_DESKTOP_WIDTH,
  NEXT_PHONE_WIDTH,
} from "../../../shared/next-responsive";
import { usePluginMarketSettings } from "../../../shared/plugin-market-settings";
import { row } from "../../../shared/theme";
import { space } from "../../../shared/tokens";
import { Modal, NextEmptyState, NextListSkeleton, NextText } from "../../ui";
import { NextSpinner } from "../chat/process-step";
import {
  SetButton,
  SetFormField,
  SetInput,
  SetPill,
  SetRow,
  SetSection,
  SetSectionIntro,
  SetStatusBanner,
  SetToggle,
} from "./settings-primitives";

const modalWidth = 480;
const confirmModalWidth = 420;

export function PluginsSettingsSection(props: {
  onNavigatePlugins?: () => void;
  onNavigateMarket?: () => void;
}) {
  const ctrl = usePluginMarketSettings();
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const isCompact = () => windowSize().width < NEXT_DESKTOP_WIDTH;
  const addOpen = signal(false);
  const keyModalOpen = signal(false);
  const proxyExpandedOverride = signal(false);
  const removeTarget = signal<MarketSource | undefined>(undefined);

  const proxyExpanded = () =>
    proxyExpandedOverride() ||
    Boolean(ctrl.savedProxy()) ||
    Boolean(ctrl.proxyError());

  function toggleProxySection(enabled: boolean) {
    if (enabled) {
      proxyExpandedOverride.set(true);
      return;
    }
    proxyExpandedOverride.set(false);
    if (ctrl.savedProxy()) {
      void ctrl.clearProxy();
    } else {
      ctrl.setProxyDraft("");
    }
  }

  function openAddModal() {
    ctrl.sourceName.set("");
    ctrl.sourceUrl.set("");
    ctrl.sourceError.set("");
    addOpen.set(true);
  }

  function closeAddModal() {
    if (ctrl.pendingAction() === "add") return;
    ctrl.sourceError.set("");
    addOpen.set(false);
  }

  async function submitAdd() {
    if (await ctrl.addSource()) {
      addOpen.set(false);
    }
  }

  function openKeyModal() {
    ctrl.keyError.set("");
    ctrl.keyDraft.set("");
    keyModalOpen.set(true);
  }

  function closeKeyModal() {
    if (ctrl.pendingAction() === "keySave") return;
    ctrl.keyError.set("");
    ctrl.keyDraft.set("");
    keyModalOpen.set(false);
  }

  async function submitKey() {
    if (await ctrl.saveComposioKey()) {
      keyModalOpen.set(false);
    }
  }

  function closeRemoveModal() {
    const target = removeTarget();
    if (target && ctrl.pendingAction() === `remove:${target.url}`) return;
    ctrl.sourceError.set("");
    removeTarget.set(undefined);
  }

  async function confirmRemove() {
    const target = removeTarget();
    if (!target) return;
    if (await ctrl.removeSource(target.url)) {
      removeTarget.set(undefined);
    }
  }

  return (
    <View testID="next-settings-plugins" style={{ gap: space[24] }}>
      <If
        when={
          isPhone() &&
          Boolean(props.onNavigatePlugins || props.onNavigateMarket)
        }
        else={
          <SetSectionIntro
            description={uiText("pluginsSourcesHint")}
            action={
              props.onNavigatePlugins || props.onNavigateMarket ? (
                <View
                  style={{
                    ...row,
                    gap: space[4],
                    flexWrap: "wrap",
                    justifyContent: "flex-end",
                  }}
                >
                  {props.onNavigatePlugins ? (
                    <SetButton
                      testID="next-plugins-open-page-btn"
                      label={uiText("pluginsOpenPage")}
                      tone="secondary"
                      icon="external"
                      onPress={props.onNavigatePlugins}
                    />
                  ) : null}
                  {props.onNavigateMarket ? (
                    <SetButton
                      testID="next-plugins-open-market-btn"
                      label={uiText("pluginMarket")}
                      tone="quiet"
                      icon="globe"
                      onPress={props.onNavigateMarket}
                    />
                  ) : null}
                </View>
              ) : undefined
            }
          />
        }
      >
        <View style={{ gap: space[12] }}>
          <NextText variant="small" tone="muted">
            {uiText("pluginsSourcesHint")}
          </NextText>
          <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
            {props.onNavigatePlugins ? (
              <SetButton
                testID="next-plugins-open-page-btn"
                label={uiText("pluginsOpenPage")}
                tone="secondary"
                icon="external"
                onPress={props.onNavigatePlugins}
              />
            ) : null}
            {props.onNavigateMarket ? (
              <SetButton
                testID="next-plugins-open-market-btn"
                label={uiText("pluginMarket")}
                tone="quiet"
                icon="globe"
                onPress={props.onNavigateMarket}
              />
            ) : null}
          </View>
        </View>
      </If>

      <SetSection
        searchRowId="plugins-list"
        testID="next-plugins-sources-section"
        title={uiText("pluginsSourcesTitle")}
        trailing={
          <SetButton
            testID="next-plugins-add-source-btn"
            label={uiText("pluginsAddSource")}
            tone="secondary"
            icon="plus"
            disabled={ctrl.loadStatus() !== "ready" || ctrl.isBusy()}
            onPress={openAddModal}
          />
        }
      >
        <If
          when={ctrl.loadStatus() === "ready" && ctrl.sources().length > 0}
          else={
            <NextEmptyState
              testID="next-settings-plugins-empty"
              size="card"
              status={ctrl.emptyStatus()}
              loading={
                <NextListSkeleton
                  label={uiText("loadingPluginSources")}
                  compact
                  rows={2}
                  style={{
                    paddingHorizontal: space[8],
                    paddingVertical: space[12],
                  }}
                />
              }
              error={{
                title: uiText("pluginSourcesDidNotLoad"),
                description: ctrl.loadError() || undefined,
                retry: () => void ctrl.reload(),
                retrying: ctrl.retrying(),
                retryTestID: "next-settings-plugins-retry",
              }}
              empty={{
                icon: "plugins",
                title: uiText("pluginsNoSources"),
                description: uiText("pluginsNoSourcesHint"),
                actions: [
                  {
                    label: uiText("pluginsAddSource"),
                    icon: "plus",
                    testID: "next-settings-plugins-empty-add",
                    onPress: openAddModal,
                  },
                ],
              }}
            />
          }
        >
          <Each of={ctrl.sources()} key={(s) => s.url}>
            {(item, idx) => {
              const sourceTitle = () => item().name || item().url;
              const isComposio = () => item().kind === "composio";
              const needsKey = () => isComposio() && ctrl.hasKey() === false;
              const toggleAction = () => `toggle:${item().url}`;
              const removeAction = () => `remove:${item().url}`;

              return (
                <SetRow
                  testID={`next-plugins-source-row-${idx()}`}
                  divider={idx() > 0}
                  style={
                    isCompact()
                      ? {
                          flexWrap: "wrap",
                          rowGap: space[8],
                          alignItems: "center",
                        }
                      : undefined
                  }
                  title={sourceTitle()}
                  titleBadge={
                    <View style={{ ...row, gap: space[4], flexWrap: "wrap" }}>
                      <SetPill
                        label={
                          isComposio()
                            ? uiText("pluginsSourceBuiltIn")
                            : uiText("pluginsSourceGit")
                        }
                        tone="muted"
                      />
                      <If when={isComposio() && ctrl.hasKey() === undefined}>
                        <NextSpinner
                          testID="next-plugins-composio-row-spinner"
                          tone="muted"
                        />
                      </If>
                      <If when={needsKey()}>
                        <SetPill
                          label={uiText("composioKeyNone")}
                          tone="warning"
                        />
                      </If>
                    </View>
                  }
                  description={
                    needsKey()
                      ? uiText("composioKeyHint")
                      : !isComposio() && item().name
                        ? item().url
                        : undefined
                  }
                  descriptionMono={!isComposio()}
                  trailing={
                    <View
                      style={{
                        ...row,
                        gap: space[8],
                        flexWrap: "wrap",
                        justifyContent: isCompact() ? "flex-start" : "flex-end",
                      }}
                    >
                      <If when={ctrl.pendingAction() === toggleAction()}>
                        <NextSpinner
                          testID={`next-plugins-toggle-spinner-${idx()}`}
                          tone="muted"
                        />
                      </If>
                      <If
                        when={isComposio()}
                        else={
                          <>
                            <SetToggle
                              testID={`next-plugins-source-toggle-${idx()}`}
                              label={uiText("pluginsSourceEnabled", {
                                name: sourceTitle(),
                              })}
                              checked={item().enabled}
                              disabled={ctrl.isBusy()}
                              onChange={(enabled) =>
                                void ctrl.toggleSource(item().url, enabled)
                              }
                            />
                            <SetButton
                              testID={`next-plugins-source-remove-${idx()}`}
                              label={uiText("pluginsRemove")}
                              accessibilityLabel={uiText(
                                "pluginsRemoveSource",
                                {
                                  name: sourceTitle(),
                                },
                              )}
                              tone="quiet"
                              busy={ctrl.pendingAction() === removeAction()}
                              disabled={ctrl.isBusy()}
                              onPress={() => {
                                ctrl.sourceError.set("");
                                removeTarget.set(item());
                              }}
                            />
                          </>
                        }
                      >
                        <If
                          when={ctrl.hasKey() === true}
                          else={
                            <SetButton
                              testID="next-plugins-composio-setup-btn"
                              label={uiText("composioKeySetup")}
                              tone="primary"
                              disabled={
                                ctrl.hasKey() === undefined || ctrl.isBusy()
                              }
                              onPress={openKeyModal}
                            />
                          }
                        >
                          <SetButton
                            testID="next-plugins-composio-change-btn"
                            label={uiText("composioKeyChange")}
                            tone="quiet"
                            disabled={ctrl.isBusy()}
                            onPress={openKeyModal}
                          />
                          <SetButton
                            testID="next-plugins-composio-clear-btn"
                            label={uiText("composioKeyClear")}
                            tone="danger"
                            busy={ctrl.pendingAction() === "keyClear"}
                            disabled={ctrl.isBusy()}
                            onPress={() => void ctrl.clearComposioKey()}
                          />
                          <SetToggle
                            testID={`next-plugins-source-toggle-${idx()}`}
                            label={uiText("pluginsSourceEnabled", {
                              name: sourceTitle(),
                            })}
                            checked={item().enabled}
                            disabled={ctrl.isBusy()}
                            onChange={(enabled) =>
                              void ctrl.toggleSource(item().url, enabled)
                            }
                          />
                        </If>
                      </If>
                    </View>
                  }
                />
              );
            }}
          </Each>
        </If>
      </SetSection>

      <If when={!addOpen() && !removeTarget() ? ctrl.sourceError() : ""}>
        {(msg) => <SetStatusBanner tone="red" text={msg()} />}
      </If>

      <If when={ctrl.noticeFor("source")}>
        {(msg) => <SetStatusBanner tone="green" text={msg()} />}
      </If>

      <If when={!keyModalOpen() ? ctrl.keyError() : ""}>
        {(msg) => <SetStatusBanner tone="red" text={msg()} />}
      </If>

      <If when={ctrl.noticeFor("key")}>
        {(msg) => <SetStatusBanner tone="green" text={msg()} />}
      </If>

      <If when={ctrl.settings()}>
        <SetSection
          testID="next-plugins-network-section"
          title={uiText("pluginsNetworkCacheTitle")}
        >
          <SetRow
            title={uiText("pluginsProxyTitle")}
            description={uiText("pluginsProxyHint")}
            trailing={
              <SetToggle
                testID="next-plugins-proxy-toggle"
                label={uiText("pluginsProxyTitle")}
                checked={proxyExpanded()}
                disabled={ctrl.isBusy()}
                onChange={toggleProxySection}
              />
            }
          />
          <If when={proxyExpanded()}>
            <View
              style={{
                paddingHorizontal: space[16],
                paddingBottom: space[12],
                gap: space[8],
              }}
            >
              <View style={{ ...row, gap: space[8] }}>
                <SetInput
                  testID="next-plugins-proxy-input"
                  label={uiText("pluginsProxy")}
                  value={ctrl.proxyDraft()}
                  placeholder="https://mirror.example.com"
                  mono
                  invalid={Boolean(ctrl.proxyError())}
                  onChange={ctrl.setProxyDraft}
                  onSubmit={() => void ctrl.saveProxy()}
                  style={{ flex: 1, minWidth: 0 }}
                />
                <SetButton
                  testID="next-plugins-proxy-save"
                  label={uiText("save")}
                  tone="primary"
                  busy={
                    ctrl.pendingAction() === "proxySave" &&
                    !ctrl.clearingProxy()
                  }
                  disabled={
                    (!ctrl.proxyDirty() &&
                      !(
                        ctrl.pendingAction() === "proxySave" &&
                        !ctrl.clearingProxy()
                      )) ||
                    (ctrl.isBusy() &&
                      !(
                        ctrl.pendingAction() === "proxySave" &&
                        !ctrl.clearingProxy()
                      ))
                  }
                  onPress={() => void ctrl.saveProxy()}
                />
              </View>
              <If when={ctrl.proxyError()}>
                {(msg) => (
                  <NextText variant="caption" tone="red">
                    {msg()}
                  </NextText>
                )}
              </If>
              <If when={ctrl.noticeFor("proxy")}>
                {(msg) => (
                  <NextText variant="caption" tone="green">
                    {msg()}
                  </NextText>
                )}
              </If>
            </View>
          </If>

          <If when={ctrl.canClearCache()}>
            <SetRow
              testID="next-plugins-cache-row"
              divider
              title={uiText("marketCacheTitle")}
              description={uiText("marketCacheHint")}
              trailing={
                <SetButton
                  testID="next-plugins-clear-cache-btn"
                  label={uiText("marketClearCache")}
                  tone="secondary"
                  busy={ctrl.pendingAction() === "clearCache"}
                  disabled={ctrl.isBusy()}
                  onPress={() => void ctrl.clearCache()}
                />
              }
            />
          </If>
        </SetSection>

        <If when={ctrl.cacheError()}>
          {(msg) => <SetStatusBanner tone="red" text={msg()} />}
        </If>

        <If when={ctrl.noticeFor("cache")}>
          {(msg) => <SetStatusBanner tone="green" text={msg()} />}
        </If>
      </If>

      <If when={addOpen()}>
        <Modal
          testID="next-plugins-add-source-modal"
          title={uiText("pluginsAddSource")}
          width={modalWidth}
          dismissible={ctrl.pendingAction() !== "add"}
          onClose={closeAddModal}
          footer={
            <View
              style={{
                ...row,
                justifyContent: "flex-end",
                flex: 1,
                gap: space[8],
              }}
            >
              <SetButton
                label={uiText("cancel")}
                disabled={ctrl.pendingAction() === "add"}
                onPress={closeAddModal}
              />
              <SetButton
                testID="next-plugins-add-submit-btn"
                label={uiText("pluginsAddSource")}
                tone="primary"
                busy={ctrl.pendingAction() === "add"}
                disabled={!ctrl.sourceUrl().trim() || ctrl.isBusy()}
                onPress={() => void submitAdd()}
              />
            </View>
          }
        >
          <View style={{ gap: space[12] }}>
            <View style={{ ...row }}>
              <NextText
                variant="small"
                tone="muted"
                style={{ flex: 1, minWidth: 0 }}
              >
                {uiText("pluginsAddSourceHint")}
              </NextText>
            </View>
            <SetFormField label={uiText("pluginsSourceName")}>
              <SetInput
                testID="next-plugins-add-name-input"
                label={uiText("pluginsSourceName")}
                value={ctrl.sourceName()}
                placeholder={uiText("pluginsSourceName")}
                onChange={ctrl.setSourceName}
              />
            </SetFormField>
            <SetFormField
              label={uiText("pluginsSourceUrl")}
              error={ctrl.sourceError() || undefined}
            >
              <SetInput
                testID="next-plugins-add-url-input"
                label={uiText("pluginsSourceUrl")}
                value={ctrl.sourceUrl()}
                placeholder="https://…"
                mono
                invalid={Boolean(ctrl.sourceError())}
                onChange={ctrl.setSourceUrl}
                onSubmit={() => void submitAdd()}
              />
            </SetFormField>
          </View>
        </Modal>
      </If>

      <If when={removeTarget()}>
        {(target) => (
          <Modal
            testID="next-plugins-remove-source-modal"
            title={uiText("pluginsRemoveSourceTitle")}
            subtitle={target().url}
            subtitleMono
            width={confirmModalWidth}
            dismissible={ctrl.pendingAction() !== `remove:${target().url}`}
            onClose={closeRemoveModal}
            footer={
              <View
                style={{
                  ...row,
                  justifyContent: "flex-end",
                  flex: 1,
                  gap: space[8],
                }}
              >
                <SetButton
                  label={uiText("cancel")}
                  disabled={ctrl.pendingAction() === `remove:${target().url}`}
                  onPress={closeRemoveModal}
                />
                <SetButton
                  testID="next-plugins-remove-confirm-btn"
                  label={uiText("pluginsRemove")}
                  tone="danger"
                  busy={ctrl.pendingAction() === `remove:${target().url}`}
                  disabled={ctrl.isBusy()}
                  onPress={() => void confirmRemove()}
                />
              </View>
            }
          >
            <View style={{ gap: space[12] }}>
              <View style={{ ...row }}>
                <NextText
                  variant="small"
                  tone="muted"
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {uiText("pluginsRemoveSourceBody", {
                    name: target().name || target().url,
                  })}
                </NextText>
              </View>
              <If when={ctrl.sourceError()}>
                {(msg) => <SetStatusBanner tone="red" text={msg()} />}
              </If>
            </View>
          </Modal>
        )}
      </If>

      <If when={keyModalOpen()}>
        <Modal
          testID="next-plugins-composio-key-modal"
          title={
            ctrl.hasKey()
              ? uiText("composioKeyReplace")
              : uiText("composioKeyTitle")
          }
          subtitle={uiText("composioKeyModalHint")}
          width={modalWidth}
          dismissible={ctrl.pendingAction() !== "keySave"}
          onClose={closeKeyModal}
          footer={
            <View
              style={{
                ...row,
                justifyContent: "flex-end",
                flex: 1,
                gap: space[8],
              }}
            >
              <SetButton
                label={uiText("cancel")}
                disabled={ctrl.pendingAction() === "keySave"}
                onPress={closeKeyModal}
              />
              <SetButton
                testID="next-plugins-composio-key-submit-btn"
                label={
                  ctrl.hasKey()
                    ? uiText("composioKeyReplace")
                    : uiText("composioKeySave")
                }
                tone="primary"
                busy={ctrl.pendingAction() === "keySave"}
                disabled={ctrl.isBusy()}
                onPress={() => void submitKey()}
              />
            </View>
          }
        >
          <SetFormField
            label={uiText("composioKeyField")}
            error={ctrl.keyError() || undefined}
          >
            <SetInput
              testID="next-plugins-composio-key-input"
              label={uiText("composioKeyField")}
              value={ctrl.keyDraft()}
              placeholder={uiText("composioKeyField")}
              masked
              mono
              invalid={Boolean(ctrl.keyError())}
              onChange={ctrl.setKeyDraft}
              onSubmit={() => void submitKey()}
            />
          </SetFormField>
        </Modal>
      </If>
    </View>
  );
}
