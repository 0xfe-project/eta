/**
 * Standard session memory tools: `memory_read`, `memory_search`, `memory_write`,
 * and `memory_archive`.
 *
 * Registered automatically on every built-in session with memory enabled
 * (regardless of whether the ESM realm is active), so indexed topics, journals,
 * and omitted older notes are always retrievable on demand.
 */

import type { TSchema } from "typebox";
import type { MemorySection } from "../memory-document";
import type {
  MemoryScope,
  MemoryStore,
  MemoryTier,
  MemoryWriteTarget,
} from "../memory-store";
import type { HarnessTool, ToolResult } from "./tool";
import { Type } from "typebox";
import { defineTool, text, toolError } from "./tool";

export interface MemoryToolDeps {
  /** Shared project-level store. */
  project: MemoryStore;
  /** Optional agent-private store (follows the agent across projects). */
  agent?: MemoryStore | undefined;
  /** Author label attached as `(YYYY-MM-DD @author)` provenance. */
  author?: string | undefined;
  /** Callback fired after an explicit write or archive succeeds. */
  onWrite?: ((scope: MemoryScope) => void) | undefined;
}

const scopeSchema = Type.Optional(
  Type.Union([Type.Literal("project"), Type.Literal("agent")], {
    description:
      'Memory layer: "project" (team-shared for this repo, default) or "agent" (private to this agent across projects).',
  }),
);

const sectionSchema = Type.Union(
  [
    Type.Literal("decision"),
    Type.Literal("preference"),
    Type.Literal("lesson"),
  ],
  {
    description:
      'Note category: "decision" (hard rules), "preference" (style/habits), or "lesson" (pitfalls/learnings).',
  },
);

const targetSchema = Type.Optional(
  Type.Union(
    [Type.Literal("core"), Type.Literal("topic"), Type.Literal("journal")],
    {
      description:
        'Where to store: "core" (always-loaded hot rules), "topic" (persistent subsystem note under memory/topics/<slug>.md), or "journal" (time-bound task/PR progress under memory/journal/<yyyy-mm>.md). Default: "topic" when topic is given, else "core".',
    },
  ),
);

function resolveStore(
  deps: MemoryToolDeps,
  scope: MemoryScope | undefined,
): MemoryStore | string {
  const chosen = scope ?? "project";
  if (chosen === "project") return deps.project;
  if (deps.agent === undefined) {
    return 'Agent-private memory layer is not configured for this session; use scope="project".';
  }
  return deps.agent;
}

function formatEntryRow(entry: {
  id: string;
  tier: MemoryTier;
  topic?: string;
  month?: string;
  section: MemorySection;
  date?: string;
  author?: string;
  text: string;
  archiveReason?: string;
}): string {
  const loc =
    entry.tier === "topic" && entry.topic !== undefined
      ? `topic:${entry.topic}`
      : entry.tier === "journal" && entry.month !== undefined
        ? `journal:${entry.month}`
        : entry.tier === "archive"
          ? `archive:${entry.month ?? ""}`
          : "core";
  const meta =
    entry.date !== undefined && entry.author !== undefined
      ? ` (${entry.date} @${entry.author})`
      : entry.date !== undefined
        ? ` (${entry.date})`
        : entry.author !== undefined
          ? ` (@${entry.author})`
          : "";
  const extra =
    entry.archiveReason !== undefined
      ? ` [archived: ${entry.archiveReason}]`
      : "";
  return `- [${entry.id}] (${loc}/${entry.section})${meta} ${entry.text}${extra}`;
}

