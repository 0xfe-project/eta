import type {
  ComposioAuth,
  ComposioToolkit,
  FieldIssue,
  MarketCatalog,
  MarketEntry,
  PluginAgentLevel,
  PluginFieldView,
  PluginResults,
  PluginServerView,
  PluginTestResult,
  PluginValue,
  PluginView,
} from "@eta/client-contracts";
import type { useHost } from "../services/host";
import { COMPOSIO_NO_MANAGED_LOGIN } from "@eta/client-contracts";
import { formatLocale, uiText } from "../i18n";

type Host = ReturnType<typeof useHost>;

/** Muted fills the initial sits on. */
// design-value: a plugin's identity colour, like a logo: hashed from its name and the same in both themes, not a UI colour of the palette
const AVATAR_FILLS = [
  "#5B6EAE",
  "#3F8F8B",
  "#9A5B8F",
  "#B0663F",
  "#5E8C4A",
  "#8A6FB0",
  "#B05A6A",
  "#4F7FA3",
];

/** The letter an avatar shows: the first character of the name, upper case; "?" for an empty name. */
export const avatarInitial = (name: string): string => {
  const first = [...name.trim()][0];
  return first === undefined ? "?" : first.toUpperCase();
};

/** One fill per first letter: "firecrawl" and "figma" share it, whatever the case. */
export const avatarFill = (name: string): string => {
  let h = 0;
  for (const ch of avatarInitial(name)) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return AVATAR_FILLS[h % AVATAR_FILLS.length]!;
};

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};

/** The text colour with the better contrast on a fill. */
// design-value: black or white on an identity fill above, whichever reads; the same in both themes
export const avatarInk = (fill: string): string =>
  luminance(fill) > 0.179 ? "#000000" : "#FFFFFF";

function fieldIssueText(
  field: Pick<PluginFieldView, "type">,
  issue: FieldIssue,
): string {
  switch (issue.code) {
    case "required":
      return uiText("pluginFieldRequired");
    case "type":
      return field.type === "number"
        ? uiText("pluginNumberRequired")
        : uiText("pluginFieldInvalidType");
    case "pattern":
      return uiText("pluginFieldPattern");
    case "minLength":
      return uiText("pluginFieldMinLength", {
        limit: String(issue.limit ?? ""),
      });
    case "maxLength":
      return uiText("pluginFieldMaxLength", {
        limit: String(issue.limit ?? ""),
      });
    case "int":
      return uiText("pluginWholeNumberRequired");
    case "min":
      return uiText("pluginBelowMinimum", { value: issue.limit ?? "" });
    case "max":
      return uiText("pluginAboveMaximum", { value: issue.limit ?? "" });
    case "option":
      return uiText("pluginFieldInvalidOption");
    case "minItems":
      return uiText("pluginFieldMinItems", {
        limit: String(issue.limit ?? ""),
      });
    case "maxItems":
      return uiText("pluginFieldMaxItems", {
        limit: String(issue.limit ?? ""),
      });
  }
}

export interface PluginWarning {
  text: string;
  blocking: boolean;
  /** The line about agents that enabled the plugin, quieter than the problem it follows. */
  agents?: boolean;
}

