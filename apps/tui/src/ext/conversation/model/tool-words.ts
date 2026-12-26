import type { ToolBlock } from "@eta/client-contracts";
import type { Locale } from "../../../config/types";
import { summarizeArgs } from "@eta/client-contracts/tool-shape";
import { defineMessages, translatorFor } from "../../../i18n/messages";
import { oneLine } from "../../../ui/text-width";

export const toolWordMessages = defineMessages({
  en: {
    nameSeparator: ", ",
    mention: "Mention members",
    mentionOf: "Mention {what}",
    sendFile: "Send a file",
    sendFileOf: "Send a file: {what}",
    history: "Read the conversation history",
    conversationInfo: "Check the conversation",
    readImage: "Look at an image",
    coordinateGroup: "Coordinate with another group",
    coordinateGroupOf: "Coordinate with the group {what}",
    draftRoutine: "Draft an automation",
    draftRoutineOf: "Draft an automation: {what}",
    editDraftRoutine: "Change the automation draft",
    editDraftRoutineOf: "Change the automation draft: {what}",
    waitExternal: "Wait for something outside",
    waitExternalOf: "Wait: {what}",
    listWatches: "Check what is being waited for",
    cancelWatch: "Cancel a wait",
    listTasks: "Look through the tasks",
    getTask: "Read a task",
    getTaskOf: "Read task {what}",
    draftTask: "Draft a task",
    draftTaskOf: "Draft a task: {what}",
    editDraftTask: "Change the task draft",
    editDraftTaskOf: "Change the task draft: {what}",
    createTask: "Create a task",
    createTaskOf: "Create a task: {what}",
    updateTask: "Update a task",
    updateTaskOf: "Update task {what}",
    commentTask: "Comment on a task",
    commentTaskOf: "Comment on a task: {what}",
    answerTaskQuestion: "Answer a task's question",
    escalateTaskQuestion: "Pass a task's question to you",
    createSubtask: "Add a subtask",
    createSubtaskOf: "Add a subtask: {what}",
    finishTask: "Finish the task",
    finishTaskOf: "Finish the task: {what}",
    askGroup: "Ask another group",
    askGroupOf: "Ask another group: {what}",
    webSearch: "Search the web",
    webSearchOf: "Search the web: {what}",
    showHtml: "Show a page",
    showHtmlOf: "Show a page: {what}",
    visualizeReadMe: "Read the drawing guide",
    publishArtifact: "Publish an artifact",
    publishArtifactOf: "Publish an artifact: {what}",
    searchArtifacts: "Search artifacts",
    searchArtifactsOf: "Search artifacts: {what}",
    readArtifact: "Read an artifact",
    memoryRead: "Read memory",
    memorySearch: "Search memory",
    memorySearchOf: "Search memory: {what}",
    memoryWrite: "Remember",
    memoryWriteOf: "Remember: {what}",
    memoryArchive: "Archive a memory",
    createStep: "Add a step",
    createStepOf: "Add a step: {what}",
    listSteps: "Check the steps",
    getStep: "Read a step",
    updateStep: "Update a step",
    deleteStep: "Delete a step",
    listCapabilities: "Check saved scripts",
    readState: "Read the session state",
    report: "Report",
    reportOf: "Report: {what}",
    noNews: "Nothing new to report",
    handoff: "Leave notes for the next run",
    listRuns: "Look through past runs",
    getRun: "Read a past run",
    searchRuns: "Search past runs",
    searchRunsOf: "Search past runs: {what}",
    listAgents: "List the agents",
    readAgent: "Look at an agent",
    readAgentOf: "Look at {what}",
    listConversations: "List the conversations",
    readConversation: "Read a conversation",
    readSession: "Read a session",
    captainReadTask: "Read a task",
    readInbox: "Check what is pending",
    readAgentMemory: "Read an agent's memory",
    readAgentMemoryOf: "Read the memory of {what}",
    readAttachment: "Read an attachment",
    assignInGroup: "Assign work in a group",
    assignInGroupOf: "Assign work in a group: {what}",
    dispatchTask: "Dispatch a task",
    dispatchTaskOf: "Dispatch a task: {what}",
    proposeGroup: "Propose a group",
    proposeGroupOf: "Propose a group: {what}",
    addGroupMembers: "Add members to the group",
    addGroupMembersOf: "Add to the group: {what}",
    removeGroupMember: "Remove a member from the group",
    removeGroupMemberOf: "Remove from the group: {what}",
    setGroupSteward: "Make steward",
    setGroupStewardOf: "Make steward: {what}",
    listModels: "List the models",
    listPersonaCards: "List the persona cards",
    proposeAgent: "Propose an agent",
    proposeAgentOf: "Propose an agent: {what}",
    controlTask: "Steer a task",
    updateTaskFields: "Update a task",
    archiveTask: "Archive tasks",
    unarchiveTask: "Unarchive tasks",
    answerInbox: "Answer a pending item",
    relayInbox: "Pass a pending item to you",
    promptHistory: "Read the prompt history",
    diffPrompt: "Compare prompt versions",
    setAgentPrompt: "Change an agent's prompt",
    rollbackAgentPrompt: "Roll back a prompt",
    setMemoryPaused: "Change whether memory is paused",
    deleteMemory: "Delete a memory",
    restoreMemory: "Restore a memory",
    consolidateMemory: "Tidy up memory",
    setCaptainSetting: "Change a Captain setting",
    captainSettingHistory: "Read a setting's history",
    rollbackCaptainSetting: "Roll back a setting",
    requestDeleteAgent: "Ask to delete an agent",
    requestDeleteAgentOf: "Ask to delete {what}",
    recommendTaskAcceptance: "Recommend on a task's acceptance",
    postInGroup: "Post in a group",
    postInGroupOf: "Post in a group: {what}",
    listTriggers: "List the triggers",
    listRoutines: "List the automations",
    proposeRoutine: "Propose an automation",
    proposeRoutineOf: "Propose an automation: {what}",
    updateRoutine: "Update an automation",
    listGroupRequests: "Check group requests",
    resolveGroupRequest: "Reply to a group request",
    decideBudgetCheckpoint: "Decide a budget checkpoint",
    etaPlugin: "Use a plugin",
    etaPluginOf: "Use a plugin: {what}",
    getPluginConfig: "Check plugin settings",
    getPluginConfigOf: "Check settings of the plugin {what}",
    listToolkits: "List plugin tools",
  },
  zh: {
    nameSeparator: "、",
    mention: "叫上成员",
    mentionOf: "叫上 {what}",
    sendFile: "发文件",
    sendFileOf: "发文件：{what}",
    history: "翻看对话记录",
    conversationInfo: "查看对话信息",
    readImage: "看图片",
    coordinateGroup: "联系其他群组",
    coordinateGroupOf: "联系群组：{what}",
    draftRoutine: "拟自动化草稿",
    draftRoutineOf: "拟自动化草稿：{what}",
    editDraftRoutine: "改自动化草稿",
    editDraftRoutineOf: "改自动化草稿：{what}",
    waitExternal: "等外部结果",
    waitExternalOf: "等外部结果：{what}",
    listWatches: "查看在等的事",
    cancelWatch: "取消等待",
    listTasks: "查看任务列表",
    getTask: "查看任务",
    getTaskOf: "查看任务 {what}",
    draftTask: "拟任务草稿",
    draftTaskOf: "拟任务草稿：{what}",
    editDraftTask: "改任务草稿",
    editDraftTaskOf: "改任务草稿：{what}",
    createTask: "新建任务",
    createTaskOf: "新建任务：{what}",
    updateTask: "更新任务",
    updateTaskOf: "更新任务 {what}",
    commentTask: "在任务上留言",
    commentTaskOf: "任务留言：{what}",
    answerTaskQuestion: "回答任务里的提问",
    escalateTaskQuestion: "把任务里的提问转给你",
    createSubtask: "新建子任务",
    createSubtaskOf: "新建子任务：{what}",
    finishTask: "交任务",
    finishTaskOf: "交任务：{what}",
    askGroup: "问其他群组",
    askGroupOf: "问其他群组：{what}",
    webSearch: "搜索网页",
    webSearchOf: "搜索网页：{what}",
    showHtml: "展示页面",
    showHtmlOf: "展示页面：{what}",
    visualizeReadMe: "读绘图说明",
    publishArtifact: "发布产物",
    publishArtifactOf: "发布产物：{what}",
    searchArtifacts: "搜索产物",
    searchArtifactsOf: "搜索产物：{what}",
    readArtifact: "读产物",
    memoryRead: "读记忆",
    memorySearch: "搜记忆",
    memorySearchOf: "搜记忆：{what}",
    memoryWrite: "记下",
    memoryWriteOf: "记下：{what}",
    memoryArchive: "归档记忆",
    createStep: "添加步骤",
    createStepOf: "添加步骤：{what}",
    listSteps: "查看步骤",
    getStep: "查看步骤",
    updateStep: "更新步骤",
    deleteStep: "删除步骤",
    listCapabilities: "查看存下的脚本",
    readState: "读会话状态",
    report: "提交报告",
    reportOf: "提交报告：{what}",
    noNews: "本次没有新消息",
    handoff: "给下次运行留话",
    listRuns: "查看运行记录",
    getRun: "查看一次运行",
    searchRuns: "搜索运行记录",
    searchRunsOf: "搜索运行记录：{what}",
    listAgents: "查看 agent 列表",
    readAgent: "查看 agent",
    readAgentOf: "查看 {what}",
    listConversations: "查看对话列表",
    readConversation: "读对话",
    readSession: "读会话记录",
    captainReadTask: "查看任务",
    readInbox: "查看待处理",
    readAgentMemory: "读 agent 的记忆",
    readAgentMemoryOf: "读 {what} 的记忆",
    readAttachment: "读附件",
    assignInGroup: "在群组里派活",
    assignInGroupOf: "在群组里派活：{what}",
    dispatchTask: "派任务",
    dispatchTaskOf: "派任务：{what}",
    proposeGroup: "提议新建群组",
    proposeGroupOf: "提议新建群组：{what}",
    addGroupMembers: "拉成员进群组",
    addGroupMembersOf: "拉进群组：{what}",
    removeGroupMember: "从群组移出成员",
    removeGroupMemberOf: "移出群组：{what}",
    setGroupSteward: "设为主理人",
    setGroupStewardOf: "设为主理人：{what}",
    listModels: "查看模型",
    listPersonaCards: "查看角色卡",
    proposeAgent: "提议新建 agent",
    proposeAgentOf: "提议新建 agent：{what}",
    controlTask: "操作任务",
    updateTaskFields: "更新任务",
    archiveTask: "归档任务",
    unarchiveTask: "取消归档任务",
    answerInbox: "代答待处理事项",
    relayInbox: "把待处理事项转给你",
    promptHistory: "查看提示词历史",
    diffPrompt: "对比提示词版本",
    setAgentPrompt: "改 agent 的提示词",
    rollbackAgentPrompt: "回退提示词",
    setMemoryPaused: "暂停或恢复记忆",
    deleteMemory: "删除记忆",
    restoreMemory: "恢复记忆",
    consolidateMemory: "整理记忆",
    setCaptainSetting: "改 Captain 设置",
    captainSettingHistory: "查看设置历史",
    rollbackCaptainSetting: "回退设置",
    requestDeleteAgent: "申请删除 agent",
    requestDeleteAgentOf: "申请删除 {what}",
    recommendTaskAcceptance: "给出任务验收建议",
    postInGroup: "在群组里发言",
    postInGroupOf: "在群组里发言：{what}",
    listTriggers: "查看触发器",
    listRoutines: "查看自动化",
    proposeRoutine: "提议新建自动化",
    proposeRoutineOf: "提议新建自动化：{what}",
    updateRoutine: "更新自动化",
    listGroupRequests: "查看群组请求",
    resolveGroupRequest: "回复群组请求",
    decideBudgetCheckpoint: "处理预算检查点",
    etaPlugin: "使用插件",
    etaPluginOf: "使用插件：{what}",
    getPluginConfig: "查看插件设置",
    getPluginConfigOf: "查看插件设置：{what}",
    listToolkits: "查看插件工具",
  },
});

