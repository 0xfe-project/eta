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

export type DiagnosticsTabId =
  | "overview"
  | "runs"
  | "logs"
  | "data"
  | "tools"
  | "telemetry";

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
      "feishu",
      "飞书",
      "kook",
      "qq",
      "wecom",
      "企业微信",
      "slack",
      "钉钉",
      "dingtalk",
      "matrix",
      "line",
      "whatsapp",
      "teams",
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
    keywords: [
      "tasks",
      "draft",
      "timeout",
      "wake",
      "budget",
      "checkpoint",
      "任务",
      "草案",
      "超时",
      "唤醒",
      "上限",
    ],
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

export interface SettingsSearchRow {
  id: string;
  sectionId: SettingsSectionId;
  subTab?: DiagnosticsTabId;
  title: { en: string; zh: string };
  description: { en: string; zh: string };
  keywords: readonly string[];
}

export interface SettingsSearchMatch {
  row: SettingsSearchRow;
  score: number;
}

/**
 * Row-level settings search index covering individual controls and subsections
 * across all 17 Settings sections and 6 Diagnostics tabs.
 */
export const SETTINGS_ROW_INDEX: readonly SettingsSearchRow[] = [
  {
    id: "appearance-theme",
    sectionId: "appearance",
    title: { en: "Color Mode", zh: "外观模式" },
    description: {
      en: "Follow system, light, or dark appearance",
      zh: "跟随系统、浅色或深色外观",
    },
    keywords: [
      "theme",
      "dark",
      "light",
      "system",
      "appearance",
      "深色",
      "浅色",
      "主题",
    ],
  },
  {
    id: "appearance-palette",
    sectionId: "appearance",
    title: { en: "Color Palette & Font", zh: "配色主题与字体" },
    description: {
      en: "Default, Catppuccin, Dracula, Nord palettes and interface fonts",
      zh: "默认、Catppuccin、Dracula、Nord 配色方案及界面字体",
    },
    keywords: [
      "palette",
      "color",
      "font",
      "catppuccin",
      "dracula",
      "nord",
      "配色",
      "字体",
    ],
  },
  {
    id: "appearance-ui-version",
    sectionId: "appearance",
    title: { en: "Interface Style", zh: "界面风格" },
    description: {
      en: "Switch between the Colorful and Minimalist interfaces",
      zh: "在多彩与简约界面之间切换",
    },
    keywords: [
      "ui version",
      "colorful",
      "minimalist",
      "next",
      "legacy",
      "interface",
      "界面",
      "多彩",
      "简约",
    ],
  },
  {
    id: "appearance-icons",
    sectionId: "appearance",
    title: { en: "Icon Style", zh: "图标风格" },
    description: {
      en: "Colorful duotone, mono duotone, or monochrome icons",
      zh: "多彩双色、单色双色或纯单色图标",
    },
    keywords: ["icons", "kubai", "duotone", "monochrome", "图标", "双色"],
  },
  {
    id: "appearance-language",
    sectionId: "appearance",
    title: { en: "Language", zh: "语言" },
    description: {
      en: "Follow system or choose English / Chinese display language",
      zh: "跟随系统或手动选择中文 / 英文界面语言",
    },
    keywords: [
      "language",
      "locale",
      "english",
      "chinese",
      "中文",
      "英文",
      "语言",
    ],
  },
  {
    id: "appearance-auto-collapse-long-replies",
    sectionId: "appearance",
    title: { en: "Collapse long replies", zh: "折叠长回复" },
    description: {
      en: "Collapse long completed replies in chat with an Expand / Collapse toggle",
      zh: "在聊天中折叠较长的已完成回复，并提供展开与收起按钮",
    },
    keywords: [
      "expand",
      "collapse",
      "long reply",
      "auto-collapse",
      "展开全文",
      "收起回复",
      "折叠长回复",
    ],
  },
  {
    id: "models-subscriptions",
    sectionId: "models",
    title: { en: "Subscriptions & Connectors", zh: "订阅与连接器" },
    description: {
      en: "Sign in with OAuth device-code / gateway accounts and view usage quotas",
      zh: "使用 OAuth 设备码或网关账号登录并查看配额用量",
    },
    keywords: [
      "oauth",
      "device code",
      "subscription",
      "quota",
      "codex",
      "grok",
      "login",
      "订阅",
      "登录",
      "配额",
    ],
  },
  {
    id: "models-providers",
    sectionId: "models",
    title: { en: "API Providers & Discovery", zh: "API 服务商与自动发现" },
    description: {
      en: "Add API keys, auto-discover provider models, and connect local Ollama / LM Studio",
      zh: "配置 API 密钥、自动发现模型列表及本地 Ollama / LM Studio",
    },
    keywords: [
      "provider",
      "discover",
      "api key",
      "ollama",
      "lm studio",
      "openrouter",
      "openai",
      "anthropic",
      "模型",
      "发现",
    ],
  },
  {
    id: "agents-list",
    sectionId: "agents",
    title: { en: "Agents & Personas", zh: "智能体与人格配置" },
    description: {
      en: "Create agents, default models, tools, and system instructions",
      zh: "新建智能体、默认模型、工具权限和系统指令",
    },
    keywords: [
      "agent",
      "persona",
      "instructions",
      "thinking",
      "智能体",
      "指令",
    ],
  },
  {
    id: "external-agents",
    sectionId: "external",
    title: { en: "External Agents (ACP)", zh: "外部智能体 (ACP)" },
    description: {
      en: "Configure external CLI agents such as Claude Code and Codex",
      zh: "配置 Claude Code、Codex 等外部 CLI 智能体",
    },
    keywords: ["acp", "external", "claude code", "cli", "外部智能体"],
  },
  {
    id: "mcp-servers",
    sectionId: "mcp",
    title: { en: "Configured MCP Servers", zh: "已配置的 MCP 服务器" },
    description: {
      en: "Manage global ~/.eta/mcp.json and project .mcp.json servers",
      zh: "管理全局 ~/.eta/mcp.json 或项目级 .mcp.json 中的服务器",
    },
    keywords: ["mcp", "stdio", "http", "sse", "mcp.json", "服务器"],
  },
  {
    id: "mcp-oauth",
    sectionId: "mcp",
    title: {
      en: "MCP OAuth Sign-In & Connections",
      zh: "MCP OAuth 登录与运行连接",
    },
    description: {
      en: "Sign in, sign out, inspect auth badges, and reload active MCP servers",
      zh: "执行 OAuth 登录、退出、查看登录状态徽章并重新连接服务器",
    },
    keywords: [
      "mcp",
      "oauth",
      "login",
      "sign in",
      "reconnect",
      "reload",
      "token",
      "auth",
      "登录",
      "重连",
    ],
  },
  {
    id: "plugins-list",
    sectionId: "plugins",
    title: { en: "Installed Plugins", zh: "已安装插件" },
    description: {
      en: "Enable, configure, or inspect mounted Eta plugins and fields",
      zh: "启用、配置或查看已加载的插件与参数",
    },
    keywords: ["plugin", "extension", "enable", "插件", "扩展"],
  },
  {
    id: "channels-list",
    sectionId: "channels",
    title: { en: "Messaging Channels", zh: "即时通讯频道" },
    description: {
      en: "Configure Telegram, WeChat, Discord, Feishu, KOOK, QQ, WeCom and Slack bots",
      zh: "配置Telegram、微信、Discord、飞书、KOOK、QQ、企业微信和 Slack 机器人",
    },
    keywords: [
      "channel",
      "feishu",
      "kook",
      "qq",
      "wecom",
      "企业微信",
      "slack",
      "钉钉",
      "dingtalk",
      "matrix",
      "line",
      "whatsapp",
      "teams",
      "telegram",
      "wechat",
      "discord",
      "bot",
      "频道",
      "飞书",
      "机器人",
    ],
  },
  {
    id: "tasks-board",
    sectionId: "tasks",
    title: { en: "Task Board & Automation", zh: "任务看板与自动化" },
    description: {
      en: "Max active runs, draft review timeout, and archive retention",
      zh: "最大并发运行数、草案超时动作和归档天数",
    },
    keywords: [
      "task",
      "concurrency",
      "draft",
      "archive",
      "任务",
      "并发",
      "归档",
    ],
  },
  {
    id: "tasks-wake-budget",
    sectionId: "tasks",
    title: { en: "Maximum Automatic Wake-ups", zh: "最大自动唤醒次数" },
    description: {
      en: "Hard ceiling before automatic wakes stop until you write again",
      zh: "自动唤醒硬上限，达到后需你发言重置",
    },
    keywords: [
      "wake",
      "budget",
      "checkpoint",
      "captain",
      "limit",
      "唤醒",
      "预算",
      "检查点",
      "上限",
    ],
  },
  {
    id: "memory-governance",
    sectionId: "memory",
    title: { en: "Memory Governance & Dream", zh: "记忆治理与后台整理" },
    description: {
      en: "Auto consolidation, dream interval, and minimum session thresholds",
      zh: "自动整理开关、梳理间隔与最少会话数限制",
    },
    keywords: ["memory", "dream", "consolidate", "记忆", "整理"],
  },
  {
    id: "machines-phone-qr",
    sectionId: "machines",
    title: { en: "Connect Phone (QR Pairing)", zh: "连接手机（扫码配对）" },
    description: {
      en: "Generate QR code and pairing link with route selection",
      zh: "选择主机地址生成手机扫码配对二维码和连接链接",
    },
    keywords: [
      "phone",
      "qr",
      "mobile",
      "pair",
      "link",
      "手机",
      "扫码",
      "二维码",
    ],
  },
  {
    id: "machines-tailscale",
    sectionId: "machines",
    title: {
      en: "Tailscale HTTPS Remote Access",
      zh: "Tailscale HTTPS 远程访问",
    },
    description: {
      en: "Expose host over HTTPS through Tailscale Serve with port fallback",
      zh: "通过 Tailscale Serve 开启加密 HTTPS 远程访问",
    },
    keywords: ["tailscale", "https", "serve", "remote", "vpn", "远程访问"],
  },
  {
    id: "machines-lan",
    sectionId: "machines",
    title: { en: "LAN Access", zh: "局域网访问" },
    description: {
      en: "Let phones and computers on the same network connect to this host",
      zh: "让同一网络里的手机和电脑连接这台主机",
    },
    keywords: ["lan", "network", "wifi", "local", "局域网", "内网", "连接"],
  },
  {
    id: "machines-access-token",
    sectionId: "machines",
    title: { en: "Access Token", zh: "访问令牌" },
    description: {
      en: "Show, copy or regenerate the token other devices connect with",
      zh: "查看、复制或重新生成其他设备连接用的令牌",
    },
    keywords: ["token", "access", "password", "regenerate", "令牌", "密钥"],
  },
  {
    id: "machines-nodes",
    sectionId: "machines",
    title: {
      en: "Worker Machines, Pending Approval & SSH",
      zh: "工作机器、待批准节点与 SSH 部署",
    },
    description: {
      en: "Approve pending nodes, deploy daemons via SSH, and upgrade remote workers",
      zh: "审批待确认机器、通过 SSH 安装或升级远程守护进程",
    },
    keywords: [
      "machine",
      "ssh",
      "deploy",
      "pending",
      "approve",
      "fingerprint",
      "upgrade",
      "daemon",
      "机器",
      "批准",
      "部署",
      "升级",
    ],
  },
  {
    id: "runtimes-list",
    sectionId: "runtimes",
    title: { en: "Agent Runtimes", zh: "Agent 运行方式" },
    description: {
      en: "Local runtime binaries, container engines, and sandbox availability",
      zh: "本地运行时、容器环境与沙箱可用性状态",
    },
    keywords: ["runtime", "sandbox", "docker", "container", "运行方式", "沙箱"],
  },
  {
    id: "network-web-search",
    sectionId: "network",
    title: { en: "Web Search Engine", zh: "网络搜索提供商" },
    description: {
      en: "Configure Perplexity, Exa, Tavily, Brave, or Serper web search",
      zh: "配置搜索引擎模式及 API 密钥",
    },
    keywords: [
      "search",
      "web",
      "tavily",
      "deepseek",
      "keenable",
      "exa",
      "brave",
      "perplexity",
      "搜索",
    ],
  },
  {
    id: "network-private-network",
    sectionId: "network",
    title: {
      en: "Private Network Allowlist & Proxy",
      zh: "内网允许列表与代理",
    },
    description: {
      en: "Allow loopback / CIDR private endpoints for local models and HTTP proxy",
      zh: "配置本地回环/内网 CIDR 放行名单及网络代理",
    },
    keywords: [
      "loopback",
      "cidr",
      "private",
      "proxy",
      "allowlist",
      "ssrf",
      "内网",
      "代理",
      "回环",
    ],
  },
  {
    id: "archived-list",
    sectionId: "archived",
    title: { en: "Archived Conversations & Tasks", zh: "已归档对话与任务" },
    description: {
      en: "Restore or permanently delete archived chats and tasks",
      zh: "恢复或永久删除已归档的对话与任务",
    },
    keywords: ["archive", "restore", "conversations", "归档", "恢复"],
  },
  {
    id: "notifications-system",
    sectionId: "notifications",
    title: { en: "System Notifications & Permissions", zh: "系统通知与权限" },
    description: {
      en: "Manage desktop notification alerts and OS permission checks",
      zh: "管理桌面通知提醒及系统权限授权状态",
    },
    keywords: ["notification", "alert", "permission", "sound", "通知", "权限"],
  },
  {
    id: "hosts-list",
    sectionId: "hosts",
    title: { en: "Saved Hosts", zh: "已保存主机列表" },
    description: {
      en: "Add, switch between, or remove remote Eta hosts",
      zh: "添加、切换或移除远程 Eta 主机连接",
    },
    keywords: ["host", "connect", "server", "url", "主机", "连接"],
  },
  {
    id: "diagnostics-overview",
    sectionId: "diagnostics",
    subTab: "overview",
    title: { en: "Diagnostics Overview & Problems", zh: "诊断概览与问题汇总" },
    description: {
      en: "Host uptime, health warnings, grouped errors, and failed runs",
      zh: "查看主机运行时间、健康警告、聚合错误与近期失败运行",
    },
    keywords: [
      "diagnostics",
      "overview",
      "problems",
      "health",
      "errors",
      "概览",
      "问题",
      "诊断",
    ],
  },
  {
    id: "diagnostics-runs",
    sectionId: "diagnostics",
    subTab: "runs",
    title: {
      en: "Run Traces & Waterfall Timeline",
      zh: "运行记录与调用瀑布图",
    },
    description: {
      en: "Inspect agent run spans, model/tool durations, and tokens",
      zh: "查看运行耗时瀑布图、模型/工具 Span 与 Token 统计",
    },
    keywords: [
      "runs",
      "trace",
      "waterfall",
      "span",
      "latency",
      "运行记录",
      "瀑布图",
      "耗时",
    ],
  },
  {
    id: "diagnostics-logs",
    sectionId: "diagnostics",
    subTab: "logs",
    title: { en: "Live Host Logs", zh: "实时宿主日志" },
    description: {
      en: "Search logs by level, source, time range, or trace ID",
      zh: "按级别、来源、时间窗口或 Trace ID 检索并展开日志 JSON",
    },
    keywords: ["logs", "debug", "filter", "json", "日志", "检索"],
  },
  {
    id: "diagnostics-data",
    sectionId: "diagnostics",
    subTab: "data",
    title: {
      en: "Database Integrity & Locations",
      zh: "数据库完整性与数据目录",
    },
    description: {
      en: "Run SQLite quick check, inspect storage paths and space usage",
      zh: "运行数据库完整性检查、查看目录位置与空间占用",
    },
    keywords: [
      "database",
      "sqlite",
      "check",
      "locations",
      "space",
      "worktrees",
      "数据库",
      "空间",
    ],
  },
  {
    id: "data-backups",
    sectionId: "diagnostics",
    subTab: "data",
    title: { en: "Database Backups & Retention", zh: "数据库备份与保留策略" },
    description: {
      en: "Create manual backups, restore snapshots, and configure daily copy folder",
      zh: "立即备份、从快照恢复并配置每日自动备份及异盘复制目录",
    },
    keywords: [
      "backup",
      "restore",
      "daily",
      "retention",
      "copyTo",
      "snapshot",
      "备份",
      "恢复",
      "快照",
    ],
  },
  {
    id: "data-reset",
    sectionId: "diagnostics",
    subTab: "data",
    title: { en: "Reset & Factory Reset", zh: "数据重置与恢复出厂" },
    description: {
      en: "Archive current workspace state, reset data, or rotate host token",
      zh: "归档并重置对话/智能体数据或更换主机令牌恢复出厂设置",
    },
    keywords: ["reset", "factory", "wipe", "clean", "重置", "恢复出厂"],
  },
  {
    id: "diagnostics-element-picker",
    sectionId: "diagnostics",
    subTab: "tools",
    title: { en: "Element Picker Inspector", zh: "UI 圈选检查器" },
    description: {
      en: "Inspect component names and source paths directly in the UI",
      zh: "悬停快捷键圈选复制 UI 组件名和源码文件路径",
    },
    keywords: ["element", "picker", "inspector", "source", "圈选", "调试"],
  },
  {
    id: "diagnostics-tools",
    sectionId: "diagnostics",
    subTab: "tools",
    title: { en: "Clear Logs & Export Bundle", zh: "清理日志与导出诊断包" },
    description: {
      en: "Clear diagnostic history or build redacted support bundles",
      zh: "清空日志运行记录或按范围与脱敏规则导出诊断包",
    },
    keywords: [
      "bundle",
      "clear",
      "export",
      "redaction",
      "诊断包",
      "清空",
      "导出",
    ],
  },
  {
    id: "diagnostics-telemetry",
    sectionId: "diagnostics",
    subTab: "telemetry",
    title: { en: "OpenTelemetry Export (OTLP)", zh: "OpenTelemetry 遥测导出" },
    description: {
      en: "Configure OTLP endpoint, custom headers, and test collector export",
      zh: "配置 OTLP 收集器地址、自定义请求头并发送连接测试",
    },
    keywords: [
      "opentelemetry",
      "otel",
      "otlp",
      "endpoint",
      "telemetry",
      "collector",
      "headers",
      "遥测",
      "收集器",
    ],
  },
  {
    id: "updates-version",
    sectionId: "updates",
    title: { en: "Version & Updates", zh: "版本与更新检查" },
    description: {
      en: "Current client/host versions, update channel, and release checks",
      zh: "查看客户端与主机版本并检查或安装更新",
    },
    keywords: ["update", "version", "release", "upgrade", "更新", "版本"],
  },
];

