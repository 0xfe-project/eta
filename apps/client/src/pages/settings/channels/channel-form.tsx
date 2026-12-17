import type {
  ChannelLanguage,
  ChannelPlatform,
  ChannelPlatformDescriptor,
  ChannelResults,
  ChannelView,
} from "@eta/client-contracts";
import type { TargetChoice } from "./model";
import { directPlatform } from "@eta/client-contracts/channels";
import { signal, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  dialogWidth,
  Field,
  Label,
  Modal,
  row,
  SmoothScroll,
} from "../../../components";
import { ToggleSwitch } from "../../../components/toggle-switch";
import { control, space, weight } from "../../../components/tokens";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { Callout, FormField } from "../../../ui";
import { senderName } from "../../chat/social-face";
import { WarningLine } from "../section";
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
  updateArgs,
  useChannelPlatforms,
  withSender,
} from "./model";
import { WeixinConnect } from "./weixin-connect";

/** The form scrolls inside the dialog when the window is shorter than it. */
const bodyMaxHeight = 480;

type Kind = TargetChoice["kind"];

const languages: ChannelLanguage[] = ["zh", "en"];

/**
 * Adding a channel (no `channel`) or editing one. Editing never offers a new group, and a token
 * left empty is a token left as it is: the host never says what it holds.
 */
