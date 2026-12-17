import type {
  ChannelLanguage,
  ChannelPlatform,
  ChannelResults,
  ChannelView,
} from "@eta/client-contracts";
import type { TargetChoice } from "../../../shared/channel-model";
import { directPlatform } from "@eta/client-contracts/channels";
import { signal, View } from "nsh";
import { formatLocale, uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import {
  addArgs,
  addProblem,
  addReady,
  addSenders,
  canEnable,
  channelProblem,
  choiceOf,
  DEFAULT_WEIXIN_BASE_URL,
  editProblem,
  groupOptions,
  languageLabel,
  platformLabel,
  platforms,
  platformText,
  startLanguage,
  statusLabel,
  statusTone,
  updateArgs,
} from "../../../shared/channel-model";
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
  SetToggle,
} from "./settings-primitives";

const modalWidth = 520;

export function ChannelsSection() {
  const host = useHost();
  const text = useText();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");

  const channelsLoad = useLoadState({ targets: () => ["channels"] });
  const channels = () => host.list<ChannelView>("channels");
  const groups = (current?: ChannelView) =>
    groupOptions(host.conversations(), current?.target);

  const modalOpen = signal(false);
  const editingId = signal<string | undefined>(undefined);
  const name = signal("");
  const platform = signal<ChannelPlatform>("telegram");
  const language = signal<ChannelLanguage>(startLanguage(formatLocale()));
  const accountId = signal("");
  const spec = () => directPlatform(platform());
  const token = signal("");
  const appToken = signal("");
  const verifyToken = signal("");
  const baseUrl = signal("");
  const mirror = signal(false);
  const guilds = signal(false);
  const targetKey = signal("captain");
  const sendersText = signal("");
  const busy = signal(false);
  const error = signal("");
  const listError = signal("");

  const editingChannel = () =>
    editingId() ? channels().find((ch) => ch.id === editingId()) : undefined;

  function openModal(ch?: ChannelView) {
    error.set("");
    accountId.set(ch?.accountId ?? "");
    if (ch) {
      editingId.set(ch.id);
      name.set(ch.name);
      platform.set(ch.platform);
      language.set(ch.language);
      token.set("");
      appToken.set("");
      verifyToken.set("");
      baseUrl.set(ch.baseUrl ?? "");
      mirror.set(ch.mirror ?? false);
      guilds.set(ch.guilds ?? false);
      const chosen = choiceOf(ch.target);
      targetKey.set(chosen.kind === "group" ? `group:${chosen.id}` : "captain");
      sendersText.set(ch.allowedSenders.join(", "));
    } else {
      editingId.set(undefined);
      name.set("");
      platform.set("telegram");
      language.set(startLanguage(formatLocale()));
      token.set("");
      appToken.set("");
      verifyToken.set("");
      baseUrl.set("");
      mirror.set(false);
      guilds.set(false);
      targetKey.set("captain");
      sendersText.set("");
    }
    modalOpen.set(true);
  }

  function parseTarget(key: string): TargetChoice {
    if (key === "new") return { kind: "new" };
    if (key.startsWith("group:"))
      return { kind: "group", id: key.slice("group:".length) };
    return { kind: "captain" };
  }

  async function saveChannel() {
    if (busy()) return;
    const senderCheck = sendersText().trim()
      ? addSenders([], sendersText(), platform())
      : { senders: [] as string[] };
    if (senderCheck.problem) {
      error.set(uiText(senderCheck.problem));
      return;
    }
    const target = parseTarget(targetKey());
    const current = editingChannel();

    if (current) {
      const form = {
        name: name(),
        token: token(),
        appToken: appToken(),
        verifyToken: verifyToken(),
        baseUrl: baseUrl(),
        senders: senderCheck.senders,
        target,
        language: language(),
        mirror: mirror(),
        guilds: guilds(),
      };
      const prob = editProblem(current, form);
      if (prob) {
        error.set(uiText(prob));
        return;
      }
      const args = updateArgs(current, form);
      if (!args) {
        modalOpen.set(false);
        return;
      }
      busy.set(true);
      error.set("");
      try {
        await host.call<ChannelResults["update"]>("channels", "update", args);
        modalOpen.set(false);
      } catch (cause) {
        error.set(channelProblem(cause));
      } finally {
        busy.set(false);
      }
    } else {
      const form = {
        platform: platform(),
        accountId: accountId(),
        name: name(),
        token: token(),
        appToken: appToken(),
        verifyToken: verifyToken(),
        baseUrl: baseUrl(),
        senders: senderCheck.senders,
        target,
        language: language(),
        mirror: mirror(),
        guilds: guilds(),
        enabled: canEnable(senderCheck.senders),
      };
      const prob = addProblem(form);
      if (prob) {
        error.set(uiText(prob));
        return;
      }
      if (!addReady(form)) {
        error.set(uiText("channelMissingFields"));
        return;
      }
      busy.set(true);
      error.set("");
      try {
        await host.call<ChannelResults["add"]>(
          "channels",
          "add",
          addArgs(form),
        );
        modalOpen.set(false);
      } catch (cause) {
        error.set(channelProblem(cause));
      } finally {
        busy.set(false);
      }
    }
  }

  async function toggleChannel(ch: ChannelView, enabled: boolean) {
    if (busy() || !host.can("channels.setEnabled")) return;
    busy.set(true);
    listError.set("");
    try {
      await host.call("channels", "setEnabled", {
        channelId: ch.id,
        enabled,
      });
    } catch (cause) {
      listError.set(channelProblem(cause));
    } finally {
      busy.set(false);
    }
  }

  async function deleteChannel(id: string) {
    if (busy()) return;
    busy.set(true);
    listError.set("");
    try {
      await host.call("channels", "remove", { channelId: id });
      if (editingId() === id) modalOpen.set(false);
    } catch (cause) {
      const msg = channelProblem(cause);
      if (modalOpen()) error.set(msg);
      else listError.set(msg);
    } finally {
      busy.set(false);
    }
  }

  const targetOptions = () => [
    ...(editingChannel()
      ? []
      : [
          {
            value: "new",
            label: uiText("channelTargetNew"),
          },
        ]),
    { value: "captain", label: uiText("channelTargetCaptainOption") },
    ...groups(editingChannel()).map((g) => ({
      value: `group:${g.id}`,
      label: g.name,
    })),
  ];

  return (
    <View testID="next-settings-channels" style={{ gap: space[20] }}>
      <SetSectionIntro
        description={uiText("channelsHint")}
        action={
          <SetButton
            testID="next-channels-add-btn"
            label={uiText("channelsAdd")}
            tone="primary"
            icon="plus"
            disabled={!host.can("channels.add")}
            onPress={() => openModal()}
          />
        }
      />

      <SetSection
        searchRowId="channels-list"
        title={
          lang() === "zh"
            ? `已配置的渠道 · ${channels().length}`
            : `Configured Channels · ${channels().length}`
        }
      >
        <If
          when={channels().length}
          else={
            <NextEmptyState
              testID="next-settings-channels-empty"
              size="card"
              load={channelsLoad}
              loading={
                <NextListSkeleton
                  label={text("nextLoadingSettings")}
                  compact
                  rows={3}
                />
              }
              empty={{
                title:
                  lang() === "zh"
                    ? "暂无已配置的聊天渠道"
                    : "No chat channels configured yet",
              }}
            />
          }
        >
          <Each of={channels()} key={(ch) => ch.id}>
            {(ch, idx) => (
              <SetRow
                testID={`next-channel-row-${ch().id}`}
                divider={idx() > 0}
                title={ch().name}
                titleBadge={
                  <SetPill
                    label={uiText(statusLabel[ch().status])}
                    tone={statusTone(ch().status)}
                  />
                }
                description={(() => {
                  const target = ch().target;
                  const targetName =
                    target.kind === "group" ? target.name : "Captain";
                  const allowText = ch().allowedSenders.length
                    ? ch().allowedSenders.join(", ")
                    : lang() === "zh"
                      ? "未设白名单"
                      : "No allowlist";
                  return [
                    uiText(platformLabel[ch().platform]),
                    ch().accountId,
                    targetName,
                    allowText,
                    ch().lastError ? `⚠ ${ch().lastError}` : undefined,
                  ]
                    .filter(Boolean)
                    .join(" · ");
                })()}
                trailing={
                  <View style={{ ...row, gap: space[8] }}>
                    <SetToggle
                      testID={`next-channel-toggle-${ch().id}`}
                      label={ch().name}
                      checked={ch().enabled}
                      disabled={
                        busy() ||
                        !host.can("channels.setEnabled") ||
                        (!ch().enabled && !canEnable(ch().allowedSenders))
                      }
                      onChange={(next) => void toggleChannel(ch(), next)}
                    />
                    <SetIconButton
                      testID={`next-channel-edit-${ch().id}`}
                      icon="pencil"
                      label={uiText("edit")}
                      onPress={() => openModal(ch())}
                    />
                    <SetIconButton
                      testID={`next-channel-delete-${ch().id}`}
                      icon="close"
                      label={uiText("delete")}
                      onPress={() => void deleteChannel(ch().id)}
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
          testID="next-channel-modal"
          title={
            editingChannel()
              ? uiText("channelEditTitle", { name: editingChannel()!.name })
              : uiText("channelAddTitle")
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
              <If when={editingId()} else={<View />}>
                <SetButton
                  testID="next-channel-modal-delete"
                  label={uiText("delete")}
                  tone="danger"
                  disabled={busy()}
                  onPress={() => void deleteChannel(editingId()!)}
                />
              </If>
              <View style={{ ...row, gap: space[8] }}>
                <SetButton
                  label={uiText("cancel")}
                  disabled={busy()}
                  onPress={() => modalOpen.set(false)}
                />
                <SetButton
                  testID="next-channel-modal-save"
                  label={uiText("save")}
                  tone="primary"
                  disabled={busy()}
                  onPress={() => void saveChannel()}
                />
              </View>
            </View>
          }
        >
          <View style={{ gap: space[12] }}>
            <View style={{ ...row, gap: space[12], alignItems: "flex-start" }}>
              <SetFormField
                label={lang() === "zh" ? "渠道名称" : "Channel Name"}
                style={{ flex: 1 }}
              >
                <SetInput
                  testID="next-channel-name-input"
                  label="Channel Name"
                  value={name()}
                  placeholder="eta-alerts-bot"
                  onChange={name.set}
                />
              </SetFormField>
              <SetFormField
                label={uiText("channelPlatform")}
                style={{ flex: 1 }}
              >
                <SetSelect
                  label={uiText("channelPlatform")}
                  value={platform()}
                  disabled={Boolean(editingId())}
                  fullWidth
                  options={platforms.map((p) => ({
                    value: p,
                    label: uiText(platformLabel[p]),
                  }))}
                  onChange={(v) => {
                    if (platform() === v) return;
                    platform.set(v as ChannelPlatform);
                    accountId.set("");
                    token.set("");
                    appToken.set("");
                    verifyToken.set("");
                    sendersText.set("");
                    baseUrl.set("");
                    guilds.set(false);
                    error.set("");
                  }}
                />
              </SetFormField>
            </View>

            <If when={spec()}>
              {(item) => (
                <SetFormField label={item().accountLabel}>
                  <SetInput
                    testID="next-channel-account-input"
                    label={item().accountLabel}
                    value={accountId()}
                    mono
                    readonly={Boolean(editingId())}
                    onChange={accountId.set}
                  />
                </SetFormField>
              )}
            </If>
            <If when={spec()?.appLabel}>
              <SetFormField label={spec()?.appLabel ?? ""}>
                <SetInput
                  testID="next-channel-app-token-input"
                  label={spec()?.appLabel ?? ""}
                  value={appToken()}
                  mono
                  masked
                  onChange={appToken.set}
                />
              </SetFormField>
            </If>
            <If when={spec()?.verifyLabel}>
              <SetFormField label={spec()?.verifyLabel ?? ""}>
                <SetInput
                  testID="next-channel-verify-token-input"
                  label={spec()?.verifyLabel ?? ""}
                  value={verifyToken()}
                  mono
                  masked
                  onChange={verifyToken.set}
                />
              </SetFormField>
            </If>
            <SetFormField
              label={spec()?.secretLabel ?? "Bot Token"}
              hint={
                editingId()
                  ? uiText(
                      spec()?.appLabel
                        ? "channelSlackSaved"
                        : "channelTokenSaved",
                    )
                  : spec()
                    ? uiText(platformText.tokenHint[platform()])
                    : ""
              }
            >
              <SetInput
                testID="next-channel-token-input"
                label={spec()?.secretLabel ?? "Bot Token"}
                value={token()}
                placeholder={platform() === "telegram" ? "123456:ABC-…" : ""}
                mono
                masked
                onChange={token.set}
              />
            </SetFormField>

            <View style={{ ...row, gap: space[12], alignItems: "flex-start" }}>
              <SetFormField
                label={lang() === "zh" ? "目标群聊" : "Target Chat"}
                style={{ flex: 1 }}
              >
                <SetSelect
                  label="Target Chat"
                  value={targetKey()}
                  fullWidth
                  options={targetOptions()}
                  onChange={targetKey.set}
                />
              </SetFormField>
              <SetFormField
                label={lang() === "zh" ? "回复语言" : "Language"}
                style={{ flex: 1 }}
              >
                <SetSelect
                  label="Language"
                  value={language()}
                  fullWidth
                  options={(["zh", "en"] as const).map((l) => ({
                    value: l,
                    label: uiText(languageLabel[l]),
                  }))}
                  onChange={(v) => language.set(v as ChannelLanguage)}
                />
              </SetFormField>
            </View>

            <SetFormField
              label={
                lang() === "zh"
                  ? "发送者白名单（ID，逗号分隔）"
                  : "Sender Allowlist (comma-separated IDs)"
              }
              hint={spec() ? uiText(platformText.sendersHint[platform()]) : ""}
            >
              <SetInput
                testID="next-channel-senders-input"
                label="Sender Allowlist"
                value={sendersText()}
                placeholder={uiText(platformText.senderPlaceholder[platform()])}
                mono
                onChange={sendersText.set}
              />
            </SetFormField>

            <If when={platform() === "weixin"}>
              <SetFormField label="Base URL">
                <SetInput
                  testID="next-channel-baseurl-input"
                  label="Base URL"
                  value={baseUrl()}
                  placeholder={DEFAULT_WEIXIN_BASE_URL}
                  mono
                  onChange={baseUrl.set}
                />
              </SetFormField>
            </If>

            <View style={{ ...row, gap: space[16], alignItems: "center" }}>
              <SetFormField
                label={lang() === "zh" ? "同步回复到渠道" : "Mirror replies"}
                style={{ flex: 1 }}
                trailing={
                  <SetToggle
                    label="Mirror replies"
                    checked={mirror()}
                    onChange={mirror.set}
                  />
                }
              />
              <If when={platform() === "discord"}>
                <SetFormField
                  label={lang() === "zh" ? "允许服务器频道" : "Allow guilds"}
                  style={{ flex: 1 }}
                  trailing={
                    <SetToggle
                      label="Allow guilds"
                      checked={guilds()}
                      onChange={guilds.set}
                    />
                  }
                />
              </If>
            </View>

            <If when={error()}>
              {(msg) => <SetStatusBanner tone="red" text={msg()} />}
            </If>
          </View>
        </Modal>
      </If>
    </View>
  );
}
