import { View } from "nsh";
import { colors, Label, row } from "../../components";
import { avatar, sizes, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useChannelAccounts } from "../../shared/channel-message";
import { SocialFace } from "./social-face";

export function SocialAccounts(props: {
  conversationId: string;
  captain?: boolean;
}) {
  const c = colors();
  const accounts = useChannelAccounts(props);
  return (
    <If when={accounts().length}>
      <View
        style={{
          ...row,
          height: sizes.sectionHeader,
          paddingHorizontal: space[12],
          borderBottomWidth: 1,
          borderColor: c().border,
        }}
      >
        <Label variant="small" tone="muted">
          {uiText("socialAccounts")}
        </Label>
      </View>
      <Each of={accounts()} key={(item) => item.key}>
        {(item) => (
          <View
            testID={`social-account:${item().senderId}`}
            style={{
              ...row,
              paddingVertical: space[8],
              paddingHorizontal: space[12],
              gap: space[8],
              borderBottomWidth: 1,
              borderColor: c().border,
            }}
          >
            <SocialFace
              channelId={item().channelId}
              platform={item().platform}
              senderId={item().senderId}
              size={avatar.md}
              box={avatar.xl}
            />
            <Label lines={1} style={{ flex: 1, minWidth: 0 }}>
              {item().name()}
            </Label>
          </View>
        )}
      </Each>
    </If>
  );
}
