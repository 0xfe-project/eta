/**
 * @eta/harness — the default minimal runnable set.
 *
 * The kernel (`@eta/core`) is the floor: the bus, the primitives, the runner,
 * the session semantics, and the seams. The harness is everything a session
 * needs to actually run, layered on top of that floor:
 *
 * - `JournalingService` — the journal's real owner, fed by the bus.
 * - `CompactionService` — the compaction driver the runner awaits.
 * - `TaskReminderService`, `RunPump` — the rest of the battery.
 * - `openSession` — the one call that assembles a session.
 *
 * Absence is expressed at the plugin layer, never by leaving harness pieces
 * out: installing the harness installs all of it.
 */

export {
  type AskObserver,
  AskRegistry,
  type AskResponse,
  askSchema,
  type AskUserToolDeps,
  createAskUserTool,
  type HeadlessAsk,
} from "./ask";
export {
  type CompactionEntrySource,
  CompactionMisconfigured,
  CompactionService,
  type CompactionServiceOptions,
} from "./compaction-service";
export {
  type ContextUsageEstimate,
  type CutPointResult,
  DEFAULT_MAX_CONTEXT_TOKENS,
  estimateContextTokens,
  estimateTextTokens,
  estimateTokens,
  findCutPoint,
  fitCompactionSettings,
  shouldCompact,
} from "./estimation";
export {
  checkBase64Image,
  checkImage,
  DEFAULT_IMAGE_LIMITS,
  describeImageProblem,
  type ImageLimits,
  imageLimitsFor,
  type ImageProblem,
} from "./image-limits";
export {
  JournalingService,
  type JournalingServiceOptions,
  SESSION_CONFIG,
  TASKS_STATE,
} from "./journaling";
export {
  AGENT_CORE_CAP,
  AGENT_HOT_CAP,
  AGENT_INDEX_CAP,
  AGENT_PINNED_CAP,
  AGENT_SOFT_CAP,
  applyExtraction,
  type ApplyExtractionOptions,
  budgetForScope,
  buildMemorySnapshot,
  diffMemorySnapshots,
  extractionTranscript,
  extractMemory,
  extractMemoryAtRunEnd,
  type LayeredMemoryInput,
  type LayeredMemoryRendered,
  MAX_MEMORY_ENTRY_CHARS,
  MEMORY_CAP,
  MEMORY_DELTA_MAX_CHARS,
  MEMORY_DELTA_MAX_ITEMS,
  MEMORY_FILE,
  MEMORY_SECTIONS,
  MEMORY_TRANSCRIPT_CAP,
  type MemoryCache,
  type MemoryEntry,
  type MemoryExtraction,
  type MemoryExtractionOutcome,
  type MemoryExtractionSource,
  type MemoryFile,
  memoryFileLabel,
  type MemoryFs,
  type MemoryLoaded,
  type MemoryRenderBudget,
  type MemoryScan,
  type MemoryScope,
  type MemorySection,
  type MemorySessionKind,
  type MemorySnapshot,
  type MemorySupersedeItem,
  nodeMemoryFs,
  parseMemory,
  PROJECT_CORE_CAP,
  PROJECT_HOT_CAP,
  PROJECT_INDEX_CAP,
  PROJECT_PINNED_CAP,
  PROJECT_SOFT_CAP,
  renderLayeredMemoryBlock,
  renderMemoryBlock,
  scanMemory,
  type TranscriptLike,
} from "./memory";
export {
  consolidateMemory,
  type ConsolidateOptions,
  type ConsolidateResult,
} from "./memory-consolidate";
export {
  flattenMemoryText,
  isMemorySection,
  MEMORY_HEADER,
  MEMORY_V2_MARKER,
  type MemoryAddOptions,
  MemoryDocument,
  type MemoryNote,
} from "./memory-document";
export { updateMemoryFile, withMemoryFileLock } from "./memory-file";
// Legacy v1 compatibility exports (delete `memory-legacy.ts` when sunsetting v1).
export { migrateMemoryToV2 } from "./memory-legacy";
export {
  isExternalTaintTool,
  MEMORY_SNAPSHOT_STATE,
  type PersistedMemoryBaseline,
  type SessionMemoryConfig,
  SessionMemoryController,
} from "./memory-session";
export {
  DEFAULT_TRASH_DAYS,
  type HotMemoryRead,
  type MemorySearchHit,
  MemoryStore,
  type MemoryTier,
  type MemoryWriteTarget,
  normalizeTopicSlug,
  parseFrontmatter,
  type StoredMemoryEntry,
  todayDate,
  TOPIC_SLUG_RE,
  type TopicMeta,
  type TopicOverview,
  type WriteMemoryInput,
  type WriteMemoryResult,
} from "./memory-store";
export {
  type OpenSession,
  openSession,
  type OpenSessionOptions,
  type SessionMemoryOptions,
  warnOfMissingTools,
} from "./open";
export * from "./prompts";
export { RunPump, type RunPumpOptions } from "./pump";
export type {
  McpSearchResult,
  McpServerInfo,
  McpSink,
  McpToolInfo,
} from "./realm/hooks";
export {
  type AuthorizationRequest,
  type Effect,
  Realm,
  type RealmOptions,
} from "./realm/realm";
export {
  TaskReminderService,
  type TaskReminderServiceOptions,
} from "./reminder";
export {
  formatSkillName,
  loadSkills,
  parseSkillText,
  type Skill,
  type SkillDiagnostic,
  type SkillDiagnosticCode,
} from "./skills";
export { MODEL_STATE, sessionStateKV, type StateKV } from "./state";
export {
  base64ByteLength,
  decodeBase64,
  detectSupportedImageMimeType,
  readImageSize,
} from "./tools/image";
export {
  createStepTools,
  type TaskStatus,
} from "./tools/tasks";
export {
  defineTool,
  type HarnessTool,
  text,
  toKernelTool,
  toKernelTools,
  toolError,
  type ToolResult,
  type ToolRun,
} from "./tools/tool";
export {
  describeRepair,
  repairTranscript,
  type TranscriptRepair,
} from "./transcript-repair";
export {
  boundTranscriptWindow,
  builtinViewContributions,
  queuedText,
  signatureOf,
  streamingBox,
  SYSTEM_ROW_KINDS,
  type SystemRowKind,
  systemRowOf,
  thinkingRows,
  VIEW_MESSAGE_WINDOW,
  type ViewContribution,
  type ViewCore,
  type ViewMessageRow,
  ViewService,
  type ViewServiceOptions,
  type ViewSources,
  type ViewSystemRow,
  withoutImageData,
} from "./view";
