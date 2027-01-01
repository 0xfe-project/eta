/**
 * The `memory` product plugin: exposes layered memory governance over the wire
 * so clients can inspect project and agent memory tiers (`pinned`, `core`,
 * `topics`, `journal`, `_archive`), search with CJK-aware ranking, soft-delete
 * or restore entries, trigger consolidation, and toggle `autoConsolidate`.
 */

import type {
  MemoryEntryView,
  MemoryGovernanceScope,
  MemoryInspectResult,
  MemoryScopeOverviewView,
} from "@eta/client-contracts";
import type { StoredMemoryEntry } from "@eta/harness";
import type { AgentStore } from "../agents/store";
import type { ProjectStore } from "../projects/store";
import type { SettingStore } from "../settings/store";
import { join } from "node:path";
import {
  budgetForScope,
  consolidateMemory,
  MemoryDocument,
  memoryFileLabel,
  MemoryStore,
  migrateMemoryToV2,
  nodeMemoryFs,
  parseMemory,
  renderLayeredMemoryBlock,
} from "@eta/harness";
import { agentHome } from "../agents/store";
import { Args, productPlugin, publish } from "../wire";
import { memorySettings, saveMemorySettings } from "./settings";

export interface MemoryPluginDeps {
  dataDir: string;
  agents: Pick<AgentStore, "get" | "list">;
  projects: Pick<ProjectStore, "get" | "list">;
  settings: Pick<SettingStore, "get" | "set">;
}

function toEntryView(entry: StoredMemoryEntry): MemoryEntryView {
  return {
    id: entry.id,
    num: entry.num,
    tier: entry.tier,
    ...(entry.topic === undefined ? {} : { topic: entry.topic }),
    ...(entry.month === undefined ? {} : { month: entry.month }),
    section: entry.section,
    text: entry.text,
    ...(entry.date === undefined ? {} : { date: entry.date }),
    ...(entry.author === undefined ? {} : { author: entry.author }),
    ...(entry.archivedAt === undefined ? {} : { archivedAt: entry.archivedAt }),
    ...(entry.archivedBy === undefined ? {} : { archivedBy: entry.archivedBy }),
    ...(entry.archiveReason === undefined
      ? {}
      : { archiveReason: entry.archiveReason }),
  };
}

function resolveTarget(
  deps: MemoryPluginDeps,
  args: Args,
): {
  scope: MemoryGovernanceScope;
  id: string;
  name: string;
  store: MemoryStore;
} {
  const scopeRaw = args.string("scope");
  if (scopeRaw !== "project" && scopeRaw !== "agent") {
    throw new TypeError('memory: scope must be "project" or "agent"');
  }
  const fs = nodeMemoryFs();
  if (scopeRaw === "project") {
    const projectId = args.string("projectId");
    const project = deps.projects.get(projectId);
    if (project === undefined) throw new Error(`no such project: ${projectId}`);
    const mainPath = join(project.path, ".eta", "MEMORY.md");
    return {
      scope: "project",
      id: project.id,
      name: project.name,
      store: new MemoryStore({
        fs,
        mainPath,
        label: memoryFileLabel(mainPath, ""),
        scope: "project",
      }),
    };
  }
  const agentId = args.string("agentId");
  const agent = deps.agents.get(agentId);
  if (agent === undefined) throw new Error(`no such agent: ${agentId}`);
  const mainPath = join(agentHome(deps.dataDir, agent.id), ".eta", "MEMORY.md");
  return {
    scope: "agent",
    id: agent.id,
    name: agent.name,
    store: new MemoryStore({
      fs,
      mainPath,
      label: memoryFileLabel(mainPath, ""),
      scope: "agent",
    }),
  };
}

async function buildOverview(
  target: {
    scope: MemoryGovernanceScope;
    id: string;
    name: string;
    store: MemoryStore;
  },
  agentHotCap: number,
): Promise<MemoryScopeOverviewView> {
  const hot = await target.store.readHot();
  const topics = await target.store.listTopics();
  const journalMonths = await target.store.listJournalMonths();
  const archived = await target.store.listArchived();
  const budget = budgetForScope(target.scope, agentHotCap);
  const { hotCap, softCap } = budget;
  const rendered =
    target.scope === "agent"
      ? renderLayeredMemoryBlock({
          scope: target.scope,
          budget,
          pinned: hot.pinned,
          index: hot.index,
          entries: parseMemory(hot.raw, { path: hot.file, label: hot.label }),
        })
      : undefined;
  return {
    scope: target.scope,
    id: target.id,
    name: target.name,
    mainPath: target.store.mainPath,
    isV2: hot.isV2,
    hotChars: hot.raw.length,
    ...(rendered && {
      prompt: {
        chars: rendered.totalChars,
        omittedEntries: rendered.omittedEntries,
        omittedPinned: rendered.omittedPinned,
        omittedIndex: rendered.omittedIndex,
      },
    }),
    hotCap,
    softCap,
    needsConsolidation: hot.raw.length > softCap,
    pinned: hot.pinned,
    core: hot.entries.map(toEntryView),
    topics: topics.map((t) => ({
      slug: t.slug,
      title: t.title,
      updated: t.updated,
      triggers: t.triggers,
      summary: t.summary,
      count: t.count,
    })),
    journalMonths,
    archivedCount: archived.length,
  };
}

