import type {
  ComposioAuth,
  ComposioToolkit,
  FieldIssue,
  MarketCatalog,
  MarketEntry,
  PluginFieldView,
  PluginResults,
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

export function fieldIssueText(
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
export function marketHaystack(item: object, parts: () => string[]): string {
  let text = haystacks.get(item);
  if (text === undefined) {
    text = parts().join(" ").toLowerCase();
    haystacks.set(item, text);
  }
  return text;
}

export const marketEntryKey = (item: MarketEntry) =>
  `${item.source}\n${item.name}`;

export const composioToolkitKey = (item: ComposioToolkit) =>
  `composio\n${item.slug}`;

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