type WordKey = keyof (typeof toolWordMessages)["en"];

export interface NamedAgent {
  id: string;
  name: string;
}

interface Say {
  input: Record<string, unknown>;
  agents: readonly NamedAgent[];
  separator: string;
}

type Read = (say: Say) => string | undefined;

type ToolWords =
  | "exchange"
  | {
      keys: readonly [WordKey] | readonly [WordKey, WordKey];
      read?: Read;
      byId?: true;
    };

const plain = (key: WordKey): ToolWords => ({ keys: [key] });

const detailed = (key: WordKey, of: WordKey, read: Read): ToolWords => ({
  keys: [key, of],
  read,
});

const byId = (key: WordKey, of: WordKey, read: Read): ToolWords => ({
  keys: [key, of],
  read,
  byId: true,
});

function said(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return summarizeArgs(value) || undefined;
}

const text =
  (field: string): Read =>
  ({ input }) =>
    said(input[field]);

const fileName =
  (field: string): Read =>
  ({ input }) =>
    said(input[field])?.split(/[\\/]/).at(-1) || undefined;

const taskNumber =
  (field: string): Read =>
  ({ input }) => {
    const value = said(input[field]);
    return value !== undefined && /^#?\d+$/.test(value)
      ? `#${value.replace("#", "")}`
      : undefined;
  };

