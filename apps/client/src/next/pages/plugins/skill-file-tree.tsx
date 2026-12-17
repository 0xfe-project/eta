import type { SkillFileEntry } from "@eta/client-contracts";
import { View } from "nsh";
import { uiText } from "../../../i18n";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import { opacity, radius, space } from "../../../shared/tokens";
import { KubaiIcon, NextScroll, NextText } from "../../ui";

/** The column of a skill's files beside the file. */
const treeWidth = 160;

export function NextSkillFileTree(props: {
  directory: string;
  files: SkillFileEntry[];
  selected: string;
  onDirectory: (path: string) => void;
  onRead: (path: string) => void;
}) {
  const c = colors();
  const el = nextElevation(c());
  return (
    <NextScroll
      style={{
        width: treeWidth,
        flexShrink: 0,
        borderRightWidth: 1,
        borderColor: c().border,
      }}
      scrollbar={false}
    >
      <View style={{ padding: space[4], gap: 0 }}>
        <If when={props.directory}>
          <View
            role="button"
            focusable
            accessibilityLabel={uiText("parentDirectory")}
            onPress={() =>
              props.onDirectory(
                props.directory.split("/").slice(0, -1).join("/"),
              )
            }
            hoverStyle={{ backgroundColor: el.cardHover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              height: space[24],
              paddingHorizontal: space[8],
              gap: space[4],
              borderRadius: radius.sm,
              cursor: "pointer",
              marginBottom: space[4],
            }}
          >
            <KubaiIcon name="back" sm tone="muted" />
            <NextText variant="small" lines={1}>
              {uiText("parentDirectory")}
            </NextText>
          </View>
        </If>
        <Each of={props.files} key={(item) => item.path}>
          {(item) => {
            const path = () =>
              [props.directory, item().path].filter(Boolean).join("/");
            return (
              <View
                role="button"
                focusable={item().kind !== "blocked"}
                accessibilityLabel={item().path}
                accessibilityState={{
                  selected: props.selected === path(),
                  disabled: item().kind === "blocked",
                }}
                disabled={item().kind === "blocked"}
                onPress={() => {
                  if (item().kind === "directory") props.onDirectory(path());
                  else if (item().kind === "file") props.onRead(path());
                }}
                hoverStyle={
                  item().kind === "blocked"
                    ? undefined
                    : { backgroundColor: el.cardHover }
                }
                focusVisibleStyle={
                  item().kind === "blocked" ? undefined : focusRing(c())
                }
                style={{
                  ...row,
                  height: space[24],
                  paddingHorizontal: space[8],
                  gap: space[4],
                  borderRadius: radius.sm,
                  opacity: item().kind === "blocked" ? opacity.disabled : 1,
                  backgroundColor:
                    props.selected === path() ? c().selected : "transparent",
                  cursor: item().kind === "blocked" ? "default" : "pointer",
                }}
              >
                <If when={item().kind === "directory"}>
                  <KubaiIcon name="folder" sm tone="muted" />
                </If>
                <NextText variant="small" lines={1}>
                  {item().path}
                </NextText>
              </View>
            );
          }}
        </Each>
      </View>
    </NextScroll>
  );
}
