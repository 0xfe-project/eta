import type { AvatarLook } from "../../../shared/avatar-look";
import { View } from "nsh";
import { Button, colors, focusRing, row } from "../../../components";
import { AgentFace } from "../../../components/agent-face";
import { Disclosure } from "../../../components/disclosure";
import {
  avatar,
  border,
  control,
  icon,
  space,
} from "../../../components/tokens";
import { localizedText } from "../../../i18n";
import {
  COLORS,
  encodeAvatarSeed,
  PRESETS,
  SHAPES,
} from "../../../shared/etavatar";
import { canHover } from "../../../shared/pointer";
import { Segmented } from "../../../ui/tabs";

/** Puts a face together: flat or solid, a character and a colour. */
export function AvatarLookPicker(props: { look: AvatarLook; phone: boolean }) {
  const c = colors();
  const tile = () => (props.phone ? control.touch : space[40]);
  return (
    <Disclosure
      testID="avatar-look"
      label={localizedText("Make your own", "自己搭一个")}
      onOpenChange={(open) => {
        if (!open) props.look.reset();
      }}
      contentStyle={{ padding: space[12], gap: space[12] }}
    >
      <Segmented
        subtle
        value={props.look.mode()}
        height={props.phone ? control.touch : control.md}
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
                testID={`avatar-shape:${shape().id}`}
                role="radio"
                accessibilityLabel={shape().label()}
                accessibilityState={{ checked: selected() }}
                tooltip={shape().label()}
                onPress={() => props.look.pick({ preset: shape().id })}
                hoverStyle={
                  !canHover || selected()
                    ? undefined
                    : { backgroundColor: c().selected }
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  width: tile(),
                  height: tile(),
                  alignItems: "center",
                  justifyContent: "center",
                  borderWidth: border.hair,
                  borderColor: selected() ? c().ink : "transparent",
                  cursor: "pointer",
                }}
              >
                <AgentFace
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
              const swatch = () => (props.phone ? icon.lg : icon.md);
              return (
                <View
                  testID={`avatar-color:${color().id}`}
                  role="radio"
                  accessibilityLabel={color().label()}
                  accessibilityState={{ checked: selected() }}
                  tooltip={color().label()}
                  onPress={() => props.look.pick({ color: color().id })}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    padding: props.phone ? space[4] : space[2],
                    borderWidth: border.thick,
                    borderColor: selected() ? c().ink : "transparent",
                    cursor: "pointer",
                  }}
                >
                  <View
                    style={{
                      width: swatch(),
                      height: swatch(),
                      backgroundColor: color().hex,
                    }}
                  />
                </View>
              );
            }}
          </Each>
        </View>
        <Button
          testID="avatar-look-use"
          label={localizedText("Wear it", "用这个")}
          tone="primary"
          size={props.phone ? control.lg : control.sm}
          disabled={!props.look.changed()}
          onPress={props.look.use}
        />
      </View>
    </Disclosure>
  );
}
