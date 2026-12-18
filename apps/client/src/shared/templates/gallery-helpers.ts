import type { PluginBundledAgentView } from "@eta/client-contracts";
import type { ImportedBotDraft, LocalBotSourceKind } from "./local-import";
import type { AgentTemplate } from "./template";
import { localizedText } from "../../i18n";
import { encodeAvatarSeed, RANDOM_COLORS, SHAPES } from "../etavatar";
import { templates } from "./catalog";
import { findTemplates, templateCategories } from "./template";

export const PLUGIN_AGENTS_CATEGORY = "From plugins";
export const LOCAL_CATEGORY = "Local";

export interface GalleryEntry {
  template: AgentTemplate;
  kind: "catalog" | "plugin" | "local";
  pluginName?: string;
  draft?: ImportedBotDraft;
}

/**
 * The face of each catalog template, by id: in id order the shapes take turns and the colour moves
 * one step per template and one more per round of shapes, so the gallery shows every shape about as
 * often (69 templates, 4 or 5 each) and no two templates share a face.
 */
const catalogFaces = new Map(
  templates
    .map((template) => template.id)
    .sort()
    .map((id, at) => [
      id,
      encodeAvatarSeed(
        SHAPES[at % SHAPES.length]!.id,
        RANDOM_COLORS[
          (at + Math.floor(at / SHAPES.length)) % RANDOM_COLORS.length
        ]!.id,
      ),
    ]),
);

/**
 * A stable avatar seed the host accepts, without changing a template's navigation id: a catalog
 * template's own face, else a seed made from the id.
 */
export function avatarSeedFor(templateId: string): string {
  const face = catalogFaces.get(templateId);
  if (face !== undefined) return face;
  const normalized = templateId.replace(/[^\w-]/g, "-").slice(0, 64) || "agent";
  if (normalized === templateId) return templateId;
  // Keep punctuation and the suffix of a long id from giving unrelated templates the same face.
  let hash = 2166136261;
  for (const char of templateId) {
    hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619);
  }
  const suffix = `-${(hash >>> 0).toString(36)}`;
  return `${normalized.slice(0, 64 - suffix.length).replace(/-+$/, "")}${suffix}`;
}

/** Convert a plugin-bundled agent definition into an `ImportedBotDraft` for `TemplateGallery`. */
export function pluginBundledAgentDraft(
  pluginName: string,
  agent: PluginBundledAgentView,
): ImportedBotDraft {
  return {
    sourceKind: "markdown-agent",
    filename: agent.path,
    template: {
      id: `plugin:${pluginName}:${agent.id}`,
      name: agent.name,
      category: PLUGIN_AGENTS_CATEGORY,
      summary: agent.description,
      owns: [],
      doesNotOwn: [],
      needsApproval: [],
      instructions: agent.instructions,
      recommendedPlugins: [pluginName],
    },
    plugins: [pluginName],
  };
}

export function categoryName(category: string): string {
  if (category === PLUGIN_AGENTS_CATEGORY)
    return localizedText("From plugins", "来自插件");
  if (category === LOCAL_CATEGORY)
    return localizedText("Local import", "本地导入");
  return localizedText(category, templateCategories[category] ?? category);
}

export function sourceKindLabel(kind: LocalBotSourceKind): string {
  switch (kind) {
    case "json":
      return "JSON";
    case "yaml":
      return "YAML";
    case "markdown-agent":
      return "Markdown";
    case "role-card":
      return localizedText("Role card", "角色卡");
  }
}

export function entryFromDraft(draft: ImportedBotDraft): GalleryEntry {
  const pluginName =
    draft.template.category === PLUGIN_AGENTS_CATEGORY
      ? draft.plugins?.[0]
      : undefined;
  return pluginName
    ? { template: draft.template, kind: "plugin", pluginName, draft }
    : { template: draft.template, kind: "local", draft };
}

export function usesTemplatePlaceholders(entry: GalleryEntry): boolean {
  return entry.kind === "catalog" || entry.draft?.sourceKind === "role-card";
}

export function matchesEntry(
  entry: GalleryEntry,
  q: string,
  cat: string | undefined,
): boolean {
  if (cat && entry.template.category !== cat) return false;
  if (!q.trim()) return true;
  if (findTemplates([entry.template], q, cat).length > 0) return true;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = [
    entry.template.name,
    entry.template.summary,
    entry.template.category,
    categoryName(entry.template.category),
    entry.pluginName ?? "",
    entry.draft?.filename ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
}