/**
 * Search individual settings rows and subsections across both English and Chinese metadata.
 */
export function searchSettingsRows(
  query: string,
  lang: "en" | "zh",
): SettingsSearchMatch[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const matches: SettingsSearchMatch[] = [];
  for (const row of SETTINGS_ROW_INDEX) {
    const titleActive = row.title[lang].toLowerCase();
    const titleOther = row.title[lang === "zh" ? "en" : "zh"].toLowerCase();
    const descActive = row.description[lang].toLowerCase();
    const descOther =
      row.description[lang === "zh" ? "en" : "zh"].toLowerCase();
    const kwText = row.keywords.join(" ").toLowerCase();
    const haystack = `${titleActive} ${titleOther} ${descActive} ${descOther} ${kwText} ${row.sectionId} ${row.subTab ?? ""}`;

    if (!tokens.every((tok) => haystack.includes(tok))) continue;

    let score = 0;
    for (const tok of tokens) {
      if (titleActive.startsWith(tok) || titleOther.startsWith(tok)) {
        score += 100;
      } else if (titleActive.includes(tok) || titleOther.includes(tok)) {
        score += 70;
      } else if (descActive.includes(tok) || descOther.includes(tok)) {
        score += 40;
      } else {
        score += 25;
      }
    }
    matches.push({ row, score });
  }

  return matches.sort((a, b) => b.score - a.score);
}
