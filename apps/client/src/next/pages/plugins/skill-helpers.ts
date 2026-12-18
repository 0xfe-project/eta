import type {
  PluginState,
  SkillFileEntry,
  SkillSummary,
  SkillTarget,
} from "@eta/client-contracts";

export interface SkillFrontmatterFields {
  name?: string;
  description?: string;
  disableModelInvocation: boolean;
  allowedTools: string[];
  license?: string;
  model?: string;
  raw: string;
}

export type UnifiedSkillItem =
  | {
      kind: "fs";
      key: string;
      name: string;
      description: string;
      scope: "personal" | "project";
      scopeLabel: string;
      summary: SkillSummary;
      root: string;
      target: SkillTarget;
      shadowedBy?: string;
    }
  | {
      kind: "plugin";
      key: string;
      name: string;
      description: string;
      scope: "plugin";
      pluginName: string;
      pluginEnabled: boolean;
      pluginState: PluginState;
      shadowedBy?: string;
    };

export function formatSkillSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function joinSkillPath(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name;
}

export function sortSkillEntries(
  entries: readonly SkillFileEntry[],
  isRoot = false,
): SkillFileEntry[] {
  return [...entries].sort((a, b) => {
    if (isRoot) {
      const aMd = a.kind === "file" && /^skill\.md$/i.test(a.path);
      const bMd = b.kind === "file" && /^skill\.md$/i.test(b.path);
      if (aMd !== bMd) return aMd ? -1 : 1;
    }
    const aDir = a.kind === "directory";
    const bDir = b.kind === "directory";
    if (aDir !== bDir) return aDir ? -1 : 1;
    return a.path.localeCompare(b.path);
  });
}

function unquoteYaml(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replace(/\\(["'\\])/g, "$1");
  }
  return trimmed;
}

function parseInlineArray(raw: string): string[] {
  const inner = raw.trim().slice(1, -1).trim();
  if (!inner) return [];
  return inner
    .split(",")
    .map((part) => unquoteYaml(part))
    .filter(Boolean);
}

/**
 * Lightweight, fault-tolerant YAML frontmatter parser for display & structured editing.
 * Never throws on comments, nested objects, or folded blocks.
 */
export function parseSkillFrontmatter(
  metadata: string,
): SkillFrontmatterFields {
  const lines = metadata.replace(/\r\n/g, "\n").split("\n");
  let name: string | undefined;
  let description: string | undefined;
  let disableModelInvocation = false;
  const allowedTools: string[] = [];
  let license: string | undefined;
  let model: string | undefined;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const rawKey = line.slice(0, colon);
    if (!/^[\w-]+$/.test(rawKey)) continue;
    const key = rawKey.toLowerCase();
    const rawValue = line.slice(colon + 1).trim();

    if (key === "name") {
      name = unquoteYaml(rawValue);
    } else if (key === "description") {
      if (
        rawValue === ">" ||
        rawValue === "|" ||
        rawValue === ">-" ||
        rawValue === "|-"
      ) {
        const parts: string[] = [];
        while (i + 1 < lines.length && /^[ \t]+/.test(lines[i + 1]!)) {
          parts.push(lines[++i]!.trim());
        }
        description = parts.join(" ").trim();
      } else {
        description = unquoteYaml(rawValue);
      }
    } else if (key === "disable-model-invocation") {
      disableModelInvocation = rawValue.toLowerCase() === "true";
    } else if (key === "license") {
      license = unquoteYaml(rawValue);
    } else if (key === "model") {
      model = unquoteYaml(rawValue);
    } else if (key === "allowed-tools") {
      if (rawValue.startsWith("[") && rawValue.endsWith("]")) {
        allowedTools.push(...parseInlineArray(rawValue));
      } else if (!rawValue) {
        while (i + 1 < lines.length && /^[ \t]*-\s+/.test(lines[i + 1]!)) {
          const item = lines[++i]!.replace(/^[ \t]*-\s+/, "");
          const cleaned = unquoteYaml(item);
          if (cleaned) allowedTools.push(cleaned);
        }
      } else {
        // Space or comma separated list
        allowedTools.push(
          ...rawValue
            .split(/[,\s]+/)
            .map((part) => unquoteYaml(part))
            .filter(Boolean),
        );
      }
    }
  }

  return {
    name,
    description,
    disableModelInvocation,
    allowedTools,
    license,
    model,
    raw: metadata.trim(),
  };
}

export function splitMarkdownFrontmatter(fullText: string): {
  metadata: string;
  body: string;
} {
  const normalized = fullText.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return { metadata: "", body: normalized };
  }
  const end = normalized.indexOf("\n---", 4);
  if (end < 0) return { metadata: "", body: normalized };
  const after = normalized.slice(end + 4);
  const body = after.startsWith("\n") ? after.slice(1) : after;
  return {
    metadata: normalized.slice(4, end).trim(),
    body: body.replace(/^\n+/, ""),
  };
}

function yamlScalar(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '""';
  if (/[:#[\]{}&*!|>'"%@`]|^\s|\s$/.test(trimmed)) {
    return JSON.stringify(trimmed);
  }
  return trimmed;
}

export function buildSkillMarkdown(input: {
  name: string;
  description: string;
  disableModelInvocation?: boolean;
  body: string;
  extraRawMetadata?: string;
}): string {
  const managedKeys = new Set([
    "name",
    "description",
    "disable-model-invocation",
  ]);
  const preservedLines: string[] = [];
  if (input.extraRawMetadata) {
    const lines = input.extraRawMetadata.replace(/\r\n/g, "\n").split("\n");
    let skipIndented = false;
    for (const line of lines) {
      const m = /^([\w-]+)\s*:/.exec(line);
      if (m) {
        if (managedKeys.has(m[1]!.toLowerCase())) {
          skipIndented = true;
          continue;
        }
        skipIndented = false;
        preservedLines.push(line);
      } else if (skipIndented && /^[ \t]+/.test(line)) {
        continue;
      } else if (line.trim()) {
        skipIndented = false;
        preservedLines.push(line);
      }
    }
  }

  const frontmatter: string[] = [
    `name: ${yamlScalar(input.name)}`,
    `description: ${yamlScalar(input.description)}`,
  ];
  if (input.disableModelInvocation) {
    frontmatter.push("disable-model-invocation: true");
  }
  frontmatter.push(...preservedLines);

  const cleanBody = input.body.replace(/\r\n/g, "\n").replace(/^\n+/, "");
  return `---\n${frontmatter.join("\n")}\n---\n\n${cleanBody}\n`;
}

export function skillSlug(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export function isValidSkillSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9-]*$/.test(slug) && slug.length <= 64;
}

export function isSkillMdPath(path: string): boolean {
  return /^skill\.md$/i.test(path);
}
