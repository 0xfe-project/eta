import { context, locale, localeSettings, signal, Storage } from "nsh";
import { setLocale } from "nsh/i18n";
import { clientMessages } from "./messages";

export const languageChoices = ["system", "zh", "en"] as const;
export type LanguagePreference = (typeof languageChoices)[number];
type Language = Exclude<LanguagePreference, "system">;

const messages = {
  everyone: ["Everyone", "所有人"],
  filesRefresh: ["Refresh files", "刷新文件"],
  settings: ["Settings", "设置"],
  appearance: ["Appearance", "外观"],
  agents: ["Agents", "智能体"],
  modelServices: ["Model services", "模型服务"],
  machines: ["Machines", "机器"],
  mcpServers: ["MCP servers", "MCP 服务器"],
  externalAgents: ["External agents", "外部智能体"],
  runtimes: ["Runtimes", "运行方式"],
  archived: ["Archived", "已归档"],
  hosts: ["Hosts", "主机"],
  update: ["Update", "更新"],
  network: ["Network", "网络"],
  diagnostics: ["Logs & debugging", "日志与调试"],
  notifications: ["Notifications", "通知"],
  notificationsAndPermissions: ["Permissions", "通知与权限"],
  chatChannels: ["Chat channels", "即时通讯"],
  more: ["More", "更多"],
  chat: ["Chat", "聊天"],
  tasks: ["Tasks", "任务"],
  memory: ["Memory", "记忆治理"],
  routines: ["Automations", "自动化"],
  plugins: ["Plugins", "插件"],
  market: ["Market", "商城"],
  usage: ["Usage", "用量"],
  pending: ["Pending", "待处理"],
  captain: ["Captain", "Captain"],
  captainNoConversation: [
    "No conversation with Captain yet",
    "还没有和 Captain 对话",
  ],
  working: ["Working", "工作中"],
  idle: ["Idle", "空闲"],
  groups: ["Groups", "群组"],
  searchConversations: ["Search conversations", "搜索对话"],
  newConversation: ["New conversation", "新建对话"],
  newGroup: ["New group", "新建群组"],
  noConversations: ["No groups yet", "还没有群组"],
  expandSidebar: ["Expand sidebar", "展开侧栏"],
  collapseSidebar: ["Collapse sidebar", "收起侧栏"],
  resizeSidebar: ["Resize sidebar", "调整侧栏宽度"],
  resizePanel: ["Resize panel", "调整面板宽度"],
  resizeColumn: ["Resize column", "调整列宽"],
  moveTile: ["Drag to move this column", "拖动调整此列顺序"],
  tileMenu: ["Column menu", "列菜单"],
  tilePosition: ["Position among the columns", "列在滑轨上的位置"],
  tilePositionLabel: ["Tile position", "平铺列位置"],
  resizeTaskRail: ["Resize task properties", "调整任务属性栏宽度"],
  back: ["Back", "返回"],
  close: ["Close", "关闭"],
  colorMode: ["Color mode", "颜色模式"],
  system: ["System", "跟随系统"],
  light: ["Light", "浅色"],
  dark: ["Dark", "深色"],
  palette: ["Palette", "色板"],
  paletteDefault: ["Default", "默认"],
  paletteCatppuccin: ["Catppuccin", "Catppuccin"],
  paletteDracula: ["Dracula", "Dracula"],
  paletteNord: ["Nord", "Nord"],
  paletteGruvbox: ["Gruvbox", "Gruvbox"],
  paletteTokyoNight: ["Tokyo Night", "Tokyo Night"],
  paletteSolarized: ["Solarized", "Solarized"],
  paletteRosePine: ["Rosé Pine", "Rosé Pine"],
  paletteOne: ["One", "One"],
  flavor: ["Dark flavor", "深色风味"],
  flavorHint: [
    "Used in dark mode. Light mode uses Latte.",
    "深色模式下使用；浅色模式固定为 Latte。",
  ],
  language: ["Language", "语言"],
  languageSystem: ["Follow system", "跟随系统"],
  chatWidth: ["Chat content width", "聊天内容宽度"],
  chatWidthHint: [
    "Applies to the transcript and the composer together. In a narrow column, some of them can look the same.",
    "聊天记录和输入框会一起调整。在较窄的窗口中，部分选项看起来可能一样。",
  ],
  picturesInMessages: ["Images in messages", "消息里的图片"],
  picturesInMessagesHint: [
    "Compact shows the image name where it was inserted; hover (tap on touch) to see it. Expanded shows image cards under the text. Saved on this device.",
    "紧凑：图片名留在原位，悬停（触屏上轻点）查看图片。展开：图片以卡片排在正文下方。仅保存在此设备。",
  ],
  picturesCompact: ["Compact", "紧凑"],
  picturesExpanded: ["Expanded", "展开"],
  autoCollapseLongReplies: ["Auto-collapse long replies", "自动折叠长回复"],
  autoCollapseLongRepliesHint: [
    "Show only the beginning of long replies once the agent finishes. You can still expand or collapse each reply.",
    "智能体回复完成后，长回复只显示开头。你仍可手动展开或收起单条回复。",
  ],
  processDetail: ["Process detail", "过程显示"],
  processDetailHint: [
    "How much of a reply's work steps to show",
    "回复里的工作步骤显示多少",
  ],
  processBrief: ["Brief", "简洁"],
  processDetailed: ["Detailed", "详细"],
  extraNarrow: ["Extra narrow", "最窄"],
  narrow: ["Narrow", "窄"],
  standard: ["Standard", "标准"],
  full: ["Full", "占满"],
  interfaceFont: ["Interface font", "界面字体"],
  interfaceFontHint: [
    "The name of a font installed on this computer, used for everything in the app. Characters it lacks come from Eta Sans. Leave empty for Eta Sans. Saved in this browser only.",
    "输入本机已安装的字体名称。缺字时使用 Eta Sans。留空则使用 Eta Sans。仅保存在当前浏览器。",
  ],
  monoFont: ["Monospace font", "等宽字体"],
  monoFontHint: [
    "Used where the app lines things up: times, code, tool-call heads, labels. Characters it lacks come from the interface font, then Eta Sans. Leave empty to follow the interface font. Saved in this browser only.",
    "用于时间、代码、工具调用标题及其他需要对齐的标签。缺字时依次使用界面字体和 Eta Sans。留空则跟随界面字体。仅保存在当前浏览器。",
  ],
  sameAsInterface: ["Same as interface", "跟随界面字体"],
  invalidFont: [
    "Enter a single font name with at most 64 characters.",
    "请输入一个字体名称，最多 64 个字符。",
  ],
  defaultFonts: ["Default (Eta Sans)", "默认（Eta Sans）"],
  listingFonts: ["Loading fonts…", "正在载入字体…"],
  fontListUnavailable: [
    "Couldn't list this machine's fonts. Type a font name instead.",
    "无法列出本机字体，可手动输入字体名称。",
  ],
  fontSearch: ["Search fonts", "搜索字体"],
  fontSearchEmpty: ["No fonts match", "没有匹配的字体"],
  conversationRail: ["Conversation rail", "对话索引"],
  conversationRailHint: [
    "When on, the chat's right edge shows a rail of replies (squares) and your messages (circles); click one to jump to it.",
    "打开后，聊天区右侧显示回复（方块）和你的消息（圆点）。点击即可跳转。",
  ],
  scrollableTiling: ["Scrollable tiling", "滚动式平铺布局"],
  scrollableTilingHint: [
    "Tile conversations side by side on a horizontally scrollable strip. Pick one from the list to open it as a column; on a phone, swipe between them.",
    "在横向滚动的平铺区并排查看多个对话；从列表选一个对话，它会作为一列打开；手机上左右滑动切换。",
  ],
  closeTile: ["Close tile", "关闭此列"],
  uiVersion: ["Interface style", "界面风格"],
  uiVersionHint: [
    "Switch between the Colorful and Minimalist interfaces.",
    "在多彩与简约界面之间切换。",
  ],
  uiVersionColorful: ["Colorful", "多彩"],
  uiVersionMinimalist: ["Minimalist", "简约"],
  minimizeWindow: ["Minimize", "最小化"],
  maximizeWindow: ["Maximize", "最大化"],
  restoreWindow: ["Restore window", "还原窗口"],
  windowMaterial: ["Window transparency", "窗口透明效果"],
  windowMaterialHint: [
    "Use the system backdrop behind both sidebars. Turn off for solid colors.",
    "左右侧栏使用系统背景材质，关闭后使用实色。",
  ],
  linuxMaterialHint: [
    "Your compositor controls blur. Turn off for a solid background if text is hard to read.",
    "背景模糊由桌面合成器控制。如果文字不清晰，可关闭此项切换为实色。",
  ],
  iconVariant: ["Icon style", "图标风格"],
  iconVariantHint: [
    "Choose between colorful duotone, monochrome duotone, or pure monochrome line icons.",
    "在多彩双色、单色双色或纯单色线性图标之间切换。",
  ],
  iconVariantColorful: ["Colorful", "多彩双色"],
  iconVariantDuotone: ["Duotone", "单色双色"],
  iconVariantMono: ["Monochrome", "纯单色"],
  nextGroupsHeader: ["Groups & chats", "群聊与会话"],
  nextBackToLegacy: ["Switch to Minimalist", "切回简约"],
  nextPhaseSlotHint: [
    "This page slot is ready for upcoming Next UI phase PRs.",
    "该页面槽位已就绪，将在后续阶段 PR 中接入完整视图。",
  ],
  nextSendTo: ["Send to", "发给"],
  nextSteps: ["Steps", "步骤"],
  nextLastReply: ["Last reply", "上次回复"],
  nextDetails: ["Details", "详情"],
  nextActive: ["Active", "活跃"],
  nextReviewShort: ["Review", "待审"],
  nextMarkDone: ["Mark done", "标为已完成"],
  nextCommentPlaceholder: ["Comment or @mention…", "评论或 @提及…"],
  nextSortAndFilter: ["Sort & filter", "排序与筛选"],
  nextSortBy: ["Sort by", "排序方式"],
  nextSortUpdated: ["Recently updated", "最近更新"],
  nextSortTitle: ["Title", "标题"],
  nextTaskLinkedOnly: ["Task-linked only", "仅关联任务"],
  nextPublisher: ["Publisher", "发布者"],
  nextOn: ["On", "开"],
  nextOff: ["Off", "关"],
  nextCollapseAll: ["Collapse all folders", "折叠全部目录"],
  nextNoMessagesYet: ["No messages yet", "暂无消息"],
  nextNoTasks: ["No tasks", "暂无任务"],
  nextNoArtifacts: ["No artifacts", "暂无产物"],
  nextNoGroups: ["No groups yet", "暂无群聊"],
  nextNoFiles: ["No files", "暂无文件"],
  nextFilesLoadFailed: ["Couldn't load files", "无法加载文件"],
  nextLoadingArtifacts: ["Loading artifacts…", "正在读取产物…"],
  nextLoadingFiles: ["Loading files…", "正在读取文件…"],
  nextLoadingUsage: ["Loading usage…", "正在读取用量…"],
  nextLoadingSettings: ["Loading settings…", "正在读取设置…"],
  nextNoPluginsInstalled: ["No plugins installed", "暂无已安装插件"],
  nextNoMarketPlugins: ["No plugins available", "暂无可用插件"],
  nextNoProject: ["No project attached", "未关联项目"],
  nextNoDescription: ["No description", "暂无描述"],
  nextNoPreview: ["Preview unavailable", "暂无预览"],
  nextSearchFiles: ["Search files…", "搜索文件…"],
  nextSearchArtifacts: ["Search artifacts…", "搜索产物…"],
  nextMessagePlaceholder: ["Message…", "发送消息…"],
  nextTaskTitlePlaceholder: ["Task title", "任务标题"],
  nextTaskDescriptionPlaceholder: ["Task details…", "任务详情…"],
  nextAttach: ["Attach file", "添加附件"],
  nextPickPhotos: ["Choose photos", "选择照片"],
  nextRemoveAttachment: ["Remove attachment", "移除附件"],
  nextProject: ["Project", "项目"],
  nextNoProjects: [
    "No projects yet — open Classic UI to create one from a folder",
    "还没有项目——请在经典旧版中从目录创建",
  ],
  nextAgents: ["Agents", "智能体"],
  nextConversationName: ["Name (optional)", "名称（可选）"],
  nextNoConversationSelected: ["No conversation selected", "未选择对话"],
  nextPickOrCreateConversation: [
    "Pick one from the sidebar, or start a new one",
    "从左侧选一个对话，或新建一个",
  ],
  nextUnknown: ["Unknown", "未知"],
  nextOpenInBrowser: ["Open in browser", "在浏览器中打开"],
  nextOpen: ["Open", "打开"],
  nextLoading: ["Loading…", "加载中…"],
  nextCancel: ["Cancel", "取消"],
  nextCreate: ["Create", "创建"],
  nextNewTask: ["New task", "新建任务"],
  nextTitle: ["Title", "标题"],
  nextDescription: ["Description", "描述"],
  nextSend: ["Send", "发送"],
  nextProcess: ["Process", "过程"],
  nextConfirm: ["Confirm", "确认"],
  nextDiscard: ["Discard", "驳回"],
  nextTaskDraft: ["Task draft", "任务草稿"],
  nextDraftDiscarded: ["Discarded", "已驳回"],
  nextDraftPending: ["Pending", "待确认"],
  nextUnassigned: ["Unassigned", "未指派"],
  nextMembers: ["Members", "成员"],
  nextInviteMember: ["Invite member", "邀请成员"],
  nextArtifacts: ["Artifacts", "产物"],
  nextFiles: ["Files", "文件"],
  nextTerminal: ["Terminal", "终端"],
  nextAll: ["All", "全部"],
  nextReset: ["Reset", "重置"],
  nextToday: ["Today", "今天"],
  nextYesterday: ["Yesterday", "昨天"],
  nextEarlier: ["Earlier", "更早"],
  nextDone: ["Done", "已完成"],
  nextInProgress: ["In progress", "进行中"],
  nextBlocked: ["Blocked", "卡住"],
  nextRetry: ["Retry", "重跑"],
  nextYou: ["You", "你"],
  nextAgent: ["Agent", "智能体"],
  nextTerminalUnavailable: ["Terminal unavailable", "终端不可用"],
  nextTerminalOffline: ["Machine offline", "机器离线"],
  nextInboxQuestionTab: ["Ask", "提问"],
  nextInboxTaskTab: ["Tasks", "任务"],
  nextInboxOtherTab: ["System", "提案"],
  nextInboxAllDone: ["All caught up", "都处理完了"],
  nextInboxDeliverables: ["Deliverables", "交付产物"],
  nextInboxReferenced: ["Referenced", "历史关联"],
  nextInboxOpenPr: ["Open PR", "打开 PR"],
  nextInboxOpenInChat: ["Open in chat", "在会话中打开"],
  nextInboxOpenRoutine: ["Open Routine", "打开自动化"],
  nextInboxMarkDone: ["Mark Done", "标为 Done"],
  nextInboxRerun: ["Rerun", "重跑"],
  nextInboxConfirmTask: ["Confirm task", "确认创建"],
  nextInboxRecentActivity: ["Recent activity", "最近动态"],
  nextInboxPrOpen: ["Open", "开放"],
  nextInboxPrDraft: ["Draft", "草稿"],
  nextInboxPrMerged: ["Merged", "已合并"],
  nextInboxPrClosed: ["Closed", "已关闭"],
  nextInboxMarkRoutinesRead: ["Mark routines read", "全部自动化标为已读"],
  nextInboxCopyBranch: ["Copy branch", "复制分支"],
  nextInboxCopied: ["Copied", "已复制"],
  nextPreview: ["Preview", "预览"],
  nextTasksPageBtn: ["Tasks", "任务页"],
  nextAgentQuestion: ["Agent question", "Agent 提问"],
  nextInReview: ["In review", "待审核"],
  nextCaptainProposal: ["Captain proposal", "Captain 提案"],
  nextRoutineFailure: ["Routine failure", "自动化失败"],
  nextRoutineReport: ["Routine report", "自动化报告"],
  nextSubmitAnswer: ["Submit answer", "提交所选回答"],
  nextCustomAnswerPlaceholder: ["Or type a custom reply…", "或输入自定义回答…"],
  nextRecentComments: ["Recent comments", "最近评论"],
  nextQuickMarkDone: ["Quick mark Done", "快捷标为 Done"],
  nextBlockReason: ["Blocked reason", "阻塞原因"],
  nextQuickRerun: ["Quick rerun", "快捷重跑"],
  nextReply: ["Reply", "回复"],
  nextApprove: ["Approve", "批准"],
  nextReject: ["Reject", "驳回"],
  nextMarkRead: ["Mark as read", "标为已读"],
  nextDisplay: ["Display", "显示"],
  nextListView: ["List", "列表"],
  nextBoardView: ["Board", "看板"],
  nextGroupBy: ["Group by", "分组方式"],
  nextGroupStatus: ["Status", "状态"],
  nextGroupParent: ["Parent task", "父任务"],
  nextShowDone: ["Show completed", "显示已完成"],
  nextShowFields: ["Display properties", "显示字段"],
  nextFieldRun: ["Run state", "运行态"],
  nextFieldUsage: ["Usage", "用量"],
  nextFieldTime: ["Updated", "更新时间"],
  nextSearchTasks: ["Search #number or title…", "搜索 #编号或标题…"],
  nextNew: ["New", "新建"],
  nextStandaloneTasks: ["Standalone tasks", "独立任务"],
  nextSubtasks: ["Subtasks", "子任务"],
  nextStatus: ["Status", "状态"],
  nextExecutor: ["Executor", "执行者"],
  nextIdle: ["Idle", "空闲"],
  nextNone: ["None", "无"],
  nextCompletedSuffix: ["completed", "已完成"],
  nextTaskGoal: ["Task goal", "任务说明"],
  nextDependencies: ["Dependencies", "依赖关系"],
  nextWaitingOnLabel: ["Waiting on", "等待前置"],
  nextDependentsLabel: ["Blocking", "阻塞后续"],
  nextActiveRuns: ["Active runs", "运行中进程"],
  nextStop: ["Stop", "停止"],
  nextClose: ["Close", "关闭"],
  nextWakeExecutorHint: ["Wakes", "唤醒"],
  nextNoteOnly: ["Note only", "仅记录不唤醒"],
  nextNoteOnlyShort: ["Note only", "仅留言"],
  nextNoteOnlyHint: ["Wakes nobody", "不唤醒任何人"],
  nextShowArchived: ["Show archived", "显示已归档"],
  nextAddSubtask: ["Add subtask", "新建子任务"],
  nextAddDependency: ["Add dependency", "添加前置依赖"],
  nextParentTask: ["Parent task", "所属父任务"],
  nextConversation: ["Conversation", "关联群聊"],
  nextInitialStatus: ["Initial status", "初始状态"],
  nextStatusTodo: ["To do", "待办"],
  nextStatusBacklog: ["Backlog", "待定"],
  nextWorkspaceMode: ["Workspace", "工作区"],
  nextWorktree: ["Worktree", "独立工作树"],
  nextLocal: ["Local", "本地目录"],
  nextBranch: ["Branch", "分支"],
  nextBranchPlaceholder: [
    "Auto-generated from title",
    "留空时根据标题自动生成",
  ],
  nextDeleteTask: ["Delete task", "删除任务"],
  nextDeleteConfirm: [
    "Delete this task permanently? Its activity history will be removed.",
    "确认永久删除该任务？相关活动记录将被一并清除。",
  ],
  nextRestore: ["Restore", "恢复"],
  nextArchivedTag: ["Archived", "已归档"],
  nextSave: ["Save", "保存"],
  nextExternalWait: ["External wait", "外部等待"],
  nextNextCheck: ["Next check", "下次检查"],
  nextExpires: ["Expires", "过期时间"],
  nextViewCi: ["View CI", "查看 CI"],
  nextExpandDetails: ["Show details", "展开详情"],
  nextCollapseDetails: ["Hide details", "收起详情"],
  nextFixedAtCreation: ["Fixed at creation", "创建后不可更改"],
  nextNoDependencies: ["No dependencies", "无依赖"],
  nextSubtasksEmpty: ["No subtasks", "暂无子任务"],
  nextConfirmDeleteAction: ["Confirm delete", "确认删除"],
  nextEdit: ["Edit", "编辑"],
  nextArchive: ["Archive", "归档"],
  nextCancelWait: ["Cancel wait", "取消等待"],
  nextTaskPrefix: ["Task", "任务"],
  nextProposalAction: ["Action", "操作"],
  nextProposalTarget: ["Details", "详情"],
  nextJumpToResolve: ["Jump to resolve", "跳转处理"],
  nextPreviousPending: ["Previous pending item", "上一条待处理"],
  nextNextPending: ["Next pending item", "下一条待处理"],
  nextProposalExecuted: ["Executed", "已执行"],
  nextQuestionAnswered: ["Answered", "已回答"],
  nextQuestionSkipped: ["Skipped", "已跳过"],
  nextMultiSelect: ["Multi-select", "可多选"],
  nextBackToLatest: ["Back to latest", "回到最新"],
  nextSidebarDropHere: ["Drop items here", "拖拽导航项到此处"],
  nextMoveToMore: ["Move to More", "移到「更多」"],
  nextMoveOutOfMore: ["Move out of More", "移出「更多」"],
  nextResetDefaultOrder: ["Restore default order", "恢复默认顺序"],
  nextComposerToolbar: ["Composer quick actions", "输入快捷工具栏"],
  nextQuickMention: ["Insert @ mention", "插入 @ 提及"],
  nextQuickTask: ["Insert # task", "插入 # 任务"],
  nextQuickSkill: ["Insert / skill", "插入 / 技能"],
  nextDismissKeyboard: ["Dismiss keyboard", "收起键盘"],
  pickerCopied: ["Copied source location", "已复制源码位置"],
  pickerCopyFailed: ["Could not copy source location", "无法复制源码位置"],
} as const;

