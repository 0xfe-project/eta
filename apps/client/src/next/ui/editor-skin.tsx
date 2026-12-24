import type { MenuItem } from "@eta/client-contracts/composer-menu";
import type { JSX } from "nsh";
import type {
  EditorChipProps,
  EditorLightboxProps,
  EditorMentionChipProps,
  EditorPastePreviewProps,
  EditorSuggestionListProps,
  EtaEditorSkin,
} from "../../shared/editor-skin-types";
import type { light } from "../../shared/theme";
import { computed, Image, signal, View } from "nsh";
import { Tooltip as BaseTooltip } from "nsh/base";
import { uiText } from "../../i18n";
import { registerBackHandler } from "../../shared/back-handler";
import {
  canHoverPointer,
  clampInlineChipMaxWidth,
  editorChipMaxWidth,
  LineRoom,
} from "../../shared/editor-skin-types";
import {
  colors,
  focusRing,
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
import { KubaiIcon } from "./kubai-icon";
import { NextEmptyState } from "./load-state";
import { NextPictureLightbox, nextPicturePreview } from "./markdown-pictures";
import { NextScroll } from "./scroll";
import { NextChromeText, NextText } from "./text";
import { WinkfoldAvatar } from "./winkfold-avatar";

const pastePreviewMaxWidth = 420;
const pastePreviewLines = 12;
const pastePreviewDelay = 200;
const menuWidth = 300;
const listHeight = 224;

function NextEditorChip(props: EditorChipProps) {
  const c = colors();
  const type = textFaces();
  const room = LineRoom();
  const hovered = signal(false);
  const el = () => nextElevation(c());
  const removable = () =>
    !!props.onRemove && (!canHoverPointer || hovered() || !!props.selected);

  const chipText = (
    tone: keyof typeof light,
    value: string,
    textWeight: number = weight.regular,
    shrink = 0,
  ) => (
    <NextText
      variant="small"
      tone={tone}
      weight={textWeight}
      lines={1}
      style={{ flexShrink: shrink, minWidth: 0 }}
    >
      {value}
    </NextText>
  );

  const progressPct = () =>
    Math.round(Math.max(0, Math.min(1, props.progress ?? 0)) * 100);

  return (
    <NextChromeText>
      <View
        testID="next-editor-chip"
        onMouseEnter={() => hovered.set(true)}
        onMouseLeave={() => hovered.set(false)}
        style={{
          ...row,
          gap: space[4],
          maxWidth: clampInlineChipMaxWidth(room()),
          overflow: "hidden",
          height: type("small").line + space[8],
          paddingLeft: props.thumbnail ? space[2] : space[8],
          paddingRight: removable() ? space[2] : space[8],
          marginHorizontal: space[1],
          borderRadius: radius.md,
          borderWidth: border.hair,
          borderColor: props.selected
            ? c().blue
            : props.tone === "red"
              ? c().red
              : props.tone === "warning"
                ? c().warning
                : el().isDark
                  ? el().cardBorder
                  : c().border,
          backgroundColor:
            props.tone === "red"
              ? c().redFill
              : props.tone === "warning"
                ? c().warningFill
                : el().isDark
                  ? el().cardActive
                  : c().selected,
          opacity: props.dim ? opacity.muted : 1,
        }}
      >
        <View
          role="button"
          tooltip={props.tooltip}
          accessibilityLabel={props.accessibilityLabel}
          onPress={props.onPress}
          focusVisibleStyle={focusRing(c(), "inset")}
          style={{
            ...row,
            gap: space[4],
            flexShrink: 1,
            minWidth: 0,
            cursor: props.cursor ?? (props.onPress ? "pointer" : "default"),
          }}
        >
          <If when={props.thumbnail}>
            <Image
              src={props.thumbnail!}
              fadeDuration={0}
              style={{
                width: type("small").line,
                height: type("small").line,
                borderRadius: radius.sm,
                objectFit: "cover",
              }}
            />
          </If>
          <If when={!props.thumbnail && props.icon}>
            <KubaiIcon
              name="file"
              sm
              tone={
                props.tone === "red"
                  ? "red"
                  : props.tone === "warning"
                    ? "warning"
                    : undefined
              }
            />
          </If>
          <If when={props.kind}>
            {chipText("muted", props.kind!)}
            {chipText("faint", "·")}
          </If>
          {chipText(
            "ink",
            props.label,
            props.kind ? weight.strong : weight.regular,
            1,
          )}
          <If when={props.detail}>{chipText("faint", props.detail!)}</If>
          <If when={props.status}>
            {chipText(
              props.tone === "red"
                ? "red"
                : props.tone === "warning"
                  ? "warningInk"
                  : "muted",
              props.status!,
            )}
          </If>
        </View>

        <If when={removable()}>
          <View
            role="button"
            accessibilityLabel={props.removeLabel ?? "Remove"}
            onPress={props.onRemove}
            hoverStyle={{ backgroundColor: el().cardHover }}
            focusVisibleStyle={focusRing(c(), "inset")}
            style={{
              width: type("small").line,
              height: type("small").line,
              borderRadius: radius.sm,
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="close" size={icon.sm} tone="muted" />
          </View>
        </If>

        <If when={props.progress !== undefined}>
          <View
            testID="next-chip-progress"
            role="progressbar"
            accessibilityLabel={props.accessibilityLabel}
            accessibilityValue={{ min: 0, max: 100, now: progressPct() }}
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              height: space[2],
              backgroundColor: el().isDark ? el().surfaceBorder : c().border,
              pointerEvents: "none",
            }}
          >
            <View
              style={{
                height: space[2],
                width: `${progressPct()}%`,
                backgroundColor: c().blue,
              }}
            />
          </View>
        </If>
      </View>
    </NextChromeText>
  );
}

function NextMentionChip(props: EditorMentionChipProps) {
  const c = colors();
  const room = LineRoom();
  const hovered = signal(false);
  const chip = () => (
    <View
      testID="next-mention-chip"
      accessibilityLabel={props.onPress ? undefined : props.accessibilityLabel}
      onMouseEnter={props.onPress ? undefined : () => hovered.set(true)}
      onMouseLeave={props.onPress ? undefined : () => hovered.set(false)}
      style={{
        ...row,
        maxWidth: clampInlineChipMaxWidth(room()),
        minWidth: 0,
        overflow: "hidden",
        paddingHorizontal: space[4],
        paddingVertical: space[1],
        borderRadius: radius.sm,
        backgroundColor: c().blueFill,
        borderWidth: border.hair,
        borderColor: props.selected || hovered() ? c().blue : "transparent",
      }}
    >
      <NextText
        variant={props.variant === "small" ? "caption" : "small"}
        tone="blue"
        weight={weight.medium}
        lines={1}
        selectable={props.onPress ? false : undefined}
        style={{ flexShrink: 1, minWidth: 0 }}
      >
        {`@${props.label}`}
      </NextText>
    </View>
  );
  return (
    <If when={props.onPress} else={chip()}>
      <View
        role="button"
        accessibilityLabel={props.accessibilityLabel}
        onPress={props.onPress}
        onMouseEnter={() => hovered.set(true)}
        onMouseLeave={() => hovered.set(false)}
        focusVisibleStyle={focusRing(c(), "inset")}
        style={{ cursor: "pointer" }}
      >
        {chip()}
      </View>
    </If>
  );
}

/** Hover preview tooltip for folded pastes in Next UI editors and `NextMarkdown`. */
export function NextPastePreview(props: EditorPastePreviewProps) {
  const c = colors();
  const el = () => nextElevation(c());
  const lines = () => props.text.split("\n");
  return (
    <BaseTooltip
      delay={pastePreviewDelay}
      placement="top"
      align="start"
      offset={space[4]}
      margin={space[8]}
      style={{
        ...el().popoverStyle,
        borderRadius: radius.lg,
        borderWidth: border.hair,
        borderColor: el().isDark ? el().popoverBorder : c().border,
        maxWidth: pastePreviewMaxWidth,
        padding: space[8],
        pointerEvents: "none",
      }}
    >
      <View testID="next-paste-preview" style={{ pointerEvents: "none" }}>
        <NextText variant="caption" mono lines={pastePreviewLines}>
          {lines().slice(0, pastePreviewLines).join("\n") +
            (lines().length > pastePreviewLines ? "\n…" : "")}
        </NextText>
      </View>
    </BaseTooltip>
  );
}

function NextHintTooltip(props: { text: string; c: () => typeof light }) {
  const el = () => nextElevation(props.c());
  return (
    <BaseTooltip
      delay={pastePreviewDelay}
      placement="top"
      align="start"
      offset={space[4]}
      margin={space[8]}
      style={{
        ...el().popoverStyle,
        borderRadius: radius.md,
        borderWidth: border.hair,
        borderColor: el().isDark ? el().popoverBorder : props.c().border,
        paddingHorizontal: space[8],
        paddingVertical: space[4],
        maxWidth: editorChipMaxWidth,
        pointerEvents: "none",
      }}
    >
      <View testID="next-editor-hint" style={{ pointerEvents: "none" }}>
        <NextText variant="small" tone="ink">
          {props.text}
        </NextText>
      </View>
    </BaseTooltip>
  );
}

function nextHint(
  text: string | undefined,
  c: () => typeof light,
): JSX.Element | undefined {
  return text ? <NextHintTooltip text={text} c={c} /> : undefined;
}

function NextEditorLightbox(props: EditorLightboxProps) {
  const adapted = computed(() =>
    props.pictures().map((picture) => ({
      ...picture,
      name: picture.caption,
      load: () => {},
    })),
  );
  return (
    <NextPictureLightbox
      pictures={adapted}
      index={props.index}
      onIndex={props.onIndex}
    />
  );
}

function NextSuggestionList(props: EditorSuggestionListProps) {
  const c = colors();
  const el = () => nextElevation(c());
  const open = computed(
    () => (props.menu()?.items.length ?? 0) > 0 || props.missed() !== null,
  );
  registerBackHandler({
    priority: "overlay",
    enabled: open,
    onBack: () => {
      props.onDismiss();
      return true;
    },
  });
  const missedText = () => {
    const missed = props.missed();
    if (!missed) return "";
    const query = missed.query.trim();
    if (missed.key === "slash") {
      return query
        ? uiText("noMatchingSkills", { query })
        : uiText("noSkillsInThisDirectory");
    }
    if (missed.key === "task") {
      return query
        ? uiText("noTaskSuggestionsMatch", { query })
        : uiText("noTaskSuggestions");
    }
    return query ? uiText("noMentionsMatch", { query }) : uiText("noMentions");
  };
  const wide = () => props.wide?.() ?? false;

  return (
    <If when={open()}>
      <View
        testID="next-suggestion-popover"
        role="listbox"
        accessibilityLabel={uiText("mentionAnAgent")}
        style={{
          position: "absolute",
          bottom: "100%",
          marginBottom: space[8],
          left: wide() ? 0 : Math.max(0, props.anchor()),
          right: wide() ? 0 : undefined,
          // design-value: over the composer's own layers (its text, the send row), not the app's
          zIndex: 3,
          width: wide() ? undefined : menuWidth,
          maxWidth: wide() ? undefined : "100%",
          ...el().popoverStyle,
          borderRadius: radius.lg,
          borderWidth: border.hair,
          borderColor: el().isDark ? el().popoverBorder : c().border,
          padding: space[4],
          gap: space[2],
        }}
      >
        <View
          style={{
            paddingHorizontal: space[8],
            paddingTop: space[4],
            paddingBottom: space[2],
          }}
        >
          <NextText
            variant="caption"
            tone="faint"
            tracking="caps"
            weight={weight.medium}
            style={{ textTransform: "uppercase" }}
          >
            {uiText(
              props.menu()?.kind === "slash" || props.missed()?.key === "slash"
                ? "skillSuggestions"
                : props.menu()?.kind === "hash" ||
                    props.missed()?.key === "task"
                  ? "taskSuggestions"
                  : "mentions",
            )}
          </NextText>
        </View>
        <NextChromeText>
          <NextScroll style={{ maxHeight: listHeight, flexShrink: 1 }}>
            <Each
              of={props.menu()?.items ?? []}
              key={(entry) => entry.kind + entry.value}
            >
              {(entry, i) => {
                const active = () => props.selected() === i();
                const description = () => props.describe?.(entry()) ?? "";
                return (
                  <View
                    testID="next-suggestion-option"
                    role="option"
                    accessibilityLabel={
                      entry().kind === "member"
                        ? uiText("mention", { name: entry().label })
                        : entry().value.trim()
                    }
                    accessibilityState={{ selected: active() }}
                    onMouseEnter={() => props.onHover(i())}
                    onPress={() => props.onPick(entry())}
                    hoverStyle={
                      active() ? undefined : { backgroundColor: el().cardHover }
                    }
                    style={{
                      ...row,
                      height: control.md,
                      paddingHorizontal: space[8],
                      gap: space[8],
                      borderRadius: radius.md,
                      cursor: "pointer",
                      backgroundColor: active()
                        ? el().cardActive
                        : "transparent",
                    }}
                  >
                    <If
                      when={entry().kind === "member"}
                      else={
                        <KubaiIcon
                          name={
                            entry().kind === "task"
                              ? "tasks"
                              : entry().kind === "skill"
                                ? "plugins"
                                : "file"
                          }
                          sm
                          tone="muted"
                        />
                      }
                    >
                      <WinkfoldAvatar
                        id={
                          (entry() as Extract<MenuItem, { kind: "member" }>)
                            .memberId
                        }
                        size={avatar.sm}
                        shape="circle"
                      />
                    </If>
                    <NextText
                      variant="small"
                      weight={weight.strong}
                      mono={entry().kind === "task"}
                      tabular={entry().kind === "task"}
                      lines={1}
                      tone="ink"
                      style={{
                        flexShrink:
                          entry().kind === "task" || entry().kind === "skill"
                            ? 0
                            : 1,
                        minWidth: 0,
                      }}
                    >
                      {entry().value.trim()}
                    </NextText>
                    <If when={entry().kind === "skill"}>
                      <View
                        style={{
                          paddingHorizontal: space[4],
                          borderRadius: radius.sm,
                          borderWidth: border.hair,
                          borderColor: c().border,
                          backgroundColor: c().surface,
                          flexShrink: 0,
                        }}
                      >
                        <NextText
                          variant="caption"
                          tone="muted"
                          weight={weight.medium}
                        >
                          {uiText("skillBadge")}
                        </NextText>
                      </View>
                    </If>
                    <If when={description()}>
                      <NextText
                        variant="small"
                        lines={1}
                        tone="muted"
                        style={{
                          flex: 1,
                          flexShrink: 1,
                          minWidth: 0,
                        }}
                      >
                        {description()}
                      </NextText>
                    </If>
                  </View>
                );
              }}
            </Each>
          </NextScroll>
        </NextChromeText>
        <If when={!props.menu() && props.missed()}>
          <NextEmptyState
            size="menu"
            status="empty"
            loading={null}
            error={null}
            empty={{ title: missedText() }}
            announce
          />
        </If>
      </View>
    </If>
  );
}

/** Colorful / Next UI visual skin for `EtaEditor` and shared `TextSystem` surfaces. */
export const nextEditorSkin: EtaEditorSkin = {
  style: "next",
  Chip: NextEditorChip,
  MentionChip: NextMentionChip,
  PastePreview: NextPastePreview,
  PicturePreview: nextPicturePreview,
  hint: nextHint,
  Lightbox: NextEditorLightbox,
  SuggestionList: NextSuggestionList,
};
