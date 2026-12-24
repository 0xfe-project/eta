import type { ContextMenuEvent, ViewRef } from "nsh";
import { Image, View } from "nsh";
import { fileIconUrl } from "../../shared/file-format";
import { colors, focusRing, nextElevation, row } from "../../shared/theme";
import { opacity, radius, space, weight } from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { NextChromeText, NextText } from "./text";

// design-value: concept v73 IDE file tree row height 26px, indent 14px, chevron 14px, icon 15px
const treeRowHeight = 26;
const indentStep = 14;
// design-value: concept v73 .ft-guide left offset is 10px
const guideOffset = 10;
const chevronSize = 14;
const fileIconSize = 15;

export function NextFileTreeRow(props: {
  name: string;
  dir: boolean;
  depth: number;
  expanded?: boolean;
  selected?: boolean;
  disabled?: boolean;
  focusable?: boolean;
  role?: "button" | "treeitem";
  testID?: string;
  trailing?: string;
  ref?: (el: ViewRef) => void;
  onPress: () => void;
  onContextMenu?: (event: ContextMenuEvent) => void;
  onKeyDown?: (event: unknown) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const guides = () => Array.from({ length: props.depth }, (_, i) => i);
  const isOpen = () => Boolean(props.dir && props.expanded);
  const isSelected = () => Boolean(props.selected);
  const isDisabled = () => Boolean(props.disabled);

  return (
    <View
      ref={props.ref}
      testID={props.testID}
      role={props.role ?? "button"}
      focusable={props.focusable ?? !isDisabled()}
      disabled={isDisabled()}
      accessibilityLabel={props.name}
      accessibilityState={{
        selected: isSelected() ? true : undefined,
        expanded: props.dir ? isOpen() : undefined,
        disabled: isDisabled() ? true : undefined,
      }}
      onPress={() => {
        if (!isDisabled()) props.onPress();
      }}
      onContextMenu={props.onContextMenu}
      onKeyDown={props.onKeyDown}
      hoverStyle={
        isDisabled() || isSelected()
          ? undefined
          : { backgroundColor: c().selectedSoft }
      }
      focusVisibleStyle={isDisabled() ? undefined : focusRing(c(), "inset")}
      style={{
        ...row,
        width: "100%",
        minWidth: 0,
        height: treeRowHeight,
        paddingLeft: props.depth * indentStep + space[4],
        paddingRight: space[8],
        gap: space[4],
        borderRadius: radius.lg,
        ...(isSelected() ? el().cardStyle : el().cardGhostStyle),
        opacity: isDisabled() ? opacity.disabled : 1,
        position: "relative",
        alignItems: "center",
        cursor: isDisabled() ? "default" : "pointer",
      }}
    >
      <Each of={guides()}>
        {(g) => (
          <View
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: g() * indentStep + guideOffset,
              width: space[1],
              backgroundColor: c().border,
              pointerEvents: "none",
            }}
          />
        )}
      </Each>

      <View
        style={{
          width: chevronSize,
          height: chevronSize,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <If when={props.dir}>
          <KubaiIcon
            name="down"
            sm
            tone="muted"
            rotateDeg={isOpen() ? 0 : -90}
          />
        </If>
      </View>

      <Image
        src={fileIconUrl({
          name: props.name,
          dir: props.dir,
          open: isOpen(),
        })}
        fadeDuration={0}
        accessibilityElementsHidden
        style={{
          width: fileIconSize,
          height: fileIconSize,
          flexShrink: 0,
        }}
      />

      <NextChromeText>
        <NextText
          variant="small"
          tone={isSelected() || props.dir ? "ink" : "mutedInk"}
          weight={
            isSelected()
              ? weight.strong
              : props.dir
                ? weight.medium
                : weight.regular
          }
          lines={1}
          style={{ flex: 1, minWidth: 0 }}
        >
          {props.name}
        </NextText>

        <If when={props.trailing}>
          {(meta) => (
            <NextText variant="caption" tone="faint" mono tabular>
              {meta()}
            </NextText>
          )}
        </If>
      </NextChromeText>
    </View>
  );
}
