import { defineMessages } from "../../i18n/messages";

/** The conversation view's own lines and what its commands say in the status area. */
export const conversationMessages = defineMessages({
  en: {
    loading: "Loading…",
    missing: "This conversation was not found",
    hostTooOld: "This host is too old to send messages from here",
    replyingOne: "{names} is replying",
    replyingMany: "{names} are replying",
    stopKey: "{key} to stop",
    steerKey: "{key} to steer",
    unsent: "Not sent ({error}); the message is in the input history (↑)",
    nameSeparator: ", ",
    nobody:
      "Nobody was @mentioned and this group has no steward. Name a member with @, or choose a steward",
    openFirst: "Open a conversation first",
    noSuchConversation: "No conversation called {name}",
    severalConversations:
      "Several conversations match {name}: {names}. Say more of the name.",
    usage: "Usage: {usage}",
    gapReloads:
      "Many messages arrived; earlier ones load again as you scroll up",
  },
  zh: {
    loading: "载入中…",
    missing: "找不到这个对话",
    hostTooOld: "host 版本太旧，不能在这里发消息",
    replyingOne: "{names} 正在回复",
    replyingMany: "{names} 正在回复",
    stopKey: "{key} 停止",
    steerKey: "{key} 插话",
    unsent: "没发出去（{error}）；这条消息放进了输入历史（按 ↑ 找回）",
    nameSeparator: "、",
    nobody: "没有 @ 人，这个群也没有主理人。用 @ 指定成员，或设一位主理人",
    openFirst: "先打开一个对话",
    noSuchConversation: "没有叫 {name} 的对话",
    severalConversations: "有几个对话都匹配 {name}：{names}。名字写全一些。",
    usage: "用法：{usage}",
    gapReloads: "断线期间消息较多，更早的消息会在向上滚动时重新读取",
  },
});
