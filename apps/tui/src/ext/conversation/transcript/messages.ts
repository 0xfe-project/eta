import { defineMessages } from "../../../i18n/messages";

export const transcriptMessages = defineMessages({
  en: {
    bottomKey: "↓ {key} to go to the bottom",
    below: "↓ {count} lines below",
    selectKeys: "↑↓ choose  Enter copy  space fold  Esc done",
    copied: "Copied",
    loadingOlder: "Loading earlier messages…",
    drawingOlder: "Drawing earlier messages…",
    searchShown: "Search covers what is shown; folded text is not searched",
  },
  zh: {
    bottomKey: "↓ {key} 回到最下面",
    below: "↓ {count} 行在下面",
    selectKeys: "↑↓ 选择  Enter 复制  空格 折叠  Esc 退出",
    copied: "已复制",
    loadingOlder: "正在读更早的消息…",
    drawingOlder: "正在画更早的消息…",
    searchShown: "搜索的是现在显示的内容，收起的部分搜不到",
  },
});