/** Blocking lines keep the plugin from being used; the rest are advisory. */
export function pluginWarnings(item: PluginView): PluginWarning[] {
  const agents = item.agents.map((agent) => agent.name).join(", ");
  const skipped =
    item.state === "needs_config" && agents
      ? uiText("pluginSkipped", { agents })
      : "";
  const blocking = [
    ...(item.problem ? [item.problem] : []),
    ...item.fields.flatMap((field) => {
      if (field.issue) {
        if (field.issue.code === "required")
          return [uiText("pluginRequiredMissing", { title: field.title })];
        return [
          uiText("pluginFieldWarning", {
            title: field.title,
            reason: fieldIssueText(field, field.issue),
          }),
        ];
      }
      if (field.required && !field.set && field.default === undefined)
        return [uiText("pluginRequiredMissing", { title: field.title })];
      return [];
    }),
    ...item.servers.flatMap((server) =>
      (server.missingEnv ?? []).map((name) =>
        uiText("pluginEnvMissing", { server: server.name, name }),
      ),
    ),
    ...(skipped ? [skipped] : []),
  ];
  const advisory = [
    ...item.machines.flatMap((machine) =>
      machine.checked && machine.missing.length
        ? [
            uiText("pluginMachineMissing", {
              machine: machine.name,
              commands: machine.missing.join(", "),
            }),
          ]
        : [],
    ),
    ...item.reports,
    ...item.servers.flatMap((server) =>
      server.problem ? [server.problem] : [],
    ),
  ];
  const seen = new Set<string>();
  return [
    ...blocking.map((text) => ({
      text,
      blocking: true,
      agents: text === skipped,
    })),
    ...advisory.map((text) => ({ text, blocking: false })),
  ].filter((warning) => !seen.has(warning.text) && seen.add(warning.text));
}

