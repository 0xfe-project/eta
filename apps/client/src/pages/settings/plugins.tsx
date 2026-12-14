import { View } from "nsh";
import {
  Button,
  colors,
  Field,
  grow,
  Label,
  row,
  SmoothScroll,
} from "../../components";
import { EmptyState } from "../../components/empty-state";
import { StatusDot } from "../../components/status-dot";
import { ToggleSwitch } from "../../components/toggle-switch";
import { control, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { usePluginMarketSettings } from "../../shared/plugin-market-settings";
import { SectionHeader } from "./section";

/** How wide the source, key, proxy, and cache cards grow. */
const fieldWidth = 560;

/** The settings of the plugin market: where it reads plugins from, Composio key, GitHub proxy, and cache. */
export function PluginSettings(props: { phone?: boolean }) {
  const c = colors();
  const ctrl = usePluginMarketSettings();

  const inset = () => (props.phone ? space[16] : space[24]);
  const controlSize = () => (props.phone ? control.touch : control.md);
  const savingProxy = () =>
    ctrl.pendingAction() === "proxySave" && !ctrl.clearingProxy();
  const clearingProxyNow = () =>
    ctrl.pendingAction() === "proxySave" && ctrl.clearingProxy();
  const cardStyle = () => ({
    borderWidth: 1,
    borderColor: c().border,
    padding: space[12],
    gap: space[8],
    maxWidth: fieldWidth,
  });

  const field = (
    label: string,
    value: () => string,
    onChange: (value: string) => void,
    options?: {
      placeholder?: string;
      masked?: boolean;
      onSubmit?: () => void;
    },
  ) => (
    <View style={{ gap: space[4] }}>
      <Label variant="small" tone="muted">
        {label}
      </Label>
      <Field
        label={label}
        placeholder={options?.placeholder ?? label}
        value={value()}
        masked={options?.masked}
        compact
        onSubmit={options?.onSubmit}
        onChange={onChange}
        style={
          props.phone
            ? { height: control.touch, paddingHorizontal: space[12] }
            : undefined
        }
      />
    </View>
  );

  return (
    <SmoothScroll style={grow} scrollbar={false}>
      <SectionHeader
        title={uiText("pluginsSourcesTitle")}
        count={
          ctrl.loadStatus() === "ready" ? ctrl.sources().length : undefined
        }
        description={uiText("pluginsSourcesHint")}
        phone={props.phone}
      />

      <View
        style={{
          paddingHorizontal: inset(),
          paddingVertical: space[12],
          gap: space[12],
        }}
      >
        <If
          when={ctrl.loadStatus() === "ready" && ctrl.sources().length > 0}
          else={
            <EmptyState
              size="card"
              status={ctrl.emptyStatus()}
              loading={uiText("loadingPluginSources")}
              error={{
                title: uiText("pluginSourcesDidNotLoad"),
                description: ctrl.loadError() || undefined,
                retry: () => void ctrl.reload(),
                retrying: ctrl.retrying(),
              }}
              empty={{
                art: "plugins",
                title: uiText("pluginsNoSources"),
                description: uiText("pluginsNoSourcesHint"),
              }}
              style={{ borderWidth: 1, borderColor: c().border }}
            />
          }
        >
          <View style={{ borderWidth: 1, borderColor: c().border }}>
            <Each of={ctrl.sources()} key={(item) => item.url}>
              {(item, idx) => {
                const sourceTitle = () => item().name || item().url;
                const isComposio = () => item().kind === "composio";
                const needsKey = () => isComposio() && ctrl.hasKey() === false;
                const removeAction = () => `remove:${item().url}`;

                return (
                  <View
                    style={{
                      ...row,
                      gap: space[12],
                      paddingHorizontal: space[12],
                      paddingVertical: space[8],
                      borderTopWidth: idx() > 0 ? 1 : 0,
                      borderColor: c().border,
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                      <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                        <Label lines={1}>{sourceTitle()}</Label>
                        <Label variant="caption" tone="muted">
                          {isComposio()
                            ? uiText("pluginsSourceBuiltIn")
                            : uiText("pluginsSourceGit")}
                        </Label>
                      </View>
                      <If when={needsKey()}>
                        <Label variant="small" tone="muted" lines={1}>
                          {uiText("composioSourceNeedsKey")}
                        </Label>
                      </If>
                      <If when={Boolean(item().name) && !isComposio()}>
                        <Label
                          variant="small"
                          tone="muted"
                          lines={1}
                          style={{ userSelect: "text" }}
                        >
                          {item().url}
                        </Label>
                      </If>
                    </View>
                    <ToggleSwitch
                      label={uiText("pluginsSourceEnabled", {
                        name: sourceTitle(),
                      })}
                      checked={item().enabled}
                      disabled={ctrl.isBusy() || needsKey()}
                      onChange={(enabled) =>
                        void ctrl.toggleSource(item().url, enabled)
                      }
                    />
                    <If when={!isComposio()}>
                      <Button
                        label={uiText("pluginsRemove")}
                        accessibilityLabel={uiText("pluginsRemoveSource", {
                          name: sourceTitle(),
                        })}
                        size={controlSize()}
                        busy={ctrl.pendingAction() === removeAction()}
                        disabled={
                          ctrl.isBusy() &&
                          ctrl.pendingAction() !== removeAction()
                        }
                        onPress={() => void ctrl.removeSource(item().url)}
                      />
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>

        <View style={cardStyle()}>
          {field(
            uiText("pluginsSourceName"),
            ctrl.sourceName,
            ctrl.setSourceName,
          )}
          {field(
            uiText("pluginsSourceUrl"),
            ctrl.sourceUrl,
            ctrl.setSourceUrl,
            {
              placeholder: "https://…",
              onSubmit: () => void ctrl.addSource(),
            },
          )}
          <If when={ctrl.sourceError()}>
            {(msg) => (
              <Label variant="small" tone="red">
                {msg()}
              </Label>
            )}
          </If>
          <If when={ctrl.noticeFor("source")}>
            {(msg) => (
              <Label variant="small" tone="green">
                {msg()}
              </Label>
            )}
          </If>
          <View style={{ ...row, justifyContent: "flex-end" }}>
            <Button
              label={uiText("pluginsAddSource")}
              tone="primary"
              icon="plus"
              size={controlSize()}
              busy={ctrl.pendingAction() === "add"}
              disabled={ctrl.isBusy() && ctrl.pendingAction() !== "add"}
              onPress={() => void ctrl.addSource()}
            />
          </View>
        </View>
      </View>

      <If when={ctrl.hasComposio()}>
        <SectionHeader
          title={uiText("composioKeyTitle")}
          description={uiText("composioKeyHint")}
          phone={props.phone}
        />

        <View
          style={{
            paddingHorizontal: inset(),
            paddingVertical: space[12],
          }}
        >
          <View style={cardStyle()}>
            <If when={ctrl.hasKey() !== undefined}>
              <View style={{ ...row, gap: space[8] }}>
                <StatusDot color={ctrl.hasKey() ? c().green : c().warning} />
                <Label variant="small" weight={weight.regular}>
                  {ctrl.hasKey()
                    ? uiText("composioKeySet")
                    : uiText("composioKeyNone")}
                </Label>
              </View>
            </If>
            {field(
              uiText("composioKeyField"),
              ctrl.keyDraft,
              ctrl.setKeyDraft,
              {
                masked: true,
                onSubmit: () => void ctrl.saveComposioKey(),
              },
            )}
            <If when={ctrl.keyError()}>
              {(msg) => (
                <Label variant="small" tone="red">
                  {msg()}
                </Label>
              )}
            </If>
            <If when={ctrl.noticeFor("key")}>
              {(msg) => (
                <Label variant="small" tone="green">
                  {msg()}
                </Label>
              )}
            </If>
            <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
              <If when={ctrl.hasKey()}>
                <Button
                  label={uiText("composioKeyClear")}
                  tone="danger"
                  size={controlSize()}
                  busy={ctrl.pendingAction() === "keyClear"}
                  disabled={
                    ctrl.isBusy() && ctrl.pendingAction() !== "keyClear"
                  }
                  onPress={() => void ctrl.clearComposioKey()}
                />
              </If>
              <Button
                label={
                  ctrl.hasKey()
                    ? uiText("composioKeyReplace")
                    : uiText("composioKeySave")
                }
                tone="primary"
                size={controlSize()}
                busy={ctrl.pendingAction() === "keySave"}
                disabled={ctrl.isBusy() && ctrl.pendingAction() !== "keySave"}
                onPress={() => void ctrl.saveComposioKey()}
              />
            </View>
          </View>
        </View>
      </If>

      <If when={ctrl.settings()}>
        <SectionHeader
          title={uiText("pluginsProxyTitle")}
          description={uiText("pluginsProxyHint")}
          phone={props.phone}
        />

        <View
          style={{
            paddingHorizontal: inset(),
            paddingTop: space[12],
            paddingBottom: space[24],
            gap: space[12],
          }}
        >
          <View style={cardStyle()}>
            <View style={{ ...row, gap: space[8] }}>
              <StatusDot color={ctrl.savedProxy() ? c().green : c().faint} />
              <Label variant="small" tone="mutedInk">
                {ctrl.savedProxy()
                  ? uiText("pluginsProxyEnabled")
                  : uiText("pluginsProxyDisabled")}
              </Label>
            </View>
            {field(
              uiText("pluginsProxy"),
              ctrl.proxyDraft,
              ctrl.setProxyDraft,
              {
                placeholder: "https://mirror.example.com",
                onSubmit: () => void ctrl.saveProxy(),
              },
            )}
            <If when={ctrl.proxyError()}>
              {(msg) => (
                <Label variant="small" tone="red">
                  {msg()}
                </Label>
              )}
            </If>
            <If when={ctrl.noticeFor("proxy")}>
              {(msg) => (
                <Label variant="small" tone="green">
                  {msg()}
                </Label>
              )}
            </If>
            <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
              <If when={ctrl.savedProxy()}>
                <Button
                  label={uiText("clear")}
                  size={controlSize()}
                  busy={clearingProxyNow()}
                  disabled={ctrl.isBusy() && !clearingProxyNow()}
                  onPress={() => void ctrl.clearProxy()}
                />
              </If>
              <Button
                label={uiText("pluginsProxySave")}
                tone="primary"
                size={controlSize()}
                busy={savingProxy()}
                disabled={
                  (!ctrl.proxyDirty() && !savingProxy()) ||
                  (ctrl.isBusy() && !savingProxy())
                }
                onPress={() => void ctrl.saveProxy()}
              />
            </View>
          </View>

          <If when={ctrl.canClearCache()}>
            <View style={cardStyle()}>
              <View style={{ ...row, gap: space[12] }}>
                <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                  <Label weight={weight.regular}>
                    {uiText("marketCacheTitle")}
                  </Label>
                  <Label variant="small" tone="muted">
                    {uiText("marketCacheHint")}
                  </Label>
                </View>
                <Button
                  label={uiText("marketClearCache")}
                  size={controlSize()}
                  busy={ctrl.pendingAction() === "clearCache"}
                  disabled={
                    ctrl.isBusy() && ctrl.pendingAction() !== "clearCache"
                  }
                  onPress={() => void ctrl.clearCache()}
                />
              </View>
              <If when={ctrl.cacheError()}>
                {(msg) => (
                  <Label variant="small" tone="red">
                    {msg()}
                  </Label>
                )}
              </If>
              <If when={ctrl.noticeFor("cache")}>
                {(msg) => (
                  <Label variant="small" tone="green">
                    {msg()}
                  </Label>
                )}
              </If>
            </View>
          </If>
        </View>
      </If>
    </SmoothScroll>
  );
}
