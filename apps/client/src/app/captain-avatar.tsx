import { View } from "nsh";
import { Button, Caption, colors, Label, row } from "../components";
import { AgentFace } from "../components/agent-face";
import { avatar, border, control, icon, space } from "../components/tokens";
import { localizedText } from "../i18n";
import { AvatarLookPicker } from "../pages/settings/agents/avatar-look-picker";
import { useCaptainAvatar } from "../shared/avatar-look";

/** The Captain's face, above its model in the panel's Context tab. */
export function CaptainAvatarControls(props: { phone: boolean }) {
  const c = colors();
  const face = useCaptainAvatar();
  return (
    <If when={face.available()}>
      <View
        testID="captain-avatar"
        style={{
          padding: space[12],
          gap: space[8],
          borderBottomWidth: border.hair,
          borderColor: c().border,
        }}
      >
        <Caption text={localizedText("Avatar", "头像")} />
        <View style={{ ...row, justifyContent: "space-between" }}>
          <AgentFace
            testID={`captain-avatar-preview:${face.shown()}`}
            seed={face.shown()}
            size={avatar.xl}
            frozen={false}
            compact={false}
          />
          <Button
            label={localizedText("Draw another face", "重新抽一张")}
            icon="dice"
            iconOnly
            iconSize={icon.md}
            tone="ghost"
            size={props.phone ? control.lg : control.sm}
            onPress={face.draw}
          />
        </View>
        <AvatarLookPicker look={face.look} phone={props.phone} />
        <If when={face.failure()}>
          {(problem) => (
            <Label variant="small" tone="red">
              {localizedText(
                `The face was not saved: ${problem()}`,
                `头像未保存：${problem()}`,
              )}
            </Label>
          )}
        </If>
      </View>
    </If>
  );
}