export function pluginSourceExcerpt(source: PluginView["source"]): {
  label: string;
  clipboard: string;
} {
  if (source.kind === "local")
    return { label: source.path, clipboard: source.path };
  let repository = source.repo;
  try {
    const url = new URL(repository);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    repository = url.href;
  } catch {}
  const path = source.path && source.path !== "." ? ` / ${source.path}` : "";
  const rev = source.sha ? source.sha.slice(0, 12) : source.rev;
  const label = repository.replace(/^https?:\/\//, "").replace(/\.git$/, "");
  return {
    label: `${label}${path}${rev ? ` @ ${rev}` : ""}`,
    clipboard: repository,
  };
}

type InstalledPluginStateTone = "red" | "warning" | "green" | "muted";

export interface InstalledPluginStateMeta {
  group: "attention" | "active" | "disabled";
  label: string;
  reason: string;
  tone: InstalledPluginStateTone;
}

/** Pure state classification for the Next UI Installed plugins 2-column list and status banner. */
export function installedPluginStateMeta(
  item: PluginView,
): InstalledPluginStateMeta {
  const isZh = formatLocale().startsWith("zh");
  const missingEnv = item.servers.flatMap((s) => s.missingEnv ?? []);
  const missingFields = item.fields.filter(
    (f) => f.required && !f.set && f.value === null && f.default === undefined,
  );

  if (item.problem) {
    return {
      group: "attention",
      label: isZh ? "无法加载" : "Failed",
      reason: item.problem,
      tone: "red",
    };
  }
  if (item.state === "needs_config" || missingEnv.length > 0) {
    const firstMissing =
      missingFields[0]?.title ?? missingEnv[0] ?? uiText("needsConfiguring");
    const reason =
      missingFields.length > 0 || missingEnv.length > 0
        ? isZh
          ? `缺少 ${firstMissing}`
          : `Missing ${firstMissing}`
        : uiText("needsConfiguring");
    return {
      group: "attention",
      label: isZh ? "需配置" : "Needs config",
      reason,
      tone: "warning",
    };
  }
  if (!item.enabled) {
    return {
      group: "disabled",
      label: isZh ? "已停用" : "Disabled",
      reason: uiText("pluginOffForAll"),
      tone: "muted",
    };
  }
  const summary = uiText("skillsMcpServers", {
    length: item.skills.length,
    value2: item.servers.length,
  });
  return {
    group: "active",
    label: isZh ? "已启用" : "Active",
    reason: summary,
    tone: "green",
  };
}

export interface InstalledPluginGroup {
  key: "attention" | "active" | "disabled";
  label: string;
  items: PluginView[];
}

export function groupInstalledPlugins(
  items: readonly PluginView[],
  query: string,
): InstalledPluginGroup[] {
  const isZh = formatLocale().startsWith("zh");
  const q = query.trim().toLowerCase();
  const filtered = q
    ? items.filter((item) => {
        const hay = [
          item.name,
          item.description,
          ...item.skills.map((s) => s.name),
          ...item.servers.map((s) => s.name),
        ]
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      })
    : [...items];

  const attention: PluginView[] = [];
  const active: PluginView[] = [];
  const disabled: PluginView[] = [];

  for (const item of filtered) {
    const meta = installedPluginStateMeta(item);
    if (meta.group === "attention") attention.push(item);
    else if (meta.group === "active") active.push(item);
    else disabled.push(item);
  }

  const groups: InstalledPluginGroup[] = [];
  if (attention.length > 0) {
    groups.push({
      key: "attention",
      label: isZh ? "需处理" : "Needs attention",
      items: attention,
    });
  }
  if (active.length > 0) {
    groups.push({
      key: "active",
      label: isZh ? "运行中" : "Running",
      items: active,
    });
  }
  if (disabled.length > 0) {
    groups.push({
      key: "disabled",
      label: isZh ? "已停用" : "Disabled",
      items: disabled,
    });
  }
  return groups;
}

/** What a search looks through, lower-cased once per item, not on every key. */
const haystacks = new WeakMap<object, string>();
function marketHaystack(item: object, parts: () => string[]): string {
  let text = haystacks.get(item);
  if (text === undefined) {
    text = parts().join(" ").toLowerCase();
    haystacks.set(item, text);
  }
  return text;
}

const marketEntryKey = (item: MarketEntry) => `${item.source}\n${item.name}`;

const composioToolkitKey = (item: ComposioToolkit) => `composio\n${item.slug}`;

export function composioAuthLabel(auth: ComposioAuth): string {
  return auth === "api_key"
    ? uiText("composioAuthApiKey")
    : auth === "oauth"
      ? uiText("composioAuthOauth")
      : auth === "none"
        ? uiText("composioAuthNone")
        : uiText("composioAuthUnknown");
}

export function composioAuthHelp(auth: ComposioAuth): string {
  return auth === "api_key"
    ? uiText("composioAuthApiKeyHelp")
    : auth === "oauth"
      ? uiText("composioAuthOauthHelp")
      : auth === "none"
        ? uiText("composioAuthNoneHelp")
        : uiText("composioAuthUnknownHelp");
}

export function messageOfError(error: unknown): string {
  return error instanceof Error && error.message !== ""
    ? error.message
    : String(error);
}

/** Collect unique market source names for the filter tabs. */
export function collectMarketSourceNames(
  catalog: MarketCatalog | undefined,
): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const src of catalog?.sources ?? []) {
    const label = src.source.name || src.source.url;
    if (
      label &&
      !seen.has(label) &&
      ((src.entries?.length ?? 0) > 0 || (src.toolkits?.length ?? 0) > 0)
    ) {
      seen.add(label);
      names.push(label);
    }
  }
  return names;
}

/** Oldest updatedAt timestamp among loaded sources in a market catalog. */
export function oldestCatalogUpdate(
  catalog: MarketCatalog | undefined,
): string | undefined {
  const times = (catalog?.sources ?? []).flatMap((item) =>
    item.entries !== null && item.updatedAt != null ? [item.updatedAt] : [],
  );
  if (times.length === 0) return undefined;
  return new Date(Math.min(...times)).toLocaleString(formatLocale());
}

/**
 * Starts a sign-in for one toolkit on Composio and opens its page in the browser.
 */
export async function linkAndOpenComposio(
  host: Host,
  open: (url: string) => Promise<unknown>,
  slug: string,
): Promise<void> {
  const link = await host
    .call<PluginResults["composioLink"]>("plugins", "composioLink", { slug })
    .catch((error: unknown) => {
      throw error instanceof Error &&
        error.message.startsWith(COMPOSIO_NO_MANAGED_LOGIN)
        ? new Error(uiText("composioNoManagedLogin"))
        : error;
    });
  await open(link.redirectUrl);
}

