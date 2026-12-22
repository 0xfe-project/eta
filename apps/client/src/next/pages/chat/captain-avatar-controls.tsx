import { View } from "nsh";
import { localizedText } from "../../../i18n";
import { useCaptainAvatar } from "../../../shared/avatar-look";
import { row } from "../../../shared/theme";
import { avatar, space, weight } from "../../../shared/tokens";
import { NextText, TonalCard, WinkfoldAvatar } from "../../ui";
import { AvatarLookPicker } from "../settings/avatar-look-picker";
import { SetButton } from "../settings/settings-primitives";

/** The Captain's face, in the Captain's own sidebar. */
export function NextCaptainAvatarControls() {
  const face = useCaptainAvatar();
  return (
    <If when={face.available()}>
      <TonalCard
        testID="next-captain-avatar"
        style={{ paddingVertical: space[12], gap: space[8] }}
      >
        <View style={{ ...row, gap: space[12] }}>
          <WinkfoldAvatar
            testID={`next-captain-avatar-preview:${face.shown()}`}
            seed={face.shown()}
            size={avatar.xl}
            frozen={false}
            compact={false}
          />
          <NextText
            variant="small"
            weight={weight.strong}
            lines={1}
            style={{ flex: 1, minWidth: 0 }}
          >
            {localizedText("Avatar", "头像")}
          </NextText>
          <SetButton
            testID="next-captain-avatar-roll"
            label={localizedText("Draw another face", "重新抽一张")}
            tone="quiet"
            size="sm"
            onPress={face.draw}
          />
        </View>
        <AvatarLookPicker look={face.look} />
        <If when={face.failure()}>
          {(problem) => (
            <NextText variant="caption" tone="red">
              {localizedText(
                `The face was not saved: ${problem()}`,
                `头像未保存：${problem()}`,
              )}
            </NextText>
          )}
        </If>
      </TonalCard>
    </If>
  );
}
