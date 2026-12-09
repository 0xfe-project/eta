import type {
  PrivateNetworkEntryReason,
  ProvidersView,
  WebSearchBackend,
} from "@eta/client-contracts";
import { signal, View } from "nsh";
import {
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
import { useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import { Segmented } from "../../ui";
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
 * Settings › Network: what `web_fetch` may reach in private networks (`web.privateNetwork` in the
 * host's config). Every change is one `providers.setPrivateNetwork` with the whole list; the host
 * checks each new entry and refuses one it cannot use, naming why, and lists the entries already
 * in the file that have no effect.
 */
export function NetworkSettings(props: { phone?: boolean }) {
  const host = useHost();
  const c = colors();
  const draft = signal("");
  const problem = signal("");
  const saving = signal(false);
  const config = () => host.section<ProvidersView>("providers", "config");
  const current = () => config()?.privateNetwork;
  const allow = () => current()?.allow ?? [];
  const loopback = () => current()?.loopback ?? false;
  const invalid = (entry: string) =>
    current()?.invalid.find((item) => item.entry === entry)?.reason;
  const editable = () => host.can("providers.setPrivateNetwork");
  const searchEditable = () => host.can("providers.setWebSearch");
  const keyEditable = () => host.can("providers.setWebSearchKey");
  const search = () => config()?.webSearch;
  const searchEnabled = () => search()?.enabled ?? false;
  const searchBackend = (): WebSearchBackend => search()?.backend ?? "searxng";
  const keyDraft = signal("");
  const searchProblem = signal("");
  const keySavedOverride = signal<boolean | undefined>(undefined);
  const hasKey = () => search()?.hasKey ?? keySavedOverride() ?? false;
  const keyKnownMissing = () =>
    search()?.hasKey === false ||
    (search()?.hasKey === undefined && keySavedOverride() === false);

  async function saveSearch(next: {
    enabled: boolean;
    backend: WebSearchBackend;
  }) {
    const state = config();
    if (!state || saving()) return;
    saving.set(true);
    searchProblem.set("");
    try {
      await host.call("providers", "setWebSearch", {
        revision: state.revision,
        provider: "brave",
        ...next,
      });
    } catch (error) {
      searchProblem.set(problemText(error));
    } finally {
      saving.set(false);
    }
  }

  async function saveKey(apiKey: string | null) {
    if (saving()) return;
    saving.set(true);
    searchProblem.set("");
    try {
      const result = (await host.call("providers", "setWebSearchKey", {
        apiKey,
      })) as { hasKey?: boolean } | undefined;
      if (result && typeof result.hasKey === "boolean")
        keySavedOverride.set(result.hasKey);
      else keySavedOverride.set(apiKey !== null);
      if (apiKey !== null) keyDraft.set("");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      searchProblem.set(
        message.includes("invalid_web_search_key")
          ? uiText("webSearchKeyInvalid")
          : problemText(error),
      );
    } finally {
      saving.set(false);
    }
  }

  async function save(next: { allow: string[]; loopback: boolean }) {
    const state = config();
    if (!state || saving()) return false;
    saving.set(true);
    problem.set("");
    try {
      await host.call("providers", "setPrivateNetwork", {
        revision: state.revision,
        ...next,
      });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const refused = /invalid_private_network: (\w+) /.exec(message);
      const reason = refused?.[1] as PrivateNetworkEntryReason | undefined;
      problem.set(
        reason !== undefined && reason in entryProblem
          ? sentence(uiText(entryProblem[reason]))
          : problemText(error),
      );
      return false;
    } finally {
      saving.set(false);
    }
  }
  async function add() {
    const entry = draft().trim();
    if (entry.length === 0) return;
    if (allow().includes(entry)) {
      draft.set("");
      return;
    }
    if (await save({ allow: [...allow(), entry], loopback: loopback() }))
      draft.set("");
  }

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
        title={uiText("privateNetwork")}
        description={uiText("privateNetworkSubtitle")}
        phone={props.phone}
      />
      <If
        when={editable()}
        else={
          <View style={rowStyle}>
            <Label variant="small" tone="warning">
              {uiText("privateNetworkUnsupported")}
            </Label>
          </View>
        }
      >
        <If
          when={allow().length}
          else={
            <View style={rowStyle}>
              <Label variant="small" tone="muted">
                {uiText("privateNetworkNone")}
              </Label>
            </View>
          }
        >
          <Each of={allow()} key={(entry) => entry}>
            {(entry) => (
              <View style={{ ...rowStyle, gap: space[8] }}>
                <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                  <Label tone={invalid(entry()) ? "muted" : "ink"} lines={1}>
                    {entry()}
                  </Label>
                  <If when={invalid(entry())}>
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
                  disabled={saving()}
                  onPress={() =>
                    void save({
                      allow: allow().filter((item) => item !== entry()),
                      loopback: loopback(),
                    })
                  }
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
              value={draft()}
              placeholder={uiText("privateNetworkPlaceholder")}
              style={{ flex: 1, minWidth: 0 }}
              onChange={(value) => {
                draft.set(value);
                problem.set("");
              }}
              onSubmit={() => void add()}
            />
            <Button
              label={uiText("privateNetworkAdd")}
              icon="plus"
              size={control.lg}
              disabled={saving() || draft().trim().length === 0}
              onPress={() => void add()}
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
            checked={loopback()}
            disabled={saving()}
            onChange={(checked) =>
              void save({ allow: allow(), loopback: checked })
            }
          />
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
          <Label variant="small" tone="muted">
            {uiText("privateNetworkNote")}
          </Label>
          <Label variant="small" tone="muted">
            {uiText("privateNetworkApplies")}
          </Label>
        </View>
      </If>
      <SectionHeader
        title={uiText("webSearch")}
        description={uiText("webSearchSubtitle")}
        phone={props.phone}
      />
      <If
        when={searchEditable()}
        else={
          <View style={rowStyle}>
            <Label variant="small" tone="warning">
              {uiText("privateNetworkUnsupported")}
            </Label>
          </View>
        }
      >
        <View style={rowStyle}>
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <Label>{uiText("webSearchEnable")}</Label>
          </View>
          <ToggleSwitch
            label={uiText("webSearchEnable")}
            checked={searchEnabled()}
            disabled={saving()}
            onChange={(checked) =>
              void saveSearch({ enabled: checked, backend: searchBackend() })
            }
          />
        </View>
        <View
          style={{
            ...row,
            flexWrap: "wrap",
            justifyContent: "space-between",
            minHeight: space[40],
            gap: space[8],
            paddingHorizontal: space[16],
            paddingVertical: space[8],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <Label>{uiText("webSearchBackend")}</Label>
          <Segmented<WebSearchBackend>
            value={searchBackend()}
            height={control.md}
            options={[
              {
                value: "searxng",
                label: uiText("webSearchSearxng"),
                disabled: saving(),
              },
              {
                value: "provider",
                label: uiText("webSearchBrave"),
                disabled: saving(),
              },
            ]}
            onChange={(backend) => {
              if (backend !== searchBackend())
                void saveSearch({ enabled: searchEnabled(), backend });
            }}
          />
        </View>
        <View
          style={{
            gap: space[8],
            paddingHorizontal: space[16],
            paddingVertical: space[12],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              gap: space[8],
              flexWrap: "wrap",
            }}
          >
            <Label>{uiText("webSearchKey")}</Label>
            <Label variant="small" tone="muted">
              {hasKey()
                ? uiText("webSearchKeySaved")
                : uiText("webSearchNoKey")}
            </Label>
          </View>
          <View
            style={props.phone ? { gap: space[8] } : { ...row, gap: space[8] }}
          >
            <Field
              label={uiText("webSearchKey")}
              value={keyDraft()}
              masked
              placeholder={
                hasKey()
                  ? uiText("webSearchKeySaved")
                  : uiText("webSearchKeyPlaceholder")
              }
              invalid={!!searchProblem()}
              style={props.phone ? undefined : { flex: 1, minWidth: 0 }}
              onChange={(value) => {
                keyDraft.set(value);
                searchProblem.set("");
              }}
              onSubmit={() => {
                if (keyDraft().trim().length > 0 && keyEditable())
                  void saveKey(keyDraft());
              }}
            />
            <View
              style={{
                ...row,
                gap: space[8],
                ...(props.phone ? { justifyContent: "flex-end" } : {}),
              }}
            >
              <Button
                label={uiText("webSearchSaveKey")}
                size={control.lg}
                disabled={
                  saving() || keyDraft().trim().length === 0 || !keyEditable()
                }
                onPress={() => void saveKey(keyDraft())}
              />
              <Button
                label={uiText("webSearchClearKey")}
                tone="ghost"
                size={control.lg}
                disabled={saving() || !keyEditable() || keyKnownMissing()}
                onPress={() => void saveKey(null)}
              />
            </View>
          </View>
          <If when={searchProblem()}>
            <Label variant="small" tone="red">
              {searchProblem()}
            </Label>
          </If>
        </View>
        <View
          style={{
            gap: space[4],
            paddingHorizontal: space[16],
            paddingVertical: space[12],
          }}
        >
          <Label variant="small" tone="muted">
            {uiText("webSearchApplies")}
          </Label>
        </View>
      </If>
    </SmoothScroll>
  );
}