// ---------------------------------------------------------------------------
// Header & Env Helpers (shared between Legacy and Next UI)
// ---------------------------------------------------------------------------

/** Names whose value is a credential: the "secret" toggle starts on for these. */
const SECRET_NAME = /authorization|key|token|secret|auth|cookie|password/i;
export const looksSecret = (name: string): boolean => SECRET_NAME.test(name);

export const secretLabel = (name: string): string =>
  name.trim() === ""
    ? uiText("headerSecret")
    : uiText("headerSecretFor", { name: name.trim() });

export const plainOkLabel = (name: string): string =>
  name.trim() === ""
    ? uiText("headerPlainOk")
    : uiText("headerPlainOkFor", { name: name.trim() });

export const hasHeader = (names: readonly string[], name: string): boolean =>
  names.some((one) => one.toLowerCase() === name.toLowerCase());

export const defaultHeaderRow = () => ({
  name: "Authorization",
  value: "",
  secret: true,
  bearer: true,
});

export const customHeaderRow = () => ({
  name: "",
  value: "",
  secret: false,
  bearer: false,
});

export const headerValue = (value: string, bearer: boolean): string | null =>
  value === "" ? null : bearer ? `Bearer ${value}` : value;

export const incompleteHeaderOrEnvRow = (row: {
  name: string;
  value: string;
  saved: boolean;
}): boolean => row.name.trim() === "" || (row.value === "" && !row.saved);

// ---------------------------------------------------------------------------
// Plugin Config Field Validation & Payload Helpers
// ---------------------------------------------------------------------------

const pluginConfigCopy = {
  fields: [
    "Fill in the fields this plugin declares. These values go to its MCP servers.",
    "填写插件声明的字段。这些值会提供给插件的 MCP 服务器。",
  ],
  required: ["Required", "必填"],
  optional: ["(optional)", "（选填）"],
  access: ["Agent access", "智能体访问权限"],
  none: ["None (plugin process only)", "无（仅插件进程）"],
  read: ["Read", "读取"],
  file: ["File", "文件"],
  value: ["Value", "值"],
  encrypted: [
    "The configuration is stored encrypted on the host, and secrets are not shown again.",
    "配置在主机上加密保存，密钥不会再次显示。",
  ],
  missing: [
    "Something required is missing: it will still need configuring.",
    "仍有必填项缺失，插件还需要配置。",
  ],
  blank: ["Select a value", "请选择"],
} as const;

export function pluginConfigText(key: keyof typeof pluginConfigCopy): string {
  return pluginConfigCopy[key][formatLocale().startsWith("zh") ? 1 : 0];
}

export function effectiveFieldValue(
  field: PluginFieldView,
  drafts: Record<string, PluginValue | null>,
): PluginValue | null {
  if (Object.hasOwn(drafts, field.name)) return drafts[field.name] ?? null;
  return field.value ?? field.default ?? null;
}

export function validateNumericFieldInput(
  field: PluginFieldView,
  rawInput: string | undefined,
): string {
  if (field.type !== "number" || rawInput === undefined) return "";
  const trimmed = rawInput.trim();
  if (!trimmed) return field.required ? uiText("pluginFieldRequired") : "";
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return uiText("pluginNumberRequired");
  if (field.int && !Number.isInteger(value))
    return uiText("pluginWholeNumberRequired");
  if (field.min !== undefined && value < field.min)
    return uiText("pluginBelowMinimum", { value: field.min });
  if (field.max !== undefined && value > field.max)
    return uiText("pluginAboveMaximum", { value: field.max });
  return "";
}

function unsavedRequiredBooleanFields(
  fields: readonly PluginFieldView[],
  drafts: Record<string, PluginValue | null>,
): PluginFieldView[] {
  return fields.filter(
    (field) =>
      field.type === "boolean" &&
      field.required &&
      !field.set &&
      field.value === null &&
      field.default === undefined &&
      !Object.hasOwn(drafts, field.name),
  );
}

