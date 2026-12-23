import type { PrivateNetworkEntryReason } from "@eta/client-contracts";
import { View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  Field,
  grow,
  Label,
  row,
  SmoothScroll,
} from "../../components";
import { ToggleSwitch } from "../../components/toggle-switch";
import { control, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { problemText } from "../../services/problem-text";
import {
  usePrivateNetworkSettings,
  useWebSearchSettings,
} from "../../shared/network-settings";
import { parsePrivateNetworkError } from "../../shared/settings-builders";
import { WEB_SEARCH_PROVIDER_OPTIONS } from "../../shared/web-search";
import { SectionHeader } from "./section";

/** Why an entry has no effect, in the reader's language. */
const entryProblem = {
  syntax: "privateNetworkSyntax",
  url: "privateNetworkUrl",
  port: "privateNetworkPort",
  prefix: "privateNetworkPrefix",
  never: "privateNetworkNever",
  loopback: "privateNetworkLoopbackEntry",
} as const satisfies Record<
  PrivateNetworkEntryReason,
  Parameters<typeof uiText>[0]
>;

/** `text` as a sentence of its own. */
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Settings › Network: Web Search (`web.search`) and Private network (`web.privateNetwork`) in the
 * host's config.
 */
export function NetworkSettings(props: { phone?: boolean }) {
  const c = colors();
  const search = useWebSearchSettings();
  const network = usePrivateNetworkSettings();
  const problem = () => {
    const error = network.failure();
    if (!error) return "";
    const reason = parsePrivateNetworkError(error);
    return reason !== undefined && reason in entryProblem
      ? sentence(uiText(entryProblem[reason]))
      : problemText(error);
  };

  const rowStyle = {
    ...row,
    minHeight: space[40],
    gap: space[16],
    paddingHorizontal: space[16],
    paddingVertical: space[8],
    borderBottomWidth: 1,
    borderColor: c().border,
  };
  return (
    <SmoothScroll style={grow} scrollbar={false}>
      <SectionHeader
        title={uiText("webSearch")}
        description={uiText("webSearchSubtitle")}
        phone={props.phone}
      />
      <If
        when={search.editable()}
        else={
          <View style={rowStyle}>
            <Label variant="small" tone="warning">
              {uiText("webSearchUnsupported")}
            </Label>
          </View>
        }
      >
        <View
          style={{
            gap: space[8],
            paddingHorizontal: space[16],
            paddingVertical: space[12],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
            <Button
              label={uiText("webSearchModeOff")}
              tone={search.mode() === "off" ? "primary" : "ghost"}
              disabled={search.saving()}
              onPress={() =>
                search.save({
                  mode: "off",
                  ...(search.saved()?.provider
                    ? { provider: search.saved()!.provider }
                    : {}),
                })
              }
            />
            <Button
              label={uiText("webSearchModeSearxng")}
              tone={search.mode() === "searxng" ? "primary" : "ghost"}
              disabled={search.saving()}
              onPress={() =>
                search.save({
                  mode: "searxng",
                  ...(search.saved()?.provider
                    ? { provider: search.saved()!.provider }
                    : {}),
                })
              }
            />
            <Button
              label={uiText("webSearchModeProvider")}
              tone={search.mode() === "provider" ? "primary" : "ghost"}
              disabled={search.saving()}
              onPress={() =>
                search.save({
                  mode: "provider",
                  provider: search.provider(),
                })
              }
            />
          </View>
          <Label variant="small" tone="muted">
            {search.mode() === "off"
              ? uiText("webSearchModeOffHint")
              : search.mode() === "searxng"
                ? uiText("webSearchModeSearxngHint")
                : uiText("webSearchModeProviderHint")}
          </Label>
        </View>
        <If when={search.mode() === "provider"}>
          <View style={rowStyle}>
            <Label style={{ flex: 1 }}>
              {uiText("webSearchProviderLabel")}
            </Label>
            <ActionMenu
              label={uiText("webSearchProviderLabel")}
              value={
                WEB_SEARCH_PROVIDER_OPTIONS.find(
                  (opt) => opt.value === search.provider(),
                )?.label ?? search.provider()
              }
              triggerStyle={{
                height: space[24],
                paddingLeft: space[12],
                paddingRight: space[8],
              }}
            >
              <Each of={WEB_SEARCH_PROVIDER_OPTIONS} key={(opt) => opt.value}>
                {(opt) => (
                  <ActionItem
                    label={opt().label}
                    checked={opt().value === search.provider()}
                    onSelect={() => {
                      if (search.saving()) return;
                      search.keyDraft.set("");
                      search.save({
                        mode: "provider",
                        provider: opt().value,
                      });
                    }}
                  />
                )}
              </Each>
            </ActionMenu>
          </View>
          <View
            style={{
              gap: space[4],
              paddingHorizontal: space[16],
              paddingVertical: space[12],
              borderBottomWidth: 1,
              borderColor: c().border,
            }}
          >
            <View style={{ ...row, gap: space[8] }}>
              <Field
                label={uiText("webSearchApiKeyLabel")}
                value={search.keyDraft()}
                placeholder={
                  search.hasKey()
                    ? uiText("webSearchApiKeyPlaceholderSaved")
                    : uiText("webSearchApiKeyPlaceholderEmpty")
                }
                masked
                style={{ flex: 1, minWidth: 0 }}
                onChange={search.editKey}
                onSubmit={search.saveKey}
              />
              <Button
                label={uiText("webSearchSaveKey")}
                size={control.lg}
                disabled={
                  search.saving() || search.keyDraft().trim().length === 0
                }
                onPress={search.saveKey}
              />
              <If when={search.hasKey()}>
                <Button
                  label={uiText("webSearchClearKey")}
                  tone="ghost"
                  size={control.lg}
                  disabled={search.saving()}
                  onPress={() =>
                    search.save({
                      mode: "provider",
                      provider: search.provider(),
                      apiKey: null,
                    })
                  }
                />
              </If>
            </View>
            <Label variant="small" tone={search.hasKey() ? "muted" : "warning"}>
              {search.hasKey()
                ? uiText("webSearchApiKeySaved")
                : uiText("webSearchApiKeyMissing")}
            </Label>
          </View>
        </If>
        <If when={search.problem()}>
          <View
            style={{
              paddingHorizontal: space[16],
              paddingVertical: space[8],
              borderBottomWidth: 1,
              borderColor: c().border,
            }}
          >
            <Label variant="small" tone="red">
              {search.problem()}
            </Label>
          </View>
        </If>
      </If>

      <SectionHeader
        title={uiText("privateNetwork")}
        description={uiText("privateNetworkSubtitle")}
        phone={props.phone}
      />
      <If
        when={network.editable()}
        else={
          <View style={rowStyle}>
            <Label variant="small" tone="warning">
              {uiText("privateNetworkUnsupported")}
            </Label>
          </View>
        }
      >
        <If
          when={network.allow().length}
          else={
            <View style={rowStyle}>
              <Label variant="small" tone="muted">
                {uiText("privateNetworkNone")}
              </Label>
            </View>
          }
        >
          <Each of={network.allow()} key={(entry) => entry}>
            {(entry) => (
              <View style={{ ...rowStyle, gap: space[8] }}>
                <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                  <Label
                    tone={network.invalidReason(entry()) ? "muted" : "ink"}
                    lines={1}
                  >
                    {entry()}
                  </Label>
                  <If when={network.invalidReason(entry())}>
                    {(reason) => (
                      <Label variant="small" tone="red">
                        {uiText("privateNetworkIgnored", {
                          reason: uiText(entryProblem[reason()]),
                        })}
                      </Label>
                    )}
                  </If>
                </View>
                <Button
                  label={uiText("privateNetworkRemove", { entry: entry() })}
                  icon="close"
                  iconOnly
                  tone="ghost"
                  disabled={network.saving()}
                  onPress={() => network.remove(entry())}
                />
              </View>
            )}
          </Each>
        </If>
        <View
          style={{
            gap: space[4],
            paddingHorizontal: space[16],
            paddingVertical: space[12],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <View style={{ ...row, gap: space[8] }}>
            <Field
              label={uiText("privateNetworkAllowed")}
              value={network.draft()}
              placeholder={uiText("privateNetworkPlaceholder")}
              style={{ flex: 1, minWidth: 0 }}
              onChange={network.editDraft}
              onSubmit={network.add}
            />
            <Button
              label={uiText("privateNetworkAdd")}
              icon="plus"
              size={control.lg}
              disabled={network.saving() || network.draft().trim().length === 0}
              onPress={network.add}
            />
          </View>
          <If
            when={problem()}
            else={
              <Label variant="small" tone="muted">
                {uiText("privateNetworkEntryHint")}
              </Label>
            }
          >
            <Label variant="small" tone="red">
              {problem()}
            </Label>
          </If>
        </View>
        <View style={rowStyle}>
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <Label>{uiText("privateNetworkLoopback")}</Label>
            <Label variant="small" tone="muted">
              {uiText("privateNetworkLoopbackHint")}
            </Label>
          </View>
          <ToggleSwitch
            label={uiText("privateNetworkLoopback")}
            checked={network.loopback()}
            disabled={network.saving()}
            onChange={network.setLoopback}
          />
        </View>
        <View
          style={{
            gap: space[4],
            paddingHorizontal: space[16],
            paddingVertical: space[12],
          }}
        >
          <Label variant="small" tone="muted">
            {uiText("privateNetworkNote")}
          </Label>
          <Label variant="small" tone="muted">
            {uiText("privateNetworkApplies")}
          </Label>
        </View>
      </If>
    </SmoothScroll>
  );
}
