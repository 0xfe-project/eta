import type { AvatarLook } from "../../../shared/avatar-look";
import { View } from "nsh";
import { localizedText } from "../../../i18n";
import {
  COLORS,
  encodeAvatarSeed,
  PRESETS,
  SHAPES,
} from "../../../shared/etavatar";
import { canHover } from "../../../shared/pointer";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import { avatar, border, icon, radius, space } from "../../../shared/tokens";
import { NextDisclosure, SegControl, WinkfoldAvatar } from "../../ui";
import { SetButton } from "./settings-primitives";

/** A silhouette's tile: the face and room around it. */
const tileSize = 40;

/** Puts a face together: flat or solid, a character and a colour. */
export function AvatarLookPicker(props: {
  look: AvatarLook;
  disabled?: boolean;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  return (
    <NextDisclosure
      testID="next-avatar-look"
      label={localizedText("Make your own", "自己搭一个")}
      onOpenChange={(open) => {
        if (!open) props.look.reset();
      }}
      contentStyle={{ gap: space[12], paddingVertical: space[12] }}
    >
      <SegControl
        testID="next-avatar-mode"
        accessibilityLabel={localizedText("Style", "风格")}
        value={props.look.mode()}
        options={[
          { value: "2d", label: localizedText("2D flat", "2D 平面") },
          { value: "3d", label: localizedText("3D solid", "3D 立体") },
        ]}
        onChange={(mode) => props.look.pick({ mode })}
      />
      <View
        role="radiogroup"
        accessibilityLabel={localizedText("Shape", "形状")}
        style={{ ...row, flexWrap: "wrap", gap: space[4] }}
      >
        <Each
          of={props.look.mode() === "3d" ? PRESETS : SHAPES}
          key={(shape) => `${props.look.mode()}:${shape.id}`}
        >
          {(shape) => {
            const selected = () => props.look.preset() === shape().id;
            return (
              <View
                testID={`next-avatar-shape:${shape().id}`}
                role="radio"
                accessibilityLabel={shape().label()}
                accessibilityState={{ checked: selected() }}
                tooltip={shape().label()}
                onPress={() => props.look.pick({ preset: shape().id })}
                hoverStyle={
                  !canHover || selected()
                    ? undefined
                    : { backgroundColor: el().cardHover }
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  width: tileSize,
                  height: tileSize,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: radius.md,
                  borderWidth: border.hair,
                  borderColor: selected() ? c().strong : "transparent",
                  backgroundColor: selected() ? el().cardActive : undefined,
                  cursor: "pointer",
                }}
              >
                <WinkfoldAvatar
                  seed={encodeAvatarSeed(
                    shape().id,
                    props.look.color(),
                    props.look.mode(),
                  )}
                  size={avatar.lg}
                />
              </View>
            );
          }}
        </Each>
      </View>
      <View style={{ ...row, justifyContent: "space-between", gap: space[12] }}>
        <View
          role="radiogroup"
          accessibilityLabel={localizedText("Color", "颜色")}
          style={{
            ...row,
            flex: 1,
            minWidth: 0,
            flexWrap: "wrap",
            gap: space[4],
          }}
        >
          <Each of={COLORS} key={(color) => color.id}>
            {(color) => {
              const selected = () => props.look.color() === color().id;
              return (
                <View
                  testID={`next-avatar-color:${color().id}`}
                  role="radio"
                  accessibilityLabel={color().label()}
                  accessibilityState={{ checked: selected() }}
                  tooltip={color().label()}
                  onPress={() => props.look.pick({ color: color().id })}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    padding: space[2],
                    borderRadius: radius.pill,
                    borderWidth: border.thick,
                    borderColor: selected() ? c().ink : "transparent",
                    cursor: "pointer",
                  }}
                >
                  <View
                    style={{
                      width: icon.md,
                      height: icon.md,
                      borderRadius: radius.pill,
                      backgroundColor: color().hex,
                    }}
                  />
                </View>
              );
            }}
          </Each>
        </View>
        <SetButton
          testID="next-avatar-look-use"
          label={localizedText("Wear it", "用这个")}
          tone="primary"
          size="sm"
          disabled={props.disabled || !props.look.changed()}
          onPress={props.look.use}
        />
      </View>
    </NextDisclosure>
  );
}