function listed(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function allOf(
  value: unknown,
  separator: string,
  name: (value: unknown) => string | undefined,
): string | undefined {
  const values = listed(value);
  if (!Array.isArray(values) || values.length === 0) return undefined;
  const names = values.map(name);
  return names.every((one) => one !== undefined)
    ? names.join(separator)
    : undefined;
}

const names =
  (field: string): Read =>
  ({ input, separator }) =>
    allOf(input[field], separator, said);

const memberName = (agents: readonly NamedAgent[]) => (id: unknown) =>
  agents.find((agent) => agent.id === id)?.name;

const member =
  (field: string): Read =>
  ({ input, agents }) =>
    memberName(agents)(input[field]);

const members =
  (field: string): Read =>
  ({ input, agents, separator }) =>
    allOf(input[field], separator, memberName(agents));

export const TOOL_WORDS: Readonly<Record<string, ToolWords>> = {
  ask_user: "exchange",
  mention: detailed("mention", "mentionOf", names("agents")),
  send_file: detailed("sendFile", "sendFileOf", fileName("path")),
  history: plain("history"),
  conversation_info: plain("conversationInfo"),
  read_image: plain("readImage"),
  coordinate_group: detailed(
    "coordinateGroup",
    "coordinateGroupOf",
    text("group"),
  ),
  draft_routine: detailed("draftRoutine", "draftRoutineOf", text("name")),
  edit_draft_routine: detailed(
    "editDraftRoutine",
    "editDraftRoutineOf",
    text("name"),
  ),
  wait_external: detailed("waitExternal", "waitExternalOf", text("summary")),
  wait_for: detailed("waitExternal", "waitExternalOf", text("summary")),
  list_watches: plain("listWatches"),
  cancel_watch: plain("cancelWatch"),
  list_tasks: plain("listTasks"),
  get_task: detailed("getTask", "getTaskOf", taskNumber("task")),
  draft_task: detailed("draftTask", "draftTaskOf", text("title")),
  edit_draft_task: detailed("editDraftTask", "editDraftTaskOf", text("title")),
  create_task: detailed("createTask", "createTaskOf", text("title")),
  update_task: detailed("updateTask", "updateTaskOf", taskNumber("task")),
  comment_task: detailed("commentTask", "commentTaskOf", text("body")),
  answer_task_question: plain("answerTaskQuestion"),
  escalate_task_question: plain("escalateTaskQuestion"),
  create_subtask: detailed("createSubtask", "createSubtaskOf", text("title")),
  finish_task: detailed("finishTask", "finishTaskOf", text("summary")),
  ask_group: detailed("askGroup", "askGroupOf", text("question")),
  web_search: detailed("webSearch", "webSearchOf", text("query")),
  show_html: detailed("showHtml", "showHtmlOf", text("title")),
  visualize_read_me: plain("visualizeReadMe"),
  publish_artifact: detailed(
    "publishArtifact",
    "publishArtifactOf",
    text("title"),
  ),
  search_artifacts: detailed(
    "searchArtifacts",
    "searchArtifactsOf",
    text("query"),
  ),
  read_artifact: plain("readArtifact"),
  memory_read: plain("memoryRead"),
  memory_search: detailed("memorySearch", "memorySearchOf", text("query")),
  memory_write: detailed("memoryWrite", "memoryWriteOf", text("text")),
  memory_archive: plain("memoryArchive"),
  create_step: detailed("createStep", "createStepOf", text("content")),
  list_steps: plain("listSteps"),
  get_step: plain("getStep"),
  update_step: plain("updateStep"),
  delete_step: plain("deleteStep"),
  list_capabilities: plain("listCapabilities"),
  read_state: plain("readState"),
  report: detailed("report", "reportOf", text("title")),
  no_news: plain("noNews"),
  handoff: plain("handoff"),
  list_runs: plain("listRuns"),
  get_run: plain("getRun"),
  search_runs: detailed("searchRuns", "searchRunsOf", text("query")),
  list_agents: plain("listAgents"),
  read_agent: byId("readAgent", "readAgentOf", member("agentId")),
  list_conversations: plain("listConversations"),
  read_conversation: plain("readConversation"),
  read_session: plain("readSession"),
  captain_list_tasks: plain("listTasks"),
  captain_read_task: plain("captainReadTask"),
  read_inbox: plain("readInbox"),
  read_agent_memory: byId(
    "readAgentMemory",
    "readAgentMemoryOf",
    member("agentId"),
  ),
  read_attachment: plain("readAttachment"),
  assign_in_group: detailed("assignInGroup", "assignInGroupOf", text("text")),
  dispatch_task: detailed("dispatchTask", "dispatchTaskOf", text("title")),
  propose_group: detailed("proposeGroup", "proposeGroupOf", text("name")),
  add_group_members: byId(
    "addGroupMembers",
    "addGroupMembersOf",
    members("agentIds"),
  ),
  remove_group_member: byId(
    "removeGroupMember",
    "removeGroupMemberOf",
    member("agentId"),
  ),
  set_group_steward: byId(
    "setGroupSteward",
    "setGroupStewardOf",
    member("agentId"),
  ),
  list_models: plain("listModels"),
  list_persona_cards: plain("listPersonaCards"),
  propose_agent: detailed("proposeAgent", "proposeAgentOf", text("name")),
  control_task: plain("controlTask"),
  update_task_fields: plain("updateTaskFields"),
  archive_task: plain("archiveTask"),
  unarchive_task: plain("unarchiveTask"),
  answer_inbox: plain("answerInbox"),
  relay_inbox_to_user: plain("relayInbox"),
  prompt_history: plain("promptHistory"),
  diff_prompt: plain("diffPrompt"),
  set_agent_prompt: plain("setAgentPrompt"),
  rollback_agent_prompt: plain("rollbackAgentPrompt"),
  set_memory_paused: plain("setMemoryPaused"),
  delete_memory: plain("deleteMemory"),
  restore_memory: plain("restoreMemory"),
  consolidate_memory: plain("consolidateMemory"),
  set_captain_setting: plain("setCaptainSetting"),
  captain_setting_history: plain("captainSettingHistory"),
  rollback_captain_setting: plain("rollbackCaptainSetting"),
  request_delete_agent: byId(
    "requestDeleteAgent",
    "requestDeleteAgentOf",
    member("agentId"),
  ),
  recommend_task_acceptance: plain("recommendTaskAcceptance"),
  post_in_group: detailed("postInGroup", "postInGroupOf", text("text")),
  list_triggers: plain("listTriggers"),
  list_routines: plain("listRoutines"),
  propose_routine: detailed("proposeRoutine", "proposeRoutineOf", text("name")),
  update_routine: plain("updateRoutine"),
  list_group_requests: plain("listGroupRequests"),
  resolve_group_request: plain("resolveGroupRequest"),
  decide_budget_checkpoint: plain("decideBudgetCheckpoint"),
  eta_plugin: detailed("etaPlugin", "etaPluginOf", text("skill")),
  get_plugin_config: detailed(
    "getPluginConfig",
    "getPluginConfigOf",
    text("plugin"),
  ),
  list_toolkits: plain("listToolkits"),
};

const wordsOf = (name: string) =>
  Object.hasOwn(TOOL_WORDS, name) ? TOOL_WORDS[name] : undefined;

export const isExchange = (name: string) => wordsOf(name) === "exchange";

export function namesById(name: string): boolean {
  const words = wordsOf(name);
  return typeof words === "object" && words.byId === true;
}

export function toolPhrase(
  tool: ToolBlock,
  agents: readonly NamedAgent[],
  locale: Locale,
): string | undefined {
  const words = wordsOf(tool.name);
  if (words === undefined || words === "exchange") return undefined;
  const t = translatorFor(toolWordMessages, locale);
  const [bare, of] = words.keys;
  const { input } = tool;
  const what =
    words.read === undefined || typeof input !== "object" || input === null
      ? undefined
      : words.read({
          input: input as Record<string, unknown>,
          agents,
          separator: t("nameSeparator"),
        });
  return what === undefined || of === undefined
    ? t(bare)
    : oneLine(t(of, { what }));
}
