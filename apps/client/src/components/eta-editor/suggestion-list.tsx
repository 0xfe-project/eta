import type { EditorSuggestionListProps } from "../../shared/editor-skin-types";
import { computed, View } from "nsh";
import { uiText } from "../../i18n";
import { registerBackHandler } from "../../shared/back-handler";
import { EmptyState } from "../empty-state";
import { SmoothScroll } from "../smooth-scroll";
import { Caption, ChromeText, Label } from "../text";
import { colors, row } from "../theme";
import { control, opacity, shadow, space, weight } from "../tokens";

const menuWidth = 300;
const listHeight = 224;

/** Legacy Minimalist suggestion popover for `@mention`, `@file`, `#task`, and `/skill` completion. */
export function LegacySuggestionList(props: EditorSuggestionListProps) {
  const c = colors();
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
    if (missed.key === "slash")
      return query
        ? uiText("noMatchingSkills", { query })
        : uiText("noSkillsInThisDirectory");
    if (missed.key === "task")
      return query
        ? uiText("noTaskSuggestionsMatch", { query })
        : uiText("noTaskSuggestions");
    return query ? uiText("noMentionsMatch", { query }) : uiText("noMentions");
  };
  const wide = () => props.wide?.() ?? false;
  return (
    <If when={open()}>
      <View
        role="listbox"
        accessibilityLabel={uiText("mentionAnAgent")}
        style={{
          position: "absolute",
          bottom: "100%",
          left: wide() ? -1 : props.anchor(),
          right: wide() ? -1 : undefined,
          // design-value: over the composer's own layers (its text, the send row), not the app's
          zIndex: 3,
          width: wide() ? undefined : menuWidth,
          maxWidth: wide() ? undefined : "100%",
          borderWidth: 1,
          borderColor: c().strong,
          backgroundColor: c().canvas,
          boxShadow: wide() ? undefined : [shadow.popover],
        }}
      >
        <Caption
          text={uiText(
            props.menu()?.kind === "slash" || props.missed()?.key === "slash"
              ? "skillSuggestions"
              : props.menu()?.kind === "hash" || props.missed()?.key === "task"
                ? "taskSuggestions"
                : "mentions",
          )}
          style={{
            paddingHorizontal: space[12],
            paddingTop: space[8],
            paddingBottom: space[4],
          }}
        />
        <SmoothScroll style={{ maxHeight: listHeight, flexShrink: 1 }}>
          <Each
            of={props.menu()?.items ?? []}
            key={(entry) => entry.kind + entry.value}
          >
            {(entry, i) => (
              <View
                role="option"
                accessibilityLabel={
                  entry().kind === "member"
                    ? uiText("mention", { name: entry().label })
                    : entry().value.trim()
                }
                accessibilityState={{ selected: props.selected() === i() }}
                onMouseEnter={() => props.onHover(i())}
                onPress={() => props.onPick(entry())}
                hoverStyle={
                  props.selected() === i()
                    ? undefined
                    : { backgroundColor: c().selected }
                }
                style={{
                  ...row,
                  height: control.md,
                  paddingHorizontal: space[12],
                  gap: space[8],
                  cursor: "pointer",
                  backgroundColor:
                    props.selected() === i() ? c().ink : "transparent",
                }}
              >
                <ChromeText>
                  <Label
                    variant="small"
                    weight={weight.strong}
                    lines={1}
                    tone={props.selected() === i() ? "canvas" : "ink"}
                    style={{
                      flexShrink:
                        entry().kind === "task" || entry().kind === "skill"
                          ? 0
                          : 1,
                      minWidth: 0,
                    }}
                  >
                    {entry().value.trim()}
                  </Label>
                  <If when={entry().kind === "skill"}>
                    <View
                      style={{
                        borderWidth: 1,
                        borderColor:
                          props.selected() === i() ? c().canvas : c().border,
                        paddingHorizontal: space[4],
                        flexShrink: 0,
                      }}
                    >
                      <Caption
                        text={uiText("skillBadge")}
                        tone={props.selected() === i() ? "canvas" : "muted"}
                      />
                    </View>
                  </If>
                  <Label
                    variant="small"
                    lines={1}
                    tone={props.selected() === i() ? "canvas" : "muted"}
                    style={{
                      flexShrink: 1,
                      minWidth: 0,
                      opacity: props.selected() === i() ? opacity.muted : 1,
                    }}
                  >
                    {props.describe?.(entry()) ?? ""}
                  </Label>
                </ChromeText>
              </View>
            )}
          </Each>
        </SmoothScroll>
        <If when={!props.menu() && props.missed()}>
          <EmptyState
            size="menu"
            status="empty"
            loading={null}
            error={null}
            empty={{ title: missedText() }}
            announce
            style={{ paddingHorizontal: space[12] }}
          />
        </If>
      </View>
    </If>
  );
}
