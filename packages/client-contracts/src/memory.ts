/**
 * Shared wire contracts for layered memory governance: settings, inspection
 * views across hot/topics/journal/archive tiers, and manual consolidation.
 */

export const MEMORY_AGENT_HOT_CAP = { min: 3_000, max: 12_000 } as const;

export const MEMORY_TRASH_DAYS = {
  min: 1,
  max: 365,
  default: 30,
} as const;

export interface MemoryGovernanceSettings {
  /** Automatically consolidate hot MEMORY.md when writes exceed soft cap (default: true). */
  autoConsolidate: boolean;
  /** Retention window in days for soft-deleted `memory/_archive/` entries (default: 30). */
  trashDays: number;
  /** Absent on hosts without configurable agent budgets. */
  agentHotCap?: number;
}

export type MemoryGovernanceScope = "project" | "agent";

export type MemoryGovernanceTier = "core" | "topic" | "journal" | "archive";

export type MemoryGovernanceSection = "decision" | "preference" | "lesson";

export interface MemoryTopicSummaryView {
  slug: string;
  title: string;
  updated: string;
  triggers: string[];
  summary: string;
  count: number;
}

export interface MemoryEntryView {
  id: string;
  num: number;
  tier: MemoryGovernanceTier;
  topic?: string;
  month?: string;
  section: MemoryGovernanceSection;
  text: string;
  date?: string;
  author?: string;
  archivedAt?: string;
  archivedBy?: string;
  archiveReason?: string;
}

export interface MemoryScopeOverviewView {
  scope: MemoryGovernanceScope;
  /** Project id (for `project` scope) or agent id (for `agent` scope). */
  id: string;
  name: string;
  mainPath: string;
  isV2: boolean;
  /** Raw file size used for the consolidation trigger. */
  hotChars: number;
  /** Actual agent prompt block after rendering, including any omission notice. */
  prompt?: {
    chars: number;
    omittedEntries: number;
    omittedPinned: number;
    omittedIndex: number;
  };
  hotCap: number;
  softCap: number;
  needsConsolidation: boolean;
  pinned: string[];
  core: MemoryEntryView[];
  topics: MemoryTopicSummaryView[];
  journalMonths: string[];
  archivedCount: number;
}

export interface MemoryInspectResult {
  overview: MemoryScopeOverviewView;
  /** Entries of the requested `topic`, when `topic` was supplied. */
  topicEntries?: MemoryEntryView[];
  /** Entries of the requested `month`, when `month` was supplied. */
  journalEntries?: MemoryEntryView[];
  /** Search hits when `query` was supplied. */
  searchHits?: { entry: MemoryEntryView; score: number }[];
  /** Archived entries when `includeArchived` was true. */
  archived?: MemoryEntryView[];
}

export interface MemoryConsolidateResultView {
  ran: boolean;
  reason?: string;
  beforeChars: number;
  afterChars: number;
  keptInCore: number;
  movedToTopics: number;
  movedToJournal: number;
  archived: number;
  prunedArchive: number;
  indexLines: number;
}

export const MEMORY_ACTIONS = [
  "setSettings",
  "inspect",
  "consolidate",
  "archive",
  "restore",
] as const;

export type MemoryAction = (typeof MEMORY_ACTIONS)[number];

export type MemoryTargetArgs =
  | { scope: "project"; projectId: string }
  | { scope: "agent"; agentId: string };

export interface MemoryArgs {
  setSettings: Partial<MemoryGovernanceSettings>;
  inspect: MemoryTargetArgs & {
    topic?: string;
    month?: string;
    query?: string;
    includeArchived?: boolean;
  };
  consolidate: MemoryTargetArgs & { force?: boolean };
  archive: MemoryTargetArgs & { id: string; reason?: string };
  restore: MemoryTargetArgs & { id: string };
}

export interface MemoryResults {
  setSettings: { settings: MemoryGovernanceSettings };
  inspect: MemoryInspectResult;
  consolidate: MemoryConsolidateResultView;
  archive: { entry: MemoryEntryView };
  restore: { entry: MemoryEntryView };
}