/** Builds the four standard session memory tools. */
export function createMemoryTools(
  deps: MemoryToolDeps,
): HarnessTool<unknown, TSchema, unknown>[] {
  const memoryRead = defineTool({
    name: "memory_read",
    description:
      "Read layered memory: pass `topic` to read a topic file from memory/topics/<slug>.md, pass `month` (YYYY-MM) to read a journal file, pass `id` to fetch one exact note across all tiers, or omit them to list hot notes, all available topics and journal months.",
    parameters: Type.Object({
      scope: scopeSchema,
      id: Type.Optional(
        Type.String({
          description:
            "Exact memory id like `eta~dcdc#120` to look up across all tiers including archive.",
        }),
      ),
      topic: Type.Optional(
        Type.String({
          description: "Topic slug to read (e.g. `im-channels`, `release-ci`).",
        }),
      ),
      month: Type.Optional(
        Type.String({
          description: "Journal month to read (format `YYYY-MM`).",
        }),
      ),
      includeArchived: Type.Optional(
        Type.Boolean({
          description:
            "When true, include soft-deleted entries from memory/_archive/.",
        }),
      ),
    }),
    async execute(args): Promise<ToolResult<unknown>> {
      const store = resolveStore(deps, args.scope);
      if (typeof store === "string") return toolError(store);

      try {
        if (args.id !== undefined) {
          const hit =
            (await store.get(args.id)) ??
            (args.scope === undefined && deps.agent !== undefined
              ? await deps.agent.get(args.id)
              : undefined);
          if (hit === undefined) {
            return toolError(`No memory entry found for id "${args.id}".`);
          }
          return text(formatEntryRow(hit));
        }

        if (args.topic !== undefined) {
          const topic = await store.readTopic(args.topic);
          if (topic === undefined) {
            const available = (await store.listTopics()).map((t) => t.slug);
            return toolError(
              `No topic "${args.topic}" found.${available.length > 0 ? ` Available topics: ${available.join(", ")}` : ""}`,
            );
          }
          const lines = [
            `# Topic: ${topic.meta.title} (${topic.meta.slug})`,
            `Updated: ${topic.meta.updated}`,
            ...(topic.meta.triggers.length > 0
              ? [`Triggers: ${topic.meta.triggers.join(", ")}`]
              : []),
            `Summary: ${topic.meta.summary}`,
            "",
            ...(topic.entries.length === 0
              ? ["(no entries)"]
              : topic.entries.map((e) => formatEntryRow(e))),
          ];
          return text(lines.join("\n"));
        }

        if (args.month !== undefined) {
          const journal = await store.readJournal(args.month);
          if (journal === undefined) {
            const months = await store.listJournalMonths();
            return toolError(
              `No journal found for "${args.month}".${months.length > 0 ? ` Available months: ${months.join(", ")}` : ""}`,
            );
          }
          const lines = [
            `# Journal: ${journal.month} (${journal.entries.length} entries)`,
            "",
            ...journal.entries.map((e) => formatEntryRow(e)),
          ];
          return text(lines.join("\n"));
        }

        const hot = await store.readHot();
        const topics = await store.listTopics();
        const months = await store.listJournalMonths();
        const sections: string[] = [
          `# Memory overview (${store.scope}: ${store.label})`,
        ];

        if (hot.pinned.length > 0) {
          sections.push("## pinned", ...hot.pinned);
        }
        sections.push(
          `## core (${hot.entries.length} entries)`,
          ...(hot.entries.length === 0
            ? ["(empty)"]
            : hot.entries.map((e) => formatEntryRow(e))),
        );
        if (topics.length > 0) {
          sections.push(
            `## topics (${topics.length})`,
            ...topics.map(
              (t) =>
                `- ${t.slug} (${t.count} entries, updated ${t.updated}): ${t.summary}`,
            ),
          );
        }
        if (months.length > 0) {
          sections.push(`## journal months: ${months.join(", ")}`);
        }
        if (args.includeArchived === true) {
          const archived = await store.listArchived();
          sections.push(
            `## archived (${archived.length})`,
            ...(archived.length === 0
              ? ["(empty)"]
              : archived.map((e) => formatEntryRow(e))),
          );
        }
        return text(sections.join("\n"));
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  });

  const memorySearch = defineTool({
    name: "memory_search",
    description:
      "Search project and/or agent memory across MEMORY.md, memory/topics/*.md, memory/journal/*.md (and optionally memory/_archive/) by keywords.",
    parameters: Type.Object({
      query: Type.String({
        minLength: 1,
        description: "Keywords to search for (case-insensitive).",
      }),
      scope: scopeSchema,
      tier: Type.Optional(
        Type.Union([
          Type.Literal("core"),
          Type.Literal("topic"),
          Type.Literal("journal"),
          Type.Literal("archive"),
        ]),
      ),
      topic: Type.Optional(Type.String()),
      includeArchived: Type.Optional(Type.Boolean()),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
    }),
    async execute(args): Promise<ToolResult<unknown>> {
      const stores: MemoryStore[] =
        args.scope === "project"
          ? [deps.project]
          : args.scope === "agent"
            ? deps.agent !== undefined
              ? [deps.agent]
              : []
            : [deps.project, ...(deps.agent === undefined ? [] : [deps.agent])];

      if (stores.length === 0) {
        return toolError(
          'Agent-private memory layer is not configured for this session; use scope="project".',
        );
      }

      const allHits = [];
      for (const store of stores) {
        const hits = await store.search(args.query, {
          includeArchived:
            args.includeArchived === true || args.tier === "archive",
          limit: args.limit ?? 20,
          ...(args.tier === undefined ? {} : { tier: args.tier }),
          ...(args.topic === undefined ? {} : { topic: args.topic }),
        });
        allHits.push(...hits);
      }
      allHits.sort((a, b) =>
        b.score !== a.score ? b.score - a.score : b.entry.num - a.entry.num,
      );
      const top = allHits.slice(0, args.limit ?? 20);
      if (top.length === 0) {
        return text(`No memory entries matched "${args.query}".`);
      }
      return text(
        [
          `Found ${top.length} matching memory entries:`,
          ...top.map((h) => formatEntryRow(h.entry)),
        ].join("\n"),
      );
    },
  });

  const memoryWrite = defineTool({
    name: "memory_write",
    description:
      'Save a concise, durable memory note (<= 400 chars). Use target="core" for high-value project-wide rules, target="topic" with a kebab-case `topic` slug for subsystem knowledge, or target="journal" for time-bound task/PR progress. Pass `supersedes` with an old id to archive the outdated note atomically.',
    parameters: Type.Object({
      scope: scopeSchema,
      target: targetSchema,
      section: sectionSchema,
      text: Type.String({
        minLength: 1,
        description: "One concise sentence (<= 400 chars).",
      }),
      topic: Type.Optional(
        Type.String({
          description:
            'Kebab-case topic slug when target is "topic" (e.g. "im-channels", "release-ci").',
        }),
      ),
      topicTitle: Type.Optional(Type.String()),
      topicSummary: Type.Optional(Type.String()),
      topicTriggers: Type.Optional(Type.Array(Type.String())),
      supersedes: Type.Optional(
        Type.String({
          description:
            "Old memory id replaced by this note; archived atomically into memory/_archive/.",
        }),
      ),
    }),
    async execute(args): Promise<ToolResult<unknown>> {
      const store = resolveStore(deps, args.scope);
      if (typeof store === "string") return toolError(store);

      const target: MemoryWriteTarget =
        args.target ?? (args.topic !== undefined ? "topic" : "core");
      try {
        const result = await store.write({
          target,
          section: args.section,
          text: args.text,
          topic: args.topic,
          topicTitle: args.topicTitle,
          topicSummary: args.topicSummary,
          topicTriggers: args.topicTriggers,
          author: deps.author,
          supersedes: args.supersedes,
        });
        deps.onWrite?.(store.scope);
        if (result.deduplicated) {
          return text(
            `Already recorded as [${result.entry.id}] (${result.entry.tier}); no duplicate written.`,
          );
        }
        const sup =
          result.superseded === undefined
            ? ""
            : ` Superseded and archived [${result.superseded.id}].`;
        return text(
          `Saved [${result.entry.id}] to ${store.scope}/${result.entry.tier}${result.entry.topic ? `:${result.entry.topic}` : ""}.${sup}`,
        );
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  });

  const memoryArchive = defineTool({
    name: "memory_archive",
    description:
      "Soft-delete an outdated or incorrect memory entry by id into memory/_archive/ (recoverable for 30 days). Cannot remove human-authored ## pinned rules.",
    parameters: Type.Object({
      id: Type.String({
        description: "Exact memory id to archive (e.g. `eta~dcdc#120`).",
      }),
      scope: scopeSchema,
      reason: Type.Optional(
        Type.String({
          description: "Short reason why this note is archived.",
        }),
      ),
    }),
    async execute(args): Promise<ToolResult<unknown>> {
      const store = resolveStore(deps, args.scope);
      if (typeof store === "string") return toolError(store);
      try {
        const archived = await store.archive(args.id, {
          reason: args.reason,
          actor: deps.author ?? "agent",
        });
        if (archived === undefined) {
          return toolError(
            `No active memory entry "${args.id}" found in ${store.scope} layer (pinned rules cannot be archived).`,
          );
        }
        deps.onWrite?.(store.scope);
        return text(
          `Archived [${archived.id}] to ${archived.file}${args.reason ? ` (${args.reason})` : ""}.`,
        );
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  });

  return [
    memoryRead as HarnessTool<unknown, TSchema, unknown>,
    memorySearch as HarnessTool<unknown, TSchema, unknown>,
    memoryWrite as HarnessTool<unknown, TSchema, unknown>,
    memoryArchive as HarnessTool<unknown, TSchema, unknown>,
  ];
}