export function missingPluginEnvs(
  item: PluginView,
): { server: string; name: string; key: string }[] {
  return item.servers.flatMap((server) =>
    (server.missingEnv ?? []).map((name) => ({
      server: server.name,
      name,
      key: `${server.name}\n${name}`,
    })),
  );
}

export function buildConfigurePayload(
  fields: readonly PluginFieldView[],
  drafts: Record<string, PluginValue | null>,
  numberInputs: Record<string, string>,
): Record<string, PluginValue | null> {
  const payload: Record<string, PluginValue | null> = { ...drafts };
  for (const [key, raw] of Object.entries(numberInputs)) {
    payload[key] = raw.trim() ? Number(raw.trim()) : null;
  }
  for (const field of unsavedRequiredBooleanFields(fields, drafts)) {
    payload[field.name] = false;
  }
  return payload;
}

export function hasPendingConfigChanges(
  fields: readonly PluginFieldView[],
  drafts: Record<string, PluginValue | null>,
  numberInputs: Record<string, string>,
): boolean {
  return (
    Object.keys(drafts).length > 0 ||
    Object.keys(numberInputs).length > 0 ||
    unsavedRequiredBooleanFields(fields, drafts).length > 0
  );
}

export function resolveFieldError(
  field: PluginFieldView,
  drafts: Record<string, PluginValue | null>,
  numberInputs: Record<string, string>,
  submittedIssues: readonly FieldIssue[],
): string {
  const numeric = Object.hasOwn(numberInputs, field.name)
    ? validateNumericFieldInput(field, numberInputs[field.name])
    : "";
  if (numeric) return numeric;
  const submitted = submittedIssues.find((issue) => issue.field === field.name);
  if (submitted) return fieldIssueText(field, submitted);
  if (
    field.issue &&
    !Object.hasOwn(drafts, field.name) &&
    !Object.hasOwn(numberInputs, field.name)
  ) {
    return fieldIssueText(field, field.issue);
  }
  return "";
}

// ---------------------------------------------------------------------------
// MCP Server Inspection & Test Helpers
// ---------------------------------------------------------------------------

const REQUEST_MADE = new Set<PluginTestResult["status"]>([
  "ok",
  "needs_login",
  "failed",
]);

export const testResultHasTiming = (result: PluginTestResult): boolean =>
  REQUEST_MADE.has(result.status);

export function testResultLabel(result: PluginTestResult): string {
  if (result.status === "ok") return uiText("testOk");
  if (result.status === "needs_login") return uiText("testNeedsLogin");
  if (result.status === "needs_setup") return uiText("serverNeedsSetup");
  if (result.status === "off") return uiText("testOff");
  return uiText("testFailed");
}

export function serverNeedsLogin(
  server: PluginServerView,
  testResult?: PluginTestResult,
): boolean {
  return (
    server.login === "needs_login" ||
    server.login === "expired" ||
    testResult?.status === "needs_login"
  );
}

const COMMIT_HASH_RE = /[0-9a-f]{40}/g;

export function formatServerIdentity(
  name: string | null,
  version: string | null,
): { text: string; full: string } {
  const full = [name, version].filter(Boolean).join(" ");
  let rest = version ?? "";
  if (name) {
    for (const lead of [`${name}/`, `${name} `, `${name}@`]) {
      if (rest.startsWith(lead)) rest = rest.slice(lead.length);
    }
  }
  rest = rest.replace(COMMIT_HASH_RE, (hash) => hash.slice(0, 7));
  return { text: [name, rest].filter(Boolean).join(" "), full };
}

