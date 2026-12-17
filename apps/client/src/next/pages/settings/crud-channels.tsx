import type {
  ChannelLanguage,
  ChannelPlatform,
  ChannelPlatformDescriptor,
  ChannelResults,
  ChannelView,
} from "@eta/client-contracts";
import type { TargetChoice } from "../../../shared/channel-model";
import { directPlatform } from "@eta/client-contracts/channels";
import { Image, signal, View } from "nsh";
import { formatLocale, uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { PLATFORM_LOGO_SOURCES } from "../../../shared/channel-message";
import {
  addArgs,
  addProblem,
  addReady,
  addSenders,
  canEnable,
  channelProblem,
  choiceOf,
  configValue,
  DEFAULT_WEIXIN_BASE_URL,
  editProblem,
  groupOptions,
  languageLabel,
  platformName,
  platformText,
  startLanguage,
  statusLabel,
  statusTone,
  updateArgs,
  useChannelPlatforms,
  withSender,
} from "../../../shared/channel-model";
import { row } from "../../../shared/theme";
import { avatar, space, weight } from "../../../shared/tokens";
import {
  KubaiIcon,
  Modal,
  NextEmptyState,
  NextListSkeleton,
  NextText,
} from "../../ui";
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
import { NextWeixinConnect } from "./weixin-connect";

const modalWidth = 520;

export function ChannelsSection() {
  const host = useHost();
  const text = useText();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");

  const channelsLoad = useLoadState({ targets: () => ["channels"] });
  const channels = () => host.list<ChannelView>("channels");
  const platforms = useChannelPlatforms();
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
  const config = signal<Record<string, string>>({});
  const baseUrl = signal("");
  const mirror = signal(false);
  const guilds = signal(false);
  const targetKey = signal("captain");
  /** Allowlist of the draft, one chip per sender, each with an optional name. */
  const senders = signal<string[]>([]);
  const senderNames = signal<Record<string, string>>({});
  const senderDraft = signal("");
  const senderProblem = signal<Parameters<typeof uiText>[0] | undefined>(
    undefined,
  );
  const busy = signal(false);
  const error = signal("");
  const listError = signal("");

  const editingChannel = () =>
    editingId() ? channels().find((ch) => ch.id === editingId()) : undefined;
  const descriptorOf = (
    id: ChannelPlatform,
  ): ChannelPlatformDescriptor | undefined =>
    platforms().find((item) => item.id === id);
  const descriptor = () => descriptorOf(platform());

  function pickPlatform(next: ChannelPlatform) {
    if (next === platform()) return;
    platform.set(next);
    accountId.set("");
    token.set("");
    config.set({});
    appToken.set("");
    verifyToken.set("");
    baseUrl.set("");
    guilds.set(false);
    senders.set([]);
    senderNames.set({});
    senderDraft.set("");
    senderProblem.set(undefined);
    error.set("");
  }

  function openModal(ch?: ChannelView) {
    error.set("");
    accountId.set(ch?.accountId ?? "");
    if (ch) {
      editingId.set(ch.id);
      name.set(ch.name);
      platform.set(ch.platform);
      language.set(ch.language);
      token.set("");
      config.set({});
      appToken.set("");
      verifyToken.set("");
      baseUrl.set(ch.baseUrl ?? "");
      mirror.set(ch.mirror ?? false);
      guilds.set(ch.guilds ?? false);
      const chosen = choiceOf(ch.target);
      targetKey.set(chosen.kind === "group" ? `group:${chosen.id}` : "captain");
      senders.set([...ch.allowedSenders]);
      senderNames.set({ ...ch.senderNames });
    } else {
      editingId.set(undefined);
      name.set("");
      platform.set(platforms()[0]?.id ?? "telegram");
      language.set(startLanguage(formatLocale()));
      token.set("");
      config.set({});
      appToken.set("");
      verifyToken.set("");
      baseUrl.set("");
      mirror.set(false);
      guilds.set(false);
      targetKey.set("captain");
      senders.set([]);
      senderNames.set({});
    }
    senderDraft.set("");
    senderProblem.set(undefined);
    modalOpen.set(true);
  }

  /** What is typed in the sender field is part of the list: adding it is not another click. */
  function commitDraft(): string[] | undefined {
    if (senderDraft().trim() === "") return senders();
    const next = addSenders(senders(), senderDraft(), platform());
    senderProblem.set(next.problem);
    if (next.problem) return undefined;
    senders.set(next.senders);
    senderDraft.set("");
    return next.senders;
  }

  function parseTarget(key: string): TargetChoice {
    if (key === "new") return { kind: "new" };
    if (key.startsWith("group:"))
      return { kind: "group", id: key.slice("group:".length) };
    return { kind: "captain" };
  }

  async function saveChannel() {
    if (busy()) return;
    const selected = descriptor();
    if (!selected) {
      error.set(uiText("channelHintPluginMissing"));
      return;
    }
    const list = commitDraft();
    if (!list) return;
    const target = parseTarget(targetKey());
    const current = editingChannel();

    if (current) {
      const form = {
        platform: selected,
        accountId: accountId(),
        config: config(),
        name: name(),
        token: token(),
        appToken: appToken(),
        verifyToken: verifyToken(),
        baseUrl: baseUrl(),
        senders: list,
        senderNames: senderNames(),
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
        platform: selected,
        accountId: accountId(),
        config: config(),
        name: name(),
        token: token(),
        appToken: appToken(),
        verifyToken: verifyToken(),
        baseUrl: baseUrl(),
        senders: list,
        senderNames: senderNames(),
        target,
        language: language(),
        mirror: mirror(),
        guilds: guilds(),
        enabled: canEnable(list),
      };
      const prob = addProblem(form);
      if (prob) {
        error.set(uiText(prob));
        return;
      }
      if (!addReady(form)) {
        error.set(
          selected.fields
            ? lang() === "zh"
              ? "请填写渠道名称与所有必填配置项"
              : "Channel name and all required configuration fields are required"
            : lang() === "zh"
              ? "请填写渠道名称与 Bot Token"
              : "Channel name and Bot Token are required",
        );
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

  const platformOptions = () => {
    const list = platforms().map((item) => ({
      value: item.id,
      label: platformName(item.id, item),
    }));
    const current = platform();
    if (current && !list.some((item) => item.value === current))
      list.unshift({ value: current, label: platformName(current) });
    return list;
  };

  return (
    <View testID="next-settings-channels" style={{ gap: space[20] }}>
      <SetSectionIntro
        description={
          lang() === "zh"
            ? "把群聊与待处理消息桥接到外部 IM 平台"
            : uiText("channelsHint")
        }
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
              >
                <View style={{ ...row, flex: 1, minWidth: 0, gap: space[8] }}>
                  <If
                    when={PLATFORM_LOGO_SOURCES[ch().platform]}
                    else={
                      <KubaiIcon name="chat" size={avatar.md} tone="muted" />
                    }
                  >
                    {(src) => (
                      <Image
                        testID={`next-settings-channel-logo-${ch().platform}`}
                        src={src()}
                        fadeDuration={0}
                        style={{
                          width: avatar.md,
                          height: avatar.md,
                          flexShrink: 0,
                        }}
                      />
                    )}
                  </If>
                  <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                    <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                      <View
                        style={{
                          ...row,
                          minHeight: avatar.md,
                          maxWidth: "100%",
                        }}
                      >
                        <NextText
                          variant="body"
                          weight={weight.medium}
                          style={{
                            flexShrink: 1,
                            minWidth: 0,
                            paddingRight: space[4],
                          }}
                        >
                          {ch().name}
                        </NextText>
                      </View>
                      <SetPill
                        label={uiText(statusLabel[ch().status])}
                        tone={statusTone(ch().status)}
                      />
                    </View>
                    <NextText variant="small" tone="muted" lines={2}>
                      {(() => {
                        const target = ch().target;
                        const targetName =
                          target.kind === "group" ? target.name : "Captain";
                        const allowText = ch().allowedSenders.length
                          ? ch().allowedSenders.join(", ")
                          : lang() === "zh"
                            ? "未设白名单"
                            : "No allowlist";
                        return [
                          platformName(
                            ch().platform,
                            descriptorOf(ch().platform),
                          ),
                          ch().accountId,
                          targetName,
                          allowText,
                          ch().lastError ? `⚠ ${ch().lastError}` : undefined,
                        ]
                          .filter(Boolean)
                          .join(" · ");
                      })()}
                    </NextText>
                  </View>
                </View>
              </SetRow>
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
                  disabled={busy() || !descriptor()}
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
                  placeholder={uiText(
                    platformText("namePlaceholder", platform()),
                  )}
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
                  options={platformOptions()}
                  onChange={(v) => pickPlatform(v as ChannelPlatform)}
                />
              </SetFormField>
            </View>

            <If when={!descriptor()}>
              <SetStatusBanner
                tone="warning"
                text={uiText("channelHintPluginMissing")}
              />
            </If>

            <If when={platform() === "weixin"}>
              <NextWeixinConnect
                onConnected={(found) => {
                  token.set(found.token);
                  baseUrl.set(found.baseUrl);
                  senders.set(withSender(senders(), found.userId));
                  senderProblem.set(undefined);
                }}
              />
            </If>

            <If when={descriptor() && descriptor()?.fields === undefined}>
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
                      ? uiText(platformText("tokenHint", platform()))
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
            </If>

            <Each of={descriptor()?.fields ?? []} key={(field) => field.key}>
              {(field) => (
                <SetFormField
                  label={field().label}
                  hint={uiText(
                    editingId() ? "channelConfigKeep" : "channelConfigHint",
                  )}
                >
                  <SetInput
                    testID={`next-channel-field-${field().key}`}
                    label={field().label}
                    value={configValue(config(), field().key)}
                    mono
                    masked={field().secret === true}
                    onChange={(value) =>
                      config.set({ ...config(), [field().key]: value })
                    }
                  />
                </SetFormField>
              )}
            </Each>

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
                  ? `发送者白名单 · ${senders().length}`
                  : `Sender Allowlist · ${senders().length}`
              }
            >
              <View style={{ gap: space[8] }}>
                <Each of={senders()} key={(id) => id}>
                  {(id) => (
                    <View
                      testID={`next-channel-sender-chip:${id()}`}
                      style={{ gap: space[4] }}
                    >
                      <View style={{ ...row, gap: space[8] }}>
                        <NextText
                          variant="small"
                          weight={weight.medium}
                          mono
                          lines={1}
                          style={{ flex: 1, minWidth: 0 }}
                        >
                          {id()}
                        </NextText>
                        <SetIconButton
                          testID={`next-channel-sender-remove:${id()}`}
                          icon="close"
                          label={uiText("channelSenderRemove", { id: id() })}
                          onPress={() =>
                            senders.set(
                              senders().filter((item) => item !== id()),
                            )
                          }
                        />
                      </View>
                      <SetInput
                        label={uiText("channelSenderName", { id: id() })}
                        value={senderNames()[id()] ?? ""}
                        placeholder={id()}
                        onChange={(value) =>
                          senderNames.set({ ...senderNames(), [id()]: value })
                        }
                      />
                    </View>
                  )}
                </Each>
                <NextText variant="caption" tone="muted">
                  {uiText(platformText("sendersHint", platform()))}
                </NextText>
                <NextText variant="caption" tone="muted">
                  {uiText("channelSenderNameHint")}
                </NextText>
                <If when={senderProblem()}>
                  {(prob) => (
                    <SetStatusBanner tone="red" text={uiText(prob())} />
                  )}
                </If>
                <View style={{ ...row, gap: space[8] }}>
                  <SetInput
                    testID="next-channel-senders-input"
                    label={uiText("channelSenders")}
                    value={senderDraft()}
                    placeholder={uiText(
                      platformText("senderPlaceholder", platform()),
                    )}
                    mono
                    onChange={(value) => {
                      senderDraft.set(value);
                      senderProblem.set(undefined);
                    }}
                    onSubmit={() => commitDraft()}
                    style={{ flex: 1, minWidth: 0 }}
                  />
                  <SetButton
                    testID="next-channel-sender-add"
                    label={uiText("channelSenderAdd")}
                    icon="plus"
                    disabled={senderDraft().trim() === ""}
                    onPress={() => commitDraft()}
                  />
                </View>
              </View>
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
              <If when={descriptor()?.guilds === true}>
                <SetFormField
                  label={uiText(
                    platform() === "discord"
                      ? "channelGuilds"
                      : "channelGuildsPlugin",
                  )}
                  style={{ flex: 1 }}
                  trailing={
                    <SetToggle
                      label={uiText(
                        platform() === "discord"
                          ? "channelGuilds"
                          : "channelGuildsPlugin",
                      )}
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