export function ChannelForm(props: {
  channel?: ChannelView;
  phone: boolean;
  onClose: () => void;
}) {
  const host = useHost();
  const channel = props.channel;
  const live = () =>
    host
      .list<ChannelView>("channels")
      .find((item) => item.id === channel?.id) ?? channel;
  const name = signal(channel?.name ?? "");
  const platforms = useChannelPlatforms();
  const platform = signal<ChannelPlatform>(
    channel?.platform ?? platforms()[0]?.id ?? "",
  );
  const accountId = signal(channel?.accountId ?? "");
  const spec = () => directPlatform(platform());
  const descriptor = () => platforms().find((item) => item.id === platform());
  const config = signal<Record<string, string>>({});
  const token = signal("");
  const appToken = signal("");
  const verifyToken = signal("");
  const baseUrl = signal(channel?.baseUrl ?? "");
  const senders = signal<string[]>([...(channel?.allowedSenders ?? [])]);
  const names = signal<Record<string, string>>({ ...channel?.senderNames });
  const draft = signal("");
  const senderProblem = signal<Parameters<typeof uiText>[0] | undefined>(
    undefined,
  );
  const target = signal<TargetChoice>(
    channel ? choiceOf(channel.target) : { kind: "captain" },
  );
  const language = signal<ChannelLanguage>(
    channel?.language ?? startLanguage(formatLocale()),
  );
  const mirror = signal(channel?.mirror ?? false);
  const guilds = signal(channel?.guilds ?? false);
  const wantsEnabled = signal(false);
  const busy = signal(false);
  const problem = signal("");

  const groups = () => groupOptions(host.conversations(), channel?.target);
  const enabled = () => wantsEnabled() && canEnable(senders());
  const reauth = () => live()?.status === "needs_reauth";
  const guildsLabel = () =>
    uiText(platform() === "discord" ? "channelGuilds" : "channelGuildsPlugin");
  const kinds = (): Kind[] =>
    channel ? ["group", "captain"] : ["new", "group", "captain"];
  const kindLabel = {
    new: "channelTargetNew",
    group: "channelTargetGroup",
    captain: "channelTargetCaptainOption",
  } as const satisfies Record<Kind, Parameters<typeof uiText>[0]>;

  /** Another platform's token and ids mean nothing here: the form starts over. */
  function pickPlatform(next: ChannelPlatform) {
    if (next === platform()) return;
    platform.set(next);
    token.set("");
    appToken.set("");
    verifyToken.set("");
    accountId.set("");
    config.set({});
    baseUrl.set("");
    senders.set([]);
    names.set({});
    guilds.set(false);
    draft.set("");
    senderProblem.set(undefined);
  }

  function pick(kind: Kind) {
    const now = target();
    if (kind === now.kind) return;
    target.set(kind === "group" ? { kind, id: "" } : { kind });
  }
  const groupId = () => {
    const now = target();
    return now.kind === "group" ? now.id : "";
  };

  /** What is typed in the sender field is part of the list: adding it is not another click. */
  function commitDraft(): string[] | undefined {
    if (draft().trim() === "") return senders();
    const next = addSenders(senders(), draft(), platform());
    senderProblem.set(next.problem);
    if (next.problem) return undefined;
    senders.set(next.senders);
    draft.set("");
    return next.senders;
  }
  function addDraft() {
    commitDraft();
  }

  const edit = (platform: ChannelPlatformDescriptor) => ({
    platform,
    config: config(),
    accountId: accountId(),
    baseUrl: baseUrl(),
    name: name(),
    token: token(),
    appToken: appToken(),
    verifyToken: verifyToken(),
    senders: senders(),
    senderNames: names(),
    target: target(),
    language: language(),
    mirror: mirror(),
    guilds: guilds(),
  });
  const blocked = () => {
    const selected = descriptor();
    if (!selected) return uiText("channelHintPluginMissing");
    const found = channel
      ? editProblem(live()!, edit(selected))
      : addProblem({ ...edit(selected), enabled: enabled() });
    return found ? uiText(found) : undefined;
  };
  const ready = () => {
    const selected = descriptor();
    return (
      selected !== undefined &&
      name().trim() !== "" &&
      (channel
        ? editProblem(live()!, edit(selected)) === undefined
        : addReady({ ...edit(selected), enabled: enabled() }))
    );
  };

  async function save() {
    const selected = descriptor();
    if (!selected || busy() || !ready()) return;
    const list = commitDraft();
    if (!list) return;
    busy.set(true);
    problem.set("");
    try {
      if (channel) {
        const args = updateArgs(live()!, { ...edit(selected), senders: list });
        if (args)
          await host.call<ChannelResults["update"]>("channels", "update", args);
      } else {
        await host.call<ChannelResults["add"]>(
          "channels",
          "add",
          addArgs({
            ...edit(selected),
            senders: list,
            enabled: enabled() && canEnable(list),
          }),
        );
      }
      props.onClose();
    } catch (failure) {
      problem.set(channelProblem(failure));
    } finally {
      busy.set(false);
    }
  }

  const fieldStyle = () =>
    props.phone
      ? { height: control.touch, paddingHorizontal: space[12] }
      : undefined;

  return (
    <Modal
      title={
        channel
          ? uiText("channelEditTitle", { name: channel.name })
          : uiText("channelAddTitle")
      }
      phone={props.phone}
      sheet={props.phone}
      width={props.phone ? undefined : dialogWidth.md}
      modalFocus
      overPhoneNavigation
      dismissible={!busy()}
      onClose={props.onClose}
    >
      <SmoothScroll
        style={props.phone ? undefined : { maxHeight: bodyMaxHeight }}
      >
        <View style={{ padding: space[16], gap: space[16] }}>
          <View style={{ gap: space[4] }}>
            <Label variant="small" weight={weight.strong}>
              {uiText("channelPlatform")}
            </Label>
            <If
              when={!channel}
              else={<Label>{platformName(platform(), descriptor())}</Label>}
            >
              <ActionMenu
                label={uiText("channelPlatform")}
                value={platformName(platform(), descriptor())}
                triggerStyle={{
                  height: props.phone ? control.touch : control.md,
                }}
              >
                <Each of={platforms()} key={(item) => item.id}>
                  {(item) => (
                    <ActionItem
                      label={platformName(item().id, item())}
                      checked={platform() === item().id}
                      onSelect={() => pickPlatform(item().id)}
                    />
                  )}
                </Each>
              </ActionMenu>
            </If>
          </View>
          <If when={platform() === "weixin"}>
            <WeixinConnect
              phone={props.phone}
              onConnected={(found) => {
                token.set(found.token);
                baseUrl.set(found.baseUrl);
                senders.set(withSender(senders(), found.userId));
                senderProblem.set(undefined);
              }}
            />
          </If>
          <FormField label={uiText("channelName")}>
            <Field
              label={uiText("channelName")}
              placeholder={uiText(platformText("namePlaceholder", platform()))}
              value={name()}
              compact
              autoFocus={!channel}
              style={fieldStyle()}
              onChange={name.set}
              onSubmit={() => void save()}
            />
          </FormField>
          <If when={descriptor() && descriptor()?.fields === undefined}>
            <If when={spec()}>
              {(item) => (
                <FormField label={item().accountLabel}>
                  <If
                    when={channel?.accountId}
                    else={
                      <Field
                        label={item().accountLabel}
                        value={accountId()}
                        compact
                        style={fieldStyle()}
                        onChange={accountId.set}
                      />
                    }
                  >
                    {(id) => <Label>{id()}</Label>}
                  </If>
                </FormField>
              )}
            </If>
            <If when={spec()?.appLabel}>
              <FormField label={spec()?.appLabel ?? ""}>
                <Field
                  label={spec()?.appLabel ?? ""}
                  value={appToken()}
                  masked
                  compact
                  style={fieldStyle()}
                  onChange={appToken.set}
                />
              </FormField>
            </If>
            <If when={spec()?.verifyLabel}>
              <FormField label={spec()?.verifyLabel ?? ""}>
                <Field
                  label={spec()?.verifyLabel ?? ""}
                  value={verifyToken()}
                  masked
                  compact
                  style={fieldStyle()}
                  onChange={verifyToken.set}
                />
              </FormField>
            </If>
            <FormField
              label={spec()?.secretLabel ?? uiText("channelToken")}
              hint={
                channel?.tokenSet
                  ? uiText(
                      spec()?.appLabel
                        ? "channelSlackSaved"
                        : "channelTokenSaved",
                    )
                  : uiText(platformText("tokenHint", platform()))
              }
            >
              <If when={reauth()}>
                <WarningLine
                  text={uiText("channelTokenReauth", {
                    platform: platformName(platform(), descriptor()),
                  })}
                />
              </If>
              <Field
                label={spec()?.secretLabel ?? uiText("channelToken")}
                value={token()}
                masked
                compact
                autoFocus={reauth()}
                style={fieldStyle()}
                onChange={token.set}
                onSubmit={() => void save()}
              />
            </FormField>
          </If>
          <Each of={descriptor()?.fields ?? []} key={(field) => field.key}>
            {(field) => (
              <FormField
                label={field().label}
                hint={uiText(
                  channel ? "channelConfigKeep" : "channelConfigHint",
                )}
              >
                <Field
                  label={field().label}
                  value={configValue(config(), field().key)}
                  masked={field().secret === true}
                  compact
                  style={fieldStyle()}
                  onChange={(value) =>
                    config.set({ ...config(), [field().key]: value })
                  }
                  onSubmit={() => void save()}
                />
              </FormField>
            )}
          </Each>
          <If when={platform() === "weixin"}>
            <FormField
              label={uiText("channelBaseUrl")}
              hint={uiText("channelBaseUrlHint")}
            >
              <Field
                label={uiText("channelBaseUrl")}
                placeholder={DEFAULT_WEIXIN_BASE_URL}
                value={baseUrl()}
                compact
                style={fieldStyle()}
                onChange={baseUrl.set}
                onSubmit={() => void save()}
              />
            </FormField>
          </If>
          <FormField
            label={uiText("channelSenders")}
            hint={uiText(platformText("sendersHint", platform()))}
            error={senderProblem() ? uiText(senderProblem()!) : undefined}
          >
            <Each of={senders()} key={(id) => id}>
              {(id) => (
                <View style={{ gap: space[4] }}>
                  <View
                    style={{ ...row, gap: space[8], minHeight: control.md }}
                  >
                    <Label
                      variant="small"
                      lines={1}
                      style={{ flex: 1, minWidth: 0 }}
                    >
                      {id()}
                    </Label>
                    <Button
                      label={uiText("channelSenderRemove", { id: id() })}
                      icon="close"
                      iconOnly
                      tone="ghost"
                      onPress={() =>
                        senders.set(senders().filter((item) => item !== id()))
                      }
                    />
                  </View>
                  <Field
                    label={uiText("channelSenderName", { id: id() })}
                    placeholder={
                      channel
                        ? senderName(
                            host,
                            channel.id,
                            platform(),
                            id(),
                            undefined,
                          )
                        : id()
                    }
                    value={configValue(names(), id())}
                    compact
                    style={fieldStyle()}
                    onChange={(value) =>
                      names.set({ ...names(), [id()]: value })
                    }
                    onSubmit={() => void save()}
                  />
                </View>
              )}
            </Each>
            <Label variant="small" tone="muted">
              {uiText("channelSenderNameHint")}
            </Label>
            <View style={{ ...row, gap: space[8] }}>
              <Field
                label={uiText("channelSenders")}
                placeholder={uiText(
                  platformText("senderPlaceholder", platform()),
                )}
                value={draft()}
                compact
                style={{ flex: 1, minWidth: 0, ...fieldStyle() }}
                onChange={(value) => {
                  draft.set(value);
                  senderProblem.set(undefined);
                }}
                onSubmit={addDraft}
              />
              <Button
                label={uiText("channelSenderAdd")}
                icon="plus"
                size={props.phone ? control.touch : control.md}
                disabled={draft().trim() === ""}
                onPress={addDraft}
              />
            </View>
          </FormField>
          <If when={descriptor()?.guilds}>
            <View style={{ gap: space[4] }}>
              <View style={{ ...row, gap: space[16] }}>
                <Label style={{ flex: 1, minWidth: 0 }}>{guildsLabel()}</Label>
                <ToggleSwitch
                  label={guildsLabel()}
                  checked={guilds()}
                  onChange={guilds.set}
                />
              </View>
              <Label variant="small" tone="muted">
                {uiText(
                  platform() === "discord"
                    ? "channelGuildsHint"
                    : "channelGuildsHintPlugin",
                )}
              </Label>
            </View>
          </If>
          <View style={{ gap: space[4] }}>
            <View style={{ ...row, gap: space[16] }}>
              <Label style={{ flex: 1, minWidth: 0 }}>
                {uiText("channelMirror")}
              </Label>
              <ToggleSwitch
                label={uiText("channelMirror")}
                checked={mirror()}
                onChange={mirror.set}
              />
            </View>
            <Label variant="small" tone="muted">
              {uiText("channelMirrorHint")}
            </Label>
          </View>
          <View style={{ gap: space[4] }}>
            <Label variant="small" weight={weight.strong}>
              {uiText("channelTarget")}
            </Label>
            <ActionMenu
              label={uiText("channelTarget")}
              value={uiText(kindLabel[target().kind])}
              triggerStyle={{
                height: props.phone ? control.touch : control.md,
              }}
            >
              <Each of={kinds()} key={(kind) => kind}>
                {(kind) => (
                  <ActionItem
                    label={uiText(kindLabel[kind()])}
                    checked={target().kind === kind()}
                    onSelect={() => pick(kind())}
                  />
                )}
              </Each>
            </ActionMenu>
            <If when={target().kind === "new"}>
              <Label variant="small" tone="muted">
                {uiText("channelTargetNewHint", {
                  platform: descriptor()?.label ?? platform(),
                  name: name().trim() || "…",
                })}
              </Label>
            </If>
            <If when={target().kind === "group"}>
              <If
                when={groups().length}
                else={
                  <Label variant="small" tone="muted">
                    {uiText("channelTargetGroupNone")}
                  </Label>
                }
              >
                <ActionMenu
                  label={uiText("channelTargetGroupPick")}
                  value={
                    groups().find((item) => item.id === groupId())?.name ??
                    uiText("channelTargetGroupPick")
                  }
                  triggerStyle={{
                    height: props.phone ? control.touch : control.md,
                  }}
                >
                  <Each of={groups()} key={(item) => item.id}>
                    {(item) => (
                      <ActionItem
                        label={item().name}
                        checked={groupId() === item().id}
                        onSelect={() =>
                          target.set({ kind: "group", id: item().id })
                        }
                      />
                    )}
                  </Each>
                </ActionMenu>
              </If>
            </If>
            <If when={target().kind === "captain"}>
              <Callout
                tone="warning"
                icon="warning"
                title={uiText("channelCaptainWarningTitle")}
                description={uiText("channelCaptainWarning")}
              />
            </If>
          </View>
          <View style={{ gap: space[4] }}>
            <Label variant="small" weight={weight.strong}>
              {uiText("channelLanguage")}
            </Label>
            <ActionMenu
              label={uiText("channelLanguage")}
              value={uiText(languageLabel[language()])}
              triggerStyle={{
                height: props.phone ? control.touch : control.md,
              }}
            >
              <Each of={languages} key={(item) => item}>
                {(item) => (
                  <ActionItem
                    label={uiText(languageLabel[item()])}
                    checked={language() === item()}
                    onSelect={() => language.set(item())}
                  />
                )}
              </Each>
            </ActionMenu>
            <Label variant="small" tone="muted">
              {uiText("channelLanguageHint")}
            </Label>
          </View>
          <If when={!channel}>
            <View style={{ gap: space[4] }}>
              <View style={{ ...row, gap: space[16] }}>
                <Label style={{ flex: 1, minWidth: 0 }}>
                  {uiText("channelEnableNow")}
                </Label>
                <ToggleSwitch
                  label={uiText("channelEnableNow")}
                  checked={enabled()}
                  disabled={!canEnable(senders())}
                  onChange={wantsEnabled.set}
                />
              </View>
              <If when={!canEnable(senders())}>
                <Label variant="small" tone="muted">
                  {uiText("channelEnableNeedsSenders")}
                </Label>
              </If>
            </View>
          </If>
          <If when={blocked()}>
            {(text) => (
              <Label variant="small" tone="red">
                {text()}
              </Label>
            )}
          </If>
          <If when={problem()}>
            <Label variant="small" tone="red">
              {problem()}
            </Label>
          </If>
          <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
            <Button
              label={uiText("cancel")}
              size={props.phone ? control.touch : control.md}
              disabled={busy()}
              onPress={props.onClose}
            />
            <Button
              label={channel ? uiText("save") : uiText("channelCreate")}
              tone="primary"
              size={props.phone ? control.touch : control.md}
              busy={busy()}
              disabled={!ready()}
              onPress={() => void save()}
            />
          </View>
        </View>
      </SmoothScroll>
    </Modal>
  );
}
