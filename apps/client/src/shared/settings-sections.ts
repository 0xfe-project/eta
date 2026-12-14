import type { Message } from "../i18n";

type SettingsGroupId = "team" | "workflow" | "app";

export type SettingsSectionId =
  | "agents"
  | "models"
  | "external"
  | "mcp"
  | "plugins"
  | "channels"
  | "tasks"
  | "memory"
  | "machines"
  | "runtimes"
  | "network"
  | "archived"
  | "appearance"
  | "notifications"
  | "hosts"
  | "diagnostics"
  | "updates";

type SettingsNavIcon =
  | "context"
  | "plugins"
  | "terminal"
  | "link"
  | "chat"
  | "tasks"
  | "monitor"
  | "sliders"
  | "archive"
  | "bell"
  | "warning"
  | "file"
  | "refresh";

export interface SettingsSectionMeta {
  id: SettingsSectionId;
  /** Legacy section key matching `overview.ts`. */
  legacyKey: string;
  /** i18n key from `src/i18n/messages/settings.ts`. */
  message: Message;
  icon: SettingsNavIcon;
  group: SettingsGroupId;
  /** Extra search aliases (English + Chinese keywords) for live sidebar search. */
  keywords: readonly string[];
}

export interface SettingsGroupMeta {
  id: SettingsGroupId;
  labelZh: string;
  labelEn: string;
  items: readonly SettingsSectionMeta[];
}

/**
 * All 17 real settings sections from `overview.ts`, organized into the 3 v73 groups.
 */
export const SETTINGS_SECTIONS: readonly SettingsSectionMeta[] = [
  // Group 1: Team & Capabilities (6)
  {
    id: "agents",
    legacyKey: "Agents",
    message: "agents",
    icon: "context",
    group: "team",
    keywords: ["agents", "智能体", "成员", "avatar", "prompt", "system"],
  },
  {
    id: "models",
    legacyKey: "Model services",
    message: "modelServices",
    icon: "plugins",
    group: "team",
    keywords: [
      "models",
      "providers",
      "模型服务",
      "api key",
      "base url",
      "openai",
      "anthropic",
    ],
  },
  {
    id: "external",
    legacyKey: "External agents",
    message: "externalAgents",
    icon: "terminal",
    group: "team",
    keywords: ["external", "acp", "外部智能体", "claude", "codex", "cli"],
  },
  {
    id: "mcp",
    legacyKey: "MCP servers",
    message: "mcpServers",
    icon: "link",
    group: "team",
    keywords: ["mcp", "servers", "mcp 服务器", "stdio", "http", "sse"],
  },
  {
    id: "plugins",
    legacyKey: "Plugins",
    message: "plugins",
    icon: "plugins",
    group: "team",
    keywords: ["plugins", "market", "composio", "插件", "市场", "proxy"],
  },
  {
    id: "channels",
    legacyKey: "Chat channels",
    message: "chatChannels",
    icon: "chat",
    group: "team",
    keywords: [
      "channels",
      "telegram",
      "discord",
      "weixin",
      "wechat",
      "聊天渠道",
      "bot",
    ],
  },
  // Group 2: Workflow & Devices (6)
  {
    id: "tasks",
    legacyKey: "Tasks",
    message: "tasks",
    icon: "tasks",
    group: "workflow",
    keywords: ["tasks", "draft", "timeout", "任务", "草案", "超时"],
  },
  {
    id: "memory",
    legacyKey: "Memory",
    message: "memory",
    icon: "file",
    group: "workflow",
    keywords: [
      "memory",
      "consolidate",
      "trash",
      "pinned",
      "journal",
      "记忆",
      "整理",
      "回收站",
    ],
  },
  {
    id: "machines",
    legacyKey: "Machines",
    message: "machines",
    icon: "monitor",
    group: "workflow",
    keywords: ["machines", "daemon", "机器", "节点", "配对"],
  },
  {
    id: "runtimes",
    legacyKey: "Runtimes",
    message: "runtimes",
    icon: "terminal",
    group: "workflow",
    keywords: ["runtimes", "运行时", "cli", "probe"],
  },
  {
    id: "network",
    legacyKey: "Network",
    message: "network",
    icon: "sliders",
    group: "workflow",
    keywords: [
      "network",
      "web_search",
      "searxng",
      "search",
      "loopback",
      "private",
      "网络",
      "局域网",
      "搜索",
    ],
  },
  {
    id: "archived",
    legacyKey: "Archived",
    message: "archived",
    icon: "archive",
    group: "workflow",
    keywords: ["archived", "restore", "已归档", "恢复"],
  },
  // Group 3: App & System (5)
  {
    id: "appearance",
    legacyKey: "Appearance",
    message: "appearance",
    icon: "sliders",
    group: "app",
    keywords: [
      "appearance",
      "theme",
      "dark",
      "light",
      "palette",
      "font",
      "uiVersion",
      "colorful",
      "minimalist",
      "icon",
      "外观",
      "主题",
      "配色",
      "界面版本",
      "界面风格",
      "多彩",
      "简约",
      "图标",
      "字体",
    ],
  },
  {
    id: "notifications",
    legacyKey: "Notifications",
    message: "notifications",
    icon: "bell",
    group: "app",
    keywords: [
      "notifications",
      "bell",
      "permissions",
      "macos",
      "通知",
      "提醒",
      "权限",
      "隐私",
    ],
  },
  {
    id: "hosts",
    legacyKey: "Hosts",
    message: "hosts",
    icon: "link",
    group: "app",
    keywords: ["hosts", "connect", "主机", "宿主", "连接"],
  },
  {
    id: "diagnostics",
    legacyKey: "Diagnostics",
    message: "diagnostics",
    icon: "file",
    group: "app",
    keywords: ["diagnostics", "logs", "bundle", "诊断", "日志"],
  },
  {
    id: "updates",
    legacyKey: "Update",
    message: "update",
    icon: "refresh",
    group: "app",
    keywords: ["updates", "version", "release", "更新", "版本"],
  },
];

export const SETTINGS_GROUPS: readonly SettingsGroupMeta[] = [
  {
    id: "team",
    labelZh: "团队与能力",
    labelEn: "Team & Capabilities",
    items: SETTINGS_SECTIONS.filter((item) => item.group === "team"),
  },
  {
    id: "workflow",
    labelZh: "工作流与设备",
    labelEn: "Workflow & Devices",
    items: SETTINGS_SECTIONS.filter((item) => item.group === "workflow"),
  },
  {
    id: "app",
    labelZh: "应用与系统",
    labelEn: "App & System",
    items: SETTINGS_SECTIONS.filter((item) => item.group === "app"),
  },
];

export function findSettingsSection(
  id: SettingsSectionId,
): SettingsSectionMeta {
  return (
    SETTINGS_SECTIONS.find((item) => item.id === id) ??
    SETTINGS_SECTIONS.find((item) => item.id === "appearance")!
  );
}

/**
 * Filter the 3 settings navigation groups by a live search query, matching
 * translated section labels, section ids, and keywords.
 */
export function filterSettingsGroups(
  query: string,
  labelOf: (section: SettingsSectionMeta) => string,
): SettingsGroupMeta[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...SETTINGS_GROUPS];
  return SETTINGS_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      if (item.id.includes(needle)) return true;
      if (labelOf(item).toLowerCase().includes(needle)) return true;
      return item.keywords.some((kw) => kw.toLowerCase().includes(needle));
    }),
  })).filter((group) => group.items.length > 0);
}
