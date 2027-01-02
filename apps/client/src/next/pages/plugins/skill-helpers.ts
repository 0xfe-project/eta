import type {
  PluginState,
  SkillFileEntry,
  SkillSummary,
  SkillTarget,
} from "@eta/client-contracts";
import { isMap, parse, parseDocument } from "yaml";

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

/**
 * Fault-tolerant YAML frontmatter parser for display & structured editing.
 * Never throws on comments, nested objects, or folded blocks.
 */
export function parseSkillFrontmatter(raw: string): SkillFrontmatterFields {
  const empty: SkillFrontmatterFields = {
    disableModelInvocation: false,
    allowedTools: [],
    raw,
  };
  if (!raw.trim()) return empty;
  let parsed: unknown;
  try {
    parsed = parse(raw);
  } catch {
    return empty;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return empty;
  }

  let name: string | undefined;
  let description: string | undefined;
  let disableModelInvocation = false;
  const allowedTools: string[] = [];
  let license: string | undefined;
  let model: string | undefined;

  for (const [rawKey, value] of Object.entries(
    parsed as Record<string, unknown>,
  )) {
    const key = rawKey.toLowerCase();
    if (key === "name" && typeof value === "string") {
      name = value.trim();
    } else if (key === "description" && typeof value === "string") {
      description = value.trim();
    } else if (key === "disable-model-invocation") {
      disableModelInvocation =
        value === true ||
        (typeof value === "string" && value.trim().toLowerCase() === "true");
    } else if (key === "license" && typeof value === "string") {
      license = value.trim();
    } else if (key === "model" && typeof value === "string") {
      model = value.trim();
    } else if (key === "allowed-tools") {
      if (Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === "string" && item.trim()) {
            allowedTools.push(item.trim());
          }
        }
      } else if (typeof value === "string") {
        allowedTools.push(
          ...value
            .split(/[,\s]+/)
            .map((part) => part.trim())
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
    raw,
  };
}

export function splitMarkdownFrontmatter(fullText: string): {
  metadata: string;
  body: string;
} {
  // Invalid YAML has no server preview. Match the harness's fences so the
  // editor still sees the original metadata and cannot save over it.
  const normalized = fullText.replace(/\r\n?/g, "\n");
  const opening = /^---[ \t]*\n/.exec(normalized);
  if (!opening) return { metadata: "", body: normalized };
  const rest = normalized.slice(opening[0].length);
  const closing = /^---[ \t]*$/m.exec(rest);
  if (!closing) return { metadata: "", body: normalized };
  return {
    metadata: rest.slice(0, closing.index).replace(/\n$/, ""),
    body: rest.slice(closing.index + closing[0].length).replace(/^\n+/, ""),
  };
}

interface SkillMarkdownInput {
  name: string;
  description: string;
  disableModelInvocation?: boolean;
  body: string;
  extraRawMetadata?: string;
}

export function buildSkillMarkdown(
  input: SkillMarkdownInput & { extraRawMetadata?: undefined },
): string;
/** Refuse an edit if we cannot preserve the existing frontmatter. */
export function buildSkillMarkdown(
  input: SkillMarkdownInput,
): string | undefined;
export function buildSkillMarkdown(
  input: SkillMarkdownInput,
): string | undefined {
  const raw = input.extraRawMetadata ?? "";
  try {
    const doc = parseDocument(raw);
    if (doc.errors.length || (raw.trim() && !isMap(doc.contents))) {
      return undefined;
    }
    doc.set("name", input.name.trim());
    doc.set("description", input.description.trim());
    if (input.disableModelInvocation) {
      doc.set("disable-model-invocation", true);
    } else {
      doc.delete("disable-model-invocation");
    }
    const cleanBody = input.body.replace(/\r\n/g, "\n").replace(/^\n+/, "");
    return `---\n${doc.toString().trimEnd()}\n---\n\n${cleanBody}\n`;
  } catch {
    // Unresolved aliases, for example, can fail only when stringifying.
    return undefined;
  }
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
