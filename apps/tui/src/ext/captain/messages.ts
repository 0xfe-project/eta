import { defineMessages } from "../../i18n/messages";

export const captainMessages = defineMessages({
  en: {
    failed: "Captain's conversation could not be opened: {error}",
    ready: "Captain's conversation is ready: /captain opens it",
  },
  zh: {
    failed: "打不开 Captain 的对话：{error}",
    ready: "Captain 的对话好了：用 /captain 打开",
  },
});
