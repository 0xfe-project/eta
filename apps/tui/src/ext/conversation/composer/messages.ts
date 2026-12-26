import { defineMessages } from "../../../i18n/messages";

export const composerMessages = defineMessages({
  en: {
    hint: "Write a message; / for commands, @ to mention",
    write: "Write a message",
    to: "To {name}",
    toNobody: "@ a member to reach someone",
    answerKey: "{key} answer {name}",
    waitsForYou: "{name} waits for your answer",
    completions: "/ commands, @ mention",
    fill: "Tab fills it",
    nameSeparator: ", ",
    files: "+ {names}",
    moreFiles: "{count} more",
    dropKey: "Backspace on an empty box removes the last",
    attachOffer: "Attach {name}? {key}",
    uploading: "Still uploading {name}; press Enter when it is done",
    skill: "skill · {description}",
    shadowedSkill: "/{name} is a command · {summary}",
    noSuch:
      "No command or skill /{name}. Start with // to send it as a message",
    readingSkills: "Still reading the skills; press Enter again",
    noSkillList:
      "No command /{name}, and this host is too old to list skills. Start with // to send it as a message",
    skillsFailed:
      "Could not read the skills: {error}. Press Enter to try again, or start with // to send it as a message",
    stopAgain: "Press {key} again to stop the reply",
    stillLoading: "Still loading, so not sent. Your text is in the box",
    draftFilesGone: "{names} is no longer on the host; attach it again",
  },
  zh: {
    hint: "写消息；/ 用命令，@ 提及成员或文件",
    write: "写消息",
    to: "写给 {name}",
    toNobody: "用 @ 指定写给谁",
    answerKey: "{key} 回答 {name}",
    waitsForYou: "{name} 在等你回答",
    completions: "/ 命令，@ 成员或文件",
    fill: "Tab 填入",
    nameSeparator: "、",
    files: "+ {names}",
    moreFiles: "另有 {count} 个",
    dropKey: "输入框为空时按 Backspace 删掉最后一个",
    attachOffer: "附上 {name}？按 {key}",
    uploading: "{name} 还在上传，传完再按 Enter",
    skill: "技能 · {description}",
    shadowedSkill: "/{name} 是命令 · {summary}",
    noSuch: "没有 /{name} 这个命令或技能。要当消息送出，用 // 开头",
    readingSkills: "正在读技能清单，请再按一次 Enter",
    noSkillList:
      "没有 /{name} 这个命令，而 host 版本太旧，列不出技能。要当消息送出，用 // 开头",
    skillsFailed:
      "读不到技能清单：{error}。按 Enter 重试，或用 // 开头当消息送出",
    stopAgain: "再按一次 {key} 停止回复",
    stillLoading: "对话还在载入，没有发送；字还在输入框里",
    draftFilesGone: "草稿里的 {names} 在 host 上已经没有了，请重新附上",
  },
});