export type Message = keyof typeof messages;

function systemLanguage(): Language {
  const preferred = localeSettings().languages;
  for (const tag of preferred.length ? preferred : [locale()]) {
    const code = tag.toLowerCase().split(/[-_]/)[0];
    if (code === "en" || code === "zh") return code;
  }
  return "en";
}

const languageKey = "eta.language.v1";
const preference = signal<LanguagePreference>("system");
function selectedLanguage(): Language {
  const value = preference();
  return value === "system" ? systemLanguage() : value;
}
export const LanguageSettings = context<
  ReturnType<typeof createLanguagePreference> | undefined
>(undefined);

export function createLanguagePreference() {
  let changed = false;

  function apply(value: LanguagePreference) {
    preference.set(value);
    setLocale(value === "system" ? null : value);
  }

  void Storage.getItem(languageKey)
    .then((saved) => {
      if (!changed && (saved === "en" || saved === "zh")) apply(saved);
    })
    .catch(() => {});

  return {
    preference,
    language: selectedLanguage,
    set(value: LanguagePreference) {
      changed = true;
      apply(value);
      void Storage.setItem(languageKey, value).catch(() => {});
    },
  };
}

export function useText() {
  return (message: Message) =>
    messages[message][selectedLanguage() === "zh" ? 1 : 0];
}

export function formatLocale() {
  return selectedLanguage() === "zh" ? "zh-CN" : "en-US";
}

export function uiText(
  key: keyof typeof clientMessages,
  values?: Record<string, unknown>,
) {
  const chinese = formatLocale() === "zh-CN";
  const text: string = clientMessages[key][chinese ? 1 : 0];
  return values
    ? text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]))
    : text;
}

export function localizedText(english: string, chinese: string) {
  return selectedLanguage() === "zh" ? chinese : english;
}