export function serverStatusBadge(
  item: PluginView,
  server: PluginServerView,
  testResult?: PluginTestResult,
  testedAt?: number,
): { text: string; tone: "ink" | "red" | "muted" | "green" | "warningInk" } {
  const time = new Date(testedAt ?? 0).toLocaleTimeString();
  if (item.state === "needs_config" || server.problem) {
    return { text: uiText("serverNeedsSetup"), tone: "warningInk" };
  }
  if (
    server.cursorServer === true &&
    server.cursorSignedIn !== true &&
    server.login !== "signed_in"
  ) {
    return { text: uiText("cursorNeedsLogin"), tone: "warningInk" };
  }
  if (server.login === "expired") {
    return { text: uiText("serverExpired"), tone: "red" };
  }
  if (
    server.login === "signed_in" &&
    testResult?.requiredHeader !== undefined
  ) {
    return {
      text: uiText("serverSavedNotAccepted", {
        header: testResult.requiredHeader,
      }),
      tone: "warningInk",
    };
  }
  if (server.login === "signed_in") {
    return { text: uiText("serverSignedIn"), tone: "green" };
  }
  if (serverNeedsLogin(server, testResult)) {
    return { text: uiText("serverNeedsLogin"), tone: "warningInk" };
  }
  if (testResult?.status === "ok") {
    return { text: uiText("lastTestOk", { time }), tone: "green" };
  }
  if (testResult !== undefined && testResult.status !== "off") {
    return { text: uiText("lastTestFailed", { time }), tone: "red" };
  }
  return { text: uiText("serverNotChecked"), tone: "muted" };
}

// ---------------------------------------------------------------------------
// Market Catalog, Shelf Filtering & Composio Helpers
// ---------------------------------------------------------------------------

export type MarketShelfItem =
  | { kind: "composio"; key: string; toolkit: ComposioToolkit }
  | { kind: "git"; key: string; entry: MarketEntry };

export function buildMarketShelfItems(
  catalog: MarketCatalog | undefined,
): MarketShelfItem[] {
  const sources = catalog?.sources ?? [];
  const items: MarketShelfItem[] = [];
  for (const src of sources) {
    for (const tk of src.toolkits ?? []) {
      items.push({
        kind: "composio",
        key: composioToolkitKey(tk),
        toolkit: tk,
      });
    }
    for (const entry of src.entries ?? []) {
      items.push({
        kind: "git",
        key: marketEntryKey(entry),
        entry,
      });
    }
  }
  return items;
}

export type MarketStatusFilter = "all" | "installed" | "attention";

export interface FilterMarketShelfOptions {
  statusFilter?: MarketStatusFilter;
  categoryFilter?: string;
  installedPlugins?: readonly PluginView[];
  composioConnected?: readonly string[];
  composioAdded?: readonly string[];
}

export function collectMarketCategories(
  catalog: MarketCatalog | undefined,
): string[] {
  const seen = new Set<string>();
  for (const src of catalog?.sources ?? []) {
    for (const tk of src.toolkits ?? []) {
      for (const cat of tk.categories ?? []) {
        const trimmed = cat.trim();
        if (trimmed) seen.add(trimmed);
      }
    }
  }
  return [...seen].sort((a, b) => a.localeCompare(b));
}