/**
 * Scans all registered project and agent memory files on host startup and
 * upgrades legacy v1 `MEMORY.md` files into layered v2 (keeping a `.v1.bak`
 * backup). Idempotent: files already carrying the v2 marker are skipped.
 */
async function autoMigrateLegacyStores(deps: MemoryPluginDeps): Promise<void> {
  const current = memorySettings(deps.settings);
  if (!current.autoConsolidate) return;

  const fs = nodeMemoryFs();
  const candidates: { mainPath: string; scope: MemoryGovernanceScope }[] = [];
  const seen = new Set<string>();
  const addCandidate = (mainPath: string, scope: MemoryGovernanceScope) => {
    if (seen.has(mainPath)) return;
    seen.add(mainPath);
    candidates.push({ mainPath, scope });
  };

  for (const project of deps.projects.list()) {
    if (project.archived) continue;
    addCandidate(
      join(project.path, ".eta", "MEMORY.md"),
      project.kind === "agent_home" ? "agent" : "project",
    );
  }
  for (const agent of deps.agents.list()) {
    addCandidate(
      join(agentHome(deps.dataDir, agent.id), ".eta", "MEMORY.md"),
      "agent",
    );
  }

  for (const candidate of candidates) {
    try {
      const raw = await fs.readFile(candidate.mainPath);
      if (raw === undefined || raw.trim().length === 0) continue;
      if (MemoryDocument.parse(raw).isV2()) continue;
      const store = new MemoryStore({
        fs,
        mainPath: candidate.mainPath,
        label: memoryFileLabel(candidate.mainPath, ""),
        scope: candidate.scope,
      });
      await migrateMemoryToV2(store, {
        backup: true,
        agentHotCap: current.agentHotCap,
        trashDays: current.trashDays,
        actor: "auto-migrate",
      });
    } catch {
      // Never block or fail host startup over one unreadable workspace.
    }
  }
}

export function memoryPlugin(deps: MemoryPluginDeps, applied: () => void) {
  return productPlugin(
    "memory",
    ({ wire }) => {
      // Fire-and-forget startup sweep to upgrade legacy v1 MEMORY.md files cleanly.
      void autoMigrateLegacyStores(deps);

      const offs = [
        publish(
          wire,
          "memory",
          {
            settings: () => memorySettings(deps.settings),
          },
          { eager: true },
        ),

        wire.handle("memory", "setSettings", async (call) => {
          const raw = (call.args ?? {}) as Record<string, unknown>;
          const next = saveMemorySettings(deps.settings, raw);
          wire.pushNow("memory");
          return { result: { settings: next } };
        }),

        wire.handle("memory", "inspect", async (call) => {
          const args = new Args(call);
          const target = resolveTarget(deps, args);
          const overview = await buildOverview(
            target,
            memorySettings(deps.settings).agentHotCap,
          );
          const result: MemoryInspectResult = { overview };

          const topic = args.optionalString("topic");
          if (topic !== undefined) {
            const loaded = await target.store.readTopic(topic);
            result.topicEntries = loaded?.entries.map(toEntryView) ?? [];
          }

          const month = args.optionalString("month");
          if (month !== undefined) {
            const loaded = await target.store.readJournal(month);
            result.journalEntries = loaded?.entries.map(toEntryView) ?? [];
          }

          const query = args.optionalString("query");
          const includeArchived =
            args.optionalBoolean("includeArchived") === true;
          if (query !== undefined && query.trim().length > 0) {
            const hits = await target.store.search(query, {
              includeArchived,
              limit: 30,
            });
            result.searchHits = hits.map((h) => ({
              entry: toEntryView(h.entry),
              score: h.score,
            }));
          }

          if (includeArchived) {
            result.archived = (await target.store.listArchived()).map(
              toEntryView,
            );
          }

          return { result };
        }),

        wire.handle("memory", "consolidate", async (call) => {
          const args = new Args(call);
          const target = resolveTarget(deps, args);
          const currentSettings = memorySettings(deps.settings);
          const result = await consolidateMemory(target.store, {
            force: args.optionalBoolean("force") ?? true,
            agentHotCap: currentSettings.agentHotCap,
            trashDays: currentSettings.trashDays,
            actor: "user",
          });
          return { result };
        }),

        wire.handle("memory", "archive", async (call) => {
          const args = new Args(call);
          const target = resolveTarget(deps, args);
          const id = args.string("id");
          const reason = args.optionalString("reason") ?? "archived in UI";
          const archived = await target.store.archive(id, {
            reason,
            actor: "user",
          });
          if (archived === undefined) {
            throw new Error(`no such active memory entry: ${id}`);
          }
          return { result: { entry: toEntryView(archived) } };
        }),

        wire.handle("memory", "restore", async (call) => {
          const args = new Args(call);
          const target = resolveTarget(deps, args);
          const id = args.string("id");
          const restored = await target.store.restore(id);
          if (restored === undefined) {
            throw new Error(`no such archived memory entry: ${id}`);
          }
          return { result: { entry: toEntryView(restored) } };
        }),
      ];

      return () => {
        for (const off of offs) off();
      };
    },
    applied,
  );
}
