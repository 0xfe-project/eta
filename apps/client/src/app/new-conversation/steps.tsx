import type { InputRef } from "nsh";
import type { StepProps } from "./controls";
import { mentionLabel } from "@eta/client-contracts/composer-target";
import { cleanup, effect, keymap, signal, View, windowSize } from "nsh";
import { Input } from "nsh/base";
import { localizedText as t, uiText } from "../../i18n";
import { onlyOnMachineNote } from "../../services/agent-machine";
import { shortAgentModelLabel } from "../../shared/agent-filters";
import { runtimeLabelFor } from "../../shared/agent-runtimes";
import { failureText } from "../../shared/new-conversation/place-errors";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  grow,
  nextElevation,
  row,
  textFaces,
} from "../../shared/theme";
import {
  avatar,
  border,
  control,
  icon,
  opacity,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import {
  Action,
  controlRounding,
  Entry,
  fieldSurface,
  inset,
  recessedSurface,
  rounding,
} from "./controls";
import { DirectoryStep } from "./directory";

const memberHeight = 48;
const phoneMemberHeight = 52;
const selectedFacesWidth = 388;
const footerHeight = 56;
const messageHeight = 72;
const machineShare = "36%";
const previewHeight = 144;

export function GroupSteps(props: StepProps & { close: () => void }) {
  const { group: g, ui } = props;
  const { Label, Icon } = ui;
  const c = colors();
  const el = () => nextElevation(c());
  return (
    <View style={grow}>
      <View
        style={{
          ...row,
          paddingHorizontal: inset(props.phone),
          height: space[48],
          gap: space[8],
          flexShrink: 0,
          borderBottomWidth: border.hair,
          borderColor: c().border,
        }}
      >
        <Label variant="body" weight={weight.strong}>
          {g.title()}
        </Label>
        <View
          style={{
            paddingHorizontal: space[8],
            paddingVertical: space[2],
            ...recessedSurface(ui, c()),
            borderRadius: controlRounding(ui),
          }}
        >
          <Label variant="caption" mono tone="muted">
            {`${g.step()} / 3`}
          </Label>
        </View>
        <View style={grow} />
        <View
          role="button"
          testID={`${ui.style}-new-conversation-cancel`}
          accessibilityLabel={uiText("close")}
          onPress={props.close}
          hitSlop={props.phone ? (control.touch - control.lg) / 2 : space[4]}
          focusVisibleStyle={focusRing(c())}
          hoverStyle={{
            backgroundColor:
              ui.style === "next" ? el().cardHover : c().selected,
          }}
          style={{
            ...row,
            justifyContent: "center",
            width: props.phone ? control.lg : control.md,
            height: props.phone ? control.lg : control.md,
            borderRadius: controlRounding(ui),
            cursor: "pointer",
          }}
        >
          <Icon name="close" size={icon.sm} />
        </View>
      </View>
      <If when={g.picker.error()}>
        {(failure) => (
          <View
            style={{
              paddingHorizontal: inset(props.phone),
              paddingVertical: space[8],
              backgroundColor: c().redFill,
              borderBottomWidth: border.hair,
              borderColor: c().border,
            }}
          >
            <Label variant="small" tone="red" lines={3}>
              {failureText(failure())}
            </Label>
            <If when={failure().detail && failure().code !== "other"}>
              <Label variant="caption" tone="red" lines={2}>
                {failure().detail}
              </Label>
            </If>
          </View>
        )}
      </If>
      <If when={g.step() === 1}>
        <DirectoryStep {...props} />
      </If>
      <If when={g.step() === 2}>
        <MemberStep {...props} />
      </If>
      <If when={g.step() === 3}>
        <PreviewStep {...props} />
      </If>
    </View>
  );
}

function MemberStep(props: StepProps) {
  const { group: g, ui } = props;
  const { Filters, Face, Label, Icon, StepScroll } = ui;
  const c = colors();
  const count = () => g.ids().length;
  effect(() => {
    cleanup(
      keymap.bind(
        {
          "mod+enter": () => {
            if (count() > 0) g.preview.set(true);
          },
        },
        { when: "always" },
      ),
    );
  });
  return (
    <>
      <View
        style={{
          paddingHorizontal: inset(props.phone),
          paddingTop: space[12],
          paddingBottom: space[8],
          flexShrink: 0,
        }}
      >
        <Filters filters={g.filters} phone={props.phone} />
      </View>
      <StepScroll
        style={{ ...grow, paddingHorizontal: inset(props.phone) - space[8] }}
      >
        <If when={!g.filters.matches().length}>
          <Label variant="small" tone="muted" style={{ padding: space[12] }}>
            {g.people().length
              ? uiText("agentFilterNoMatches")
              : uiText("createAnAgentFirstInSettings")}
          </Label>
        </If>
        <Each of={g.filters.matches()} key={(a) => a.id}>
          {(agent) => {
            const note = () =>
              onlyOnMachineNote(
                agent(),
                g.picker.directory()?.machineId,
                g.picker.machines(),
              );
            const selected = () => g.ids().includes(agent().id);
            const info = () =>
              [
                runtimeLabelFor(
                  agent().runtime,
                  undefined,
                  uiText("etaBuiltIn"),
                ),
                shortAgentModelLabel(agent().model ?? ""),
              ]
                .filter(Boolean)
                .join(" · ");
            return (
              <View
                role="checkbox"
                accessibilityLabel={agent().name}
                testID={`${ui.style}-agent-${agent().id}`}
                accessibilityState={{ checked: selected(), disabled: !!note() }}
                focusVisibleStyle={focusRing(c())}
                hoverStyle={
                  note() ? undefined : { backgroundColor: c().selectedSoft }
                }
                onPress={() => g.toggle(agent().id)}
                style={{
                  ...row,
                  flexShrink: 0,
                  height: props.phone ? phoneMemberHeight : memberHeight,
                  borderRadius: rounding(ui),
                  gap: space[12],
                  paddingHorizontal: space[8],
                  marginVertical: space[1],
                  opacity: note() ? opacity.disabled : 1,
                  cursor: note() ? "default" : "pointer",
                  backgroundColor: selected() ? c().selectedSoft : undefined,
                }}
              >
                <Face id={agent().id} size={avatar.lg} />
                <View style={{ ...grow, gap: space[2] }}>
                  <Label
                    variant={props.phone ? "body" : "small"}
                    weight={weight.strong}
                    lines={1}
                  >
                    {agent().name}
                  </Label>
                  <Label variant="caption" tone="muted" lines={1}>
                    {note() ?? info()}
                  </Label>
                </View>
                <View
                  style={{
                    ...row,
                    justifyContent: "center",
                    width: props.phone ? icon.lg : icon.md,
                    height: props.phone ? icon.lg : icon.md,
                    borderWidth: border.hair,
                    borderRadius: ui.style === "next" ? radius.sm : radius.none,
                    borderColor: selected() ? c().button : c().strong,
                    backgroundColor: selected() ? c().button : undefined,
                  }}
                >
                  <If when={selected()}>
                    <Icon name="check" size={icon.sm} inverted />
                  </If>
                </View>
              </View>
            );
          }}
        </Each>
      </StepScroll>
      <View
        style={{
          ...row,
          height: footerHeight,
          paddingHorizontal: inset(props.phone),
          gap: space[8],
          flexShrink: 0,
          borderTopWidth: border.hair,
          borderColor: c().border,
        }}
      >
        <Action
          ui={ui}
          phone={props.phone}
          label={uiText("directory")}
          leading="back"
          onPress={g.editDirectory}
        />
        <If when={count() > 0}>
          <View
            role="button"
            testID="group-selected"
            accessibilityLabel={
              g.onlyPicked()
                ? t("Show all members", "显示全部成员")
                : t("Show selected members", "只看已选成员")
            }
            accessibilityState={{ selected: g.onlyPicked() }}
            focusVisibleStyle={focusRing(c())}
            hoverStyle={{ backgroundColor: c().selectedSoft }}
            onPress={() => {
              g.filters.clear();
              g.onlyPicked.set(!g.onlyPicked());
            }}
            style={{
              ...row,
              flexShrink: 1,
              gap: space[8],
              paddingHorizontal: space[8],
              height: props.phone ? control.touch : control.md,
              cursor: "pointer",
              borderRadius: controlRounding(ui),
              backgroundColor: g.onlyPicked() ? c().selected : undefined,
            }}
          >
            <If when={!props.phone || windowSize().width >= selectedFacesWidth}>
              <View style={row}>
                <Each of={g.ids().slice(0, 3)} key={(id) => id}>
                  {(id, idx) => (
                    <View
                      style={idx() > 0 ? { marginLeft: -space[4] } : undefined}
                    >
                      <Face id={id()} size={avatar.sm} />
                    </View>
                  )}
                </Each>
              </View>
            </If>
            <Label
              variant="caption"
              tone={g.onlyPicked() ? "ink" : "muted"}
              lines={1}
            >
              {uiText("selectedMemberCount", { length: count() })}
            </Label>
          </View>
        </If>
        <View style={grow} />
        <Action
          ui={ui}
          phone={props.phone}
          testID="group-preview"
          primary
          next
          disabled={!count()}
          label={t("Preview", "群聊预览")}
          onPress={() => g.preview.set(true)}
        />
      </View>
    </>
  );
}

function PreviewStep(props: StepProps) {
  const { ui, group: g } = props;
  const { Label, StepScroll, Icon, Face, Select } = ui;
  const c = colors();
  const type = textFaces();
  const fonts = Fonts();
  const msgFocus = signal(false);
  effect(() => {
    cleanup(
      keymap.bind(
        {
          "mod+enter": () => {
            if (g.canCreate()) g.create();
          },
        },
        { when: "always" },
      ),
    );
  });
  const options = () =>
    g.members().map((agent) => ({
      value: agent.id,
      label: mentionLabel(agent, g.members()),
    }));
  const route = () => {
    const target = g.target();
    const names = options()
      .filter((o) => target.ids.includes(o.value))
      .map((o) => o.label)
      .join(", ");
    if (names)
      return g.message().trim()
        ? t(`To ${names}`, `发给 ${names}`)
        : t(
            `${names} replies unless mentioned otherwise`,
            `没 @ 成员时，由 ${names} 回复`,
          );
    if (g.members().length === 1)
      return t(`To ${g.members()[0]!.name}`, `发给 ${g.members()[0]!.name}`);
    return g.message().trim()
      ? t("Nobody will be notified", "未 @ 成员，这条消息不会唤醒任何人")
      : t("Mention a member for a reply", "@ 成员才会收到回复");
  };
  let input: InputRef | undefined;
  const mention = (id: string) => {
    const option = options().find((o) => o.value === id);
    if (!option || g.saving()) return;
    if (!input) return;
    input.focus();
    input.insertText(`${g.message().trim() ? " " : ""}@${option.label} `);
  };
  const submit = () =>
    g.message().trim()
      ? t("Create and send", "创建并发送")
      : t("Create group", "创建群组");
  return (
    <>
      <StepScroll style={{ ...grow, paddingHorizontal: inset(props.phone) }}>
        <View
          style={{
            alignItems: "center",
            justifyContent: "center",
            minHeight: previewHeight,
            paddingVertical: space[16],
            gap: space[4],
          }}
        >
          <View
            role="button"
            accessibilityLabel={t("Edit members", "修改成员")}
            testID="group-edit-members"
            onPress={g.editMembers}
            hoverStyle={{ backgroundColor: c().selectedSoft }}
            style={{
              ...row,
              gap: space[8],
              paddingHorizontal: space[12],
              paddingVertical: space[8],
              borderRadius: rounding(ui),
              cursor: "pointer",
            }}
            focusVisibleStyle={focusRing(c())}
          >
            <Each of={g.ids().slice(0, 5)} key={(id) => id}>
              {(id) => (
                <Face id={id()} size={props.phone ? avatar.lg : avatar.xl} />
              )}
            </Each>
            <If when={g.ids().length > 5}>
              <Label variant="caption" tone="muted">
                {`+${g.ids().length - 5}`}
              </Label>
            </If>
          </View>
          <If
            when={g.rename() !== undefined}
            else={
              <View
                role="button"
                testID="group-rename"
                accessibilityLabel={t("Rename group", "修改群名")}
                onPress={() => {
                  if (!g.saving()) g.rename.set(g.name());
                }}
                hoverStyle={{ backgroundColor: c().selectedSoft }}
                style={{
                  ...row,
                  maxWidth: "100%",
                  cursor: "pointer",
                  minHeight: control.lg,
                  paddingHorizontal: space[8],
                  borderRadius: controlRounding(ui),
                  gap: space[8],
                }}
                focusVisibleStyle={focusRing(c())}
              >
                <Label
                  variant="subtitle"
                  weight={weight.strong}
                  lines={2}
                  style={{ flexShrink: 1 }}
                >
                  {g.name()}
                </Label>
                <View style={{ flexShrink: 0 }}>
                  <Icon name="pencil" size={icon.sm} />
                </View>
              </View>
            }
          >
            <Entry
              ui={ui}
              phone={props.phone}
              label={uiText("groupName")}
              testID="group-rename-input"
              focus
              style={{ width: "100%" }}
              value={g.rename() ?? ""}
              change={g.rename.set}
              onSubmit={() => g.finishRename()}
              onBlur={() => g.finishRename()}
            />
          </If>
          <View
            role="button"
            accessibilityLabel={t("Change directory", "更换目录")}
            testID="group-change-place"
            onPress={g.editDirectory}
            hoverStyle={{ backgroundColor: c().selectedSoft }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              gap: space[4],
              cursor: "pointer",
              maxWidth: "100%",
              minHeight: control.md,
              paddingHorizontal: space[8],
              borderRadius: controlRounding(ui),
              justifyContent: "center",
            }}
          >
            <Icon name="monitor" size={icon.sm} />
            <Label
              variant="caption"
              tone="muted"
              lines={1}
              style={{ maxWidth: machineShare }}
            >
              {g.picker.machineName()}
            </Label>
            <Icon
              name={
                g.picker.directory()?.managed || g.picker.directory()?.mkdir
                  ? "new"
                  : g.source() === "clone" ||
                      g.picker.kind() === "clone-location"
                    ? "clone"
                    : "folder"
              }
              size={icon.sm}
              accent
            />
            <Label
              variant="caption"
              mono
              tone="muted"
              lines={1}
              style={{ flexShrink: 1 }}
            >
              {g.path()}
            </Label>
          </View>
        </View>
        <View
          style={{
            ...row,
            minHeight: space[48],
            gap: space[8],
            borderTopWidth: border.hair,
            borderColor: c().border,
          }}
        >
          <Label variant="small" weight={weight.medium} style={grow}>
            {t("Steward", "主理人")}
          </Label>
          <If when={g.currentSteward()}>
            {(id) => <Face id={id()} size={avatar.md} />}
          </If>
          <Select
            label={t("Steward", "主理人")}
            disabled={g.saving()}
            value={g.currentSteward() ?? ""}
            options={[
              ...options(),
              { value: "", label: t("No steward", "不设主理人") },
            ]}
            onChange={(id) => g.steward.set(id || null)}
          />
        </View>
        <View
          style={{
            paddingHorizontal: space[12],
            paddingVertical: space[8],
            gap: space[8],
            margin: ui.style === "next" ? space[1] : 0,
            marginBottom: space[12],
            ...fieldSurface(ui, c(), msgFocus()),
            borderRadius: rounding(ui),
          }}
        >
          <Input
            ref={(ref) => {
              input = ref;
            }}
            testID="group-message"
            multiline
            accessibilityLabel={t("First message", "第一条消息")}
            placeholder={t(
              "First message (optional)",
              "写下第一条消息（选填）",
            )}
            onFocus={() => msgFocus.set(true)}
            onBlur={() => msgFocus.set(false)}
            value={g.message()}
            onChange={({ value }) => {
              if (!g.saving()) g.message.set(value);
            }}
            style={{
              height: messageHeight,
              fontFamily: fontFamily(fonts().interface),
              fontSize: type(props.phone ? "body" : "small").size,
              color: c().ink,
              placeholderColor: c().faint,
              caretColor: c().ink,
            }}
          />
          <View style={{ ...row, gap: space[8] }}>
            <Select
              label={t("Mention a member", "提及成员")}
              disabled={g.saving()}
              value=""
              placeholder={t("@ Member", "@ 成员")}
              options={options()}
              onChange={mention}
            />
            <Label
              variant="caption"
              tone="muted"
              lines={1}
              style={{ ...grow, textAlign: "right" }}
            >
              {route()}
            </Label>
          </View>
        </View>
      </StepScroll>
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          height: footerHeight,
          flexShrink: 0,
          paddingHorizontal: inset(props.phone),
          borderTopWidth: border.hair,
          borderColor: c().border,
        }}
      >
        <Action
          ui={ui}
          phone={props.phone}
          leading="back"
          label={uiText("members")}
          onPress={g.editMembers}
          disabled={g.saving()}
        />
        <Action
          ui={ui}
          phone={props.phone}
          primary
          testID={`${ui.style}-new-conversation-create`}
          label={g.saving() ? t("Creating…", "正在创建…") : submit()}
          disabled={!g.canCreate()}
          onPress={g.create}
        />
      </View>
    </>
  );
}