export function filterMarketShelfItems(
  items: readonly MarketShelfItem[],
  sourceFilter: string,
  query: string,
  options?: FilterMarketShelfOptions,
): MarketShelfItem[] {
  const q = query.trim().toLowerCase();
  const statusFilter = options?.statusFilter ?? "all";
  const categoryFilter = options?.categoryFilter ?? "__all__";
  const pluginByName = new Map(
    (options?.installedPlugins ?? []).map((p) => [p.name, p]),
  );
  const connSet = new Set(options?.composioConnected ?? []);
  const addedSet = new Set(options?.composioAdded ?? []);

  return items.filter((item) => {
    if (item.kind === "composio") {
      const tk = item.toolkit;
      if (sourceFilter !== "__all__" && tk.sourceName !== sourceFilter)
        return false;
      if (
        categoryFilter !== "__all__" &&
        !(tk.categories ?? []).includes(categoryFilter)
      )
        return false;
      const isInst = connSet.has(tk.slug) || addedSet.has(tk.slug);
      if (statusFilter === "installed" && !isInst) return false;
      if (statusFilter === "attention") return false;
      if (!q) return true;
      return marketHaystack(tk, () => [
        tk.name,
        tk.description,
        tk.sourceName,
        ...tk.categories,
      ]).includes(q);
    }
    const entry = item.entry;
    if (sourceFilter !== "__all__" && entry.sourceName !== sourceFilter)
      return false;
    if (categoryFilter !== "__all__") return false;
    const matchedPlugin = pluginByName.get(entry.name);
    const needsAttn =
      entry.installed === "other" ||
      entry.unsupported !== null ||
      (matchedPlugin !== undefined &&
        installedPluginStateMeta(matchedPlugin).group === "attention");
    if (statusFilter === "installed" && entry.installed !== "this")
      return false;
    if (statusFilter === "attention" && !needsAttn) return false;
    if (!q) return true;
    return marketHaystack(entry, () => [
      entry.name,
      entry.description,
      entry.author,
      entry.sourceName,
    ]).includes(q);
  });
}

export function mergeMarketCatalog(
  kept: MarketCatalog,
  previous: MarketCatalog | undefined,
  preserveBefore = true,
): MarketCatalog {
  const before = preserveBefore ? previous : undefined;
  return {
    ...kept,
    sources: kept.sources.map((item) => {
      const shown = before?.sources.find(
        (one) => one.source.url === item.source.url,
      );
      return shown &&
        (shown.entries !== null || shown.toolkits != null) &&
        item.entries === null &&
        item.toolkits == null
        ? shown
        : item;
    }),
  };
}

export function replaceMarketCatalogSource(
  current: MarketCatalog,
  updated: MarketCatalog,
  url: string,
): MarketCatalog {
  const one = updated.sources.find((s) => s.source.url === url);
  if (!one) return current;
  return {
    ...current,
    proxy: updated.proxy,
    sources: current.sources.map((s) => (s.source.url === url ? one : s)),
  };
}

export function marketCatalogDiagnostics(catalog: MarketCatalog | undefined) {
  const sources = catalog?.sources ?? [];
  return {
    failed: sources.filter((s) => s.error !== null),
    stale: sources.filter((s) => s.stale != null),
    composioNotes: sources.filter(
      (s) => s.status === "needs_key" || s.status === "key_rejected",
    ),
    skipped: sources.flatMap((s) =>
      s.rejected.map((one) => ({
        ...one,
        from: s.source.name || s.source.url,
      })),
    ),
  };
}

export function marketEntryMarker(entry: MarketEntry): string {
  if (entry.unsupported !== null) return uiText("marketUnsupported");
  if (entry.installed === "this") return uiText("marketInstalled");
  if (entry.installed === "other") return uiText("marketNameTaken");
  return "";
}

export function composioAddErrorText(
  status: PluginResults["composioAdd"]["status"],
): string {
  if (status === "needs_key") return uiText("composioNeedsKey");
  if (status === "key_rejected") return uiText("composioKeyRejected");
  return uiText("composioAddFailed");
}

// ---------------------------------------------------------------------------
// Installed Composio Connected Item Helpers
// ---------------------------------------------------------------------------

export interface InstalledComposioItem {
  slug: string;
  name: string;
  description: string;
  added?: boolean;
}

export function filterComposioItems(
  items: readonly InstalledComposioItem[],
  query: string,
): InstalledComposioItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...items];
  return items.filter((item) =>
    `${item.name} ${item.slug} ${item.description}`.toLowerCase().includes(q),
  );
}

// ---------------------------------------------------------------------------
// Git URL Parsing, .env Paste Parsing, & Agent Access Descriptions
// ---------------------------------------------------------------------------

export interface ParsedGitPluginInput {
  repo: string;
  rev: string;
  path: string;
}

const SHORT_GH_RE = /^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/;

/**
 * Parse a pasted GitHub `/tree/<rev>/<path>`, `/blob/<rev>/<path>`, `owner/repo`,
 * or arbitrary Git URL into `{ repo, rev, path }`.
 */
export function parseGitPluginInput(raw: string): ParsedGitPluginInput | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const shortMatch = SHORT_GH_RE.exec(trimmed);
  if (shortMatch) {
    return {
      repo: `https://github.com/${shortMatch[1]}/${shortMatch[2]}`,
      rev: "",
      path: "",
    };
  }

  try {
    const url = new URL(trimmed);
    const host = url.hostname.toLowerCase();
    if (host === "github.com" || host === "www.github.com") {
      const segs = url.pathname.split("/").filter(Boolean);
      if (segs.length >= 2) {
        const owner = segs[0]!;
        const repoName = segs[1]!.replace(/\.git$/, "");
        const repo = `https://github.com/${owner}/${repoName}`;
        if ((segs[2] === "tree" || segs[2] === "blob") && segs.length >= 4) {
          const rev = decodeURIComponent(segs[3]!);
          let pathParts = segs.slice(4).map((s) => decodeURIComponent(s));
          if (segs[2] === "blob" && pathParts.length > 0) {
            const last = pathParts[pathParts.length - 1]!;
            if (last.includes(".")) pathParts = pathParts.slice(0, -1);
          }
          return { repo, rev, path: pathParts.join("/") };
        }
        return { repo, rev: "", path: "" };
      }
    }
    return { repo: trimmed, rev: "", path: "" };
  } catch {
    return { repo: trimmed, rev: "", path: "" };
  }
}

export interface ParsedDotEnvEntry {
  name: string;
  value: string;
  secret: boolean;
}

/**
 * Parse a multi-line `.env` block (`KEY=VAL`, `export KEY="VAL"`, comments `#`)
 * into structured environment entries with automatic `looksSecret` detection.
 */
export function parseDotEnvBlock(raw: string): ParsedDotEnvEntry[] {
  const entries: ParsedDotEnvEntry[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("export ")) line = line.slice(7).trim();
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const name = line.slice(0, eq).trim();
    if (!/^[a-z_]\w*$/i.test(name)) continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    entries.push({ name, value, secret: looksSecret(name) });
  }
  return entries;
}

/** Plain-language label and explanation for `PluginAgentLevel` (`none | read | file | value`). */
export function pluginAgentAccessInfo(level: PluginAgentLevel): {
  short: string;
  title: string;
  description: string;
} {
  const isZh = formatLocale().startsWith("zh");
  switch (level) {
    case "none":
      return {
        short: isZh ? "仅进程" : "Process only",
        title: isZh ? "仅进程可见" : "Process only",
        description: isZh
          ? "仅插件 MCP 服务可用，智能体不可读取"
          : "Plugin servers only; hidden from agents",
      };
    case "read":
      return {
        short: isZh ? "审计读取" : "Audited read",
        title: isZh ? "审计读取" : "Audited read",
        description: isZh
          ? "智能体可按需读取，每次读取记入审计日志"
          : "Agent reads on demand with audit log entry",
      };
    case "file":
      return {
        short: isZh ? "临时文件" : "Temp file",
        title: isZh ? "临时文件挂载" : "Temp file",
        description: isZh
          ? "以临时文件路径提供，不直接写入提示词"
          : "Mounted as a temp file path, never inlined",
      };
    case "value":
      return {
        short: isZh ? "直接传值" : "Direct value",
        title: isZh ? "直接传值" : "Direct value",
        description: isZh
          ? "直接注入到智能体环境与上下文中"
          : "Injected directly into the agent context",
      };
  }
}
