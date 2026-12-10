/**
 * Layered memory store (`MemoryStore`): manages one scope directory (project or
 * agent-private) across its hot `MEMORY.md`, warm `memory/topics/<slug>.md`,
 * episodic `memory/journal/<yyyy-mm>.md`, and soft-delete `memory/_archive/<yyyy-mm>.md`.
 *
 * All multi-file mutations serialize on a single directory-level lock via
 * `withMemoryFileLock(fs, mainPath, ...)` and write destination/archive files
 * before atomically replacing `MEMORY.md`. Reads deduplicate by note number
 * (hot layer wins), so a crash mid-write can only produce temporary duplicates,
 * never data loss.
 */

import type { MemoryNote, MemorySection } from "./memory-document";
import type { MemoryFs } from "./memory-file";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import {
  flattenMemoryText,
  isMemorySection,
  MAX_MEMORY_ENTRY_CHARS,
  MEMORY_SECTIONS,
  MemoryDocument,
} from "./memory-document";
import { withMemoryFileLock } from "./memory-file";

/** Ownership scope: shared project layer or agent-private layer. */
export type MemoryScope = "project" | "agent";

/** Storage tier within one scope directory. */
export type MemoryTier = "core" | "topic" | "journal" | "archive";

/** Writable target tier. */
export type MemoryWriteTarget = "core" | "topic" | "journal";

/** Valid kebab-case slug for `memory/topics/<slug>.md`; blocks path traversal. */
export const TOPIC_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;

/** Valid monthly file stem (`YYYY-MM`). */
const MONTH_RE = /^\d{4}-\d{2}$/;

/** Default retention window for soft-deleted archive entries (days). */
export const DEFAULT_TRASH_DAYS = 30;

/** YAML frontmatter metadata of a topic file. */
export interface TopicMeta {
  slug: string;
  title: string;
  updated: string;
  triggers: string[];
  summary: string;
}

/** Topic summary used for listings and deterministic `## index` rendering. */
export interface TopicOverview extends TopicMeta {
  file: string;
  count: number;
}

/** Unified view of one stored entry across hot, topic, journal, and archive tiers. */
export interface StoredMemoryEntry {
  /** Stable id `<label>#<num>` preserved across file moves. */
  id: string;
  num: number;
  scope: MemoryScope;
  tier: MemoryTier;
  /** Topic slug when `tier === "topic"`. */
  topic?: string;
  /** Month stem (`YYYY-MM`) when `tier === "journal"` or `"archive"`. */
  month?: string;
  file: string;
  section: MemorySection;
  text: string;
  date?: string;
  author?: string;
  /** Archive metadata when `tier === "archive"`. */
  archivedAt?: string;
  archivedBy?: string;
  archiveReason?: string;
  originTier?: MemoryWriteTarget;
  originTopic?: string;
}

/** Parameters for writing a layered memory entry. */
export interface WriteMemoryInput {
  target: MemoryWriteTarget;
  section: MemorySection;
  text: string;
  /** Required when `target === "topic"`. */
  topic?: string | undefined;
  /** Optional metadata when creating or updating a topic file. */
  topicTitle?: string | undefined;
  topicTriggers?: readonly string[] | undefined;
  topicSummary?: string | undefined;
  date?: string | undefined;
  author?: string | undefined;
  /** Old entry id replaced atomically by this write (archived under the same lock). */
  supersedes?: string | undefined;
  /** Bypass the 400-char entry cap (used for lossless legacy migration). */
  allowLong?: boolean | undefined;
  /** Preserve an existing note number (used for migration and cross-file moves). */
  preserveNum?: number | undefined;
  /** Skip rebuilding `## index` after this write (used by batch consolidation, which rebuilds once at the end). */
  skipIndexRebuild?: boolean | undefined;
}

/** Outcome of a `MemoryStore.write` call. */
export interface WriteMemoryResult {
  entry: StoredMemoryEntry;
  deduplicated: boolean;
  superseded?: StoredMemoryEntry;
}

/** One ranked hit returned by `MemoryStore.search`. */
export interface MemorySearchHit {
  entry: StoredMemoryEntry;
  score: number;
}

/** Parsed snapshot of the hot `MEMORY.md` file. */
export interface HotMemoryRead {
  file: string;
  label: string;
  scope: MemoryScope;
  isV2: boolean;
  pinned: string[];
  index: string[];
  entries: StoredMemoryEntry[];
  raw: string;
}

function separatorOf(path: string): "/" | "\\" {
  return path.includes("\\") && !path.includes("/") ? "\\" : "/";
}

function joinPath(base: string, ...parts: string[]): string {
  const sep = separatorOf(base);
  const head = base.replace(/[/\\]+$/, "");
  return `${head}${sep}${parts.join(sep)}`;
}

function dirOf(path: string): string {
  const trimmed = path.replace(/[/\\]+$/, "");
  const slash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return slash < 0 ? "." : trimmed.slice(0, slash);
}

/** Formats `now` as `YYYY-MM-DD`. */
export function todayDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function monthOfDate(date: string): string {
  return /^\d{4}-\d{2}/.test(date) ? date.slice(0, 7) : todayDate().slice(0, 7);
}

/** Validates and normalizes a topic slug, throwing on invalid input. */
export function normalizeTopicSlug(slug: string): string {
  const cleaned = slug.trim().toLowerCase();
  if (!TOPIC_SLUG_RE.test(cleaned)) {
    throw new TypeError(
      `invalid topic slug "${slug}": must match ${TOPIC_SLUG_RE.source}`,
    );
  }
  return cleaned;
}

/** Splits optional YAML frontmatter from a Markdown body. */
export function parseFrontmatter(raw: string): {
  meta: Record<string, unknown>;
  body: string;
} {
  const normalized = raw.replaceAll("\r\n", "\n");
  if (!normalized.startsWith("---\n")) return { meta: {}, body: normalized };
  const end = normalized.indexOf("\n---\n", 4);
  if (end < 0) return { meta: {}, body: normalized };
  const yamlText = normalized.slice(4, end);
  const body = normalized.slice(end + 5);
  try {
    const parsed = parseYaml(yamlText);
    return {
      meta:
        parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {},
      body,
    };
  } catch {
    return { meta: {}, body };
  }
}

function renderTopicFile(meta: TopicMeta, bodyDoc: MemoryDocument): string {
  const fm = stringifyYaml({
    slug: meta.slug,
    title: meta.title,
    updated: meta.updated,
    triggers: meta.triggers,
    summary: meta.summary,
  }).trimEnd();
  const body = bodyDoc.render().trimStart();
  return `---\n${fm}\n---\n\n${body}`;
}

function topicMetaFromRecord(
  slug: string,
  meta: Record<string, unknown>,
  entries: readonly MemoryNote[],
): TopicMeta {
  const title =
    typeof meta.title === "string" && meta.title.trim().length > 0
      ? meta.title.trim()
      : slug;
  const updated =
    typeof meta.updated === "string" && /^\d{4}-\d{2}-\d{2}$/.test(meta.updated)
      ? meta.updated
      : (entries
          .map((e) => e.date)
          .filter((d): d is string => d !== undefined)
          .sort()
          .at(-1) ?? todayDate());
  const triggers = Array.isArray(meta.triggers)
    ? meta.triggers
        .filter((v): v is string => typeof v === "string")
        .map((v) => v.trim())
        .filter((v) => v.length > 0)
    : [];
  const summary =
    typeof meta.summary === "string" && meta.summary.trim().length > 0
      ? flattenMemoryText(meta.summary)
      : deterministicTopicSummary(entries);
  return { slug, title, updated, triggers, summary };
}

/** Deterministic fallback summary (zero model cost) built from the first two entries. */
function deterministicTopicSummary(entries: readonly MemoryNote[]): string {
  if (entries.length === 0) return "(no entries)";
  const snippets = entries.slice(0, 2).map((e) => {
    const t = e.text.trim();
    return t.length > 48 ? `${t.slice(0, 48)}…` : t;
  });
  return snippets.join("; ");
}

interface ArchiveLineMeta {
  archivedAt?: string;
  archivedBy?: string;
  originTier?: MemoryWriteTarget;
  originTopic?: string;
  reason?: string;
}

const ARCHIVE_META_RE = /\s*<!--\s*archive:([^>\r\n]*)-->$/;

function encodeArchiveText(text: string, meta: ArchiveLineMeta): string {
  const parts: string[] = [];
  if (meta.archivedAt) parts.push(`at=${meta.archivedAt}`);
  if (meta.archivedBy) parts.push(`by=${meta.archivedBy}`);
  if (meta.originTier) parts.push(`from=${meta.originTier}`);
  if (meta.originTopic) parts.push(`topic=${meta.originTopic}`);
  if (meta.reason)
    parts.push(`reason=${meta.reason.replaceAll("-->", "--").trim()}`);
  return parts.length === 0
    ? text
    : `${text} <!-- archive:${parts.join(";")} -->`;
}

function decodeArchiveText(rawText: string): {
  text: string;
  meta: ArchiveLineMeta;
} {
  const match = ARCHIVE_META_RE.exec(rawText);
  if (match === null) return { text: rawText, meta: {} };
  const text = rawText.slice(0, match.index).trimEnd();
  const meta: ArchiveLineMeta = {};
  for (const seg of match[1]!.split(";")) {
    const eq = seg.indexOf("=");
    if (eq < 0) continue;
    const k = seg.slice(0, eq).trim();
    const v = seg.slice(eq + 1).trim();
    if (k === "at") meta.archivedAt = v;
    else if (k === "by") meta.archivedBy = v;
    else if (k === "from" && (v === "core" || v === "topic" || v === "journal"))
      meta.originTier = v;
    else if (k === "topic") meta.originTopic = v;
    else if (k === "reason") meta.reason = v;
  }
  return { text, meta };
}

/** Regex matching CJK Unified Ideographs sequences for bigram tokenization. */
const CJK_SEQ_RE = /[\u3400-\u4DBF\u4E00-\u9FFF]+/g;
const LATIN_TOKEN_RE = /[a-z0-9_#.-]+/g;

interface SearchQueryTokens {
  rawLower: string;
  latin: string[];
  cjkSegments: string[];
  cjkBigrams: string[];
}

/**
 * Splits a mixed English/CJK query into exact lowercase Latin tokens, CJK runs,
 * and overlapping CJK bigrams so unspaced Chinese phrases match reliably
 * without requiring an external tokenizer or vector index.
 */
function tokenizeSearchQuery(query: string): SearchQueryTokens {
  const rawLower = query.trim().toLowerCase();
  const cjkSegments = rawLower.match(CJK_SEQ_RE) ?? [];
  const cjkBigramSet = new Set<string>();
  for (const seg of cjkSegments) {
    if (seg.length === 1) {
      cjkBigramSet.add(seg);
    } else {
      for (let i = 0; i < seg.length - 1; i += 1) {
        cjkBigramSet.add(seg.slice(i, i + 2));
      }
    }
  }
  const withoutCjk = rawLower.replace(CJK_SEQ_RE, " ");
  const latin = [...new Set(withoutCjk.match(LATIN_TOKEN_RE) ?? [])];
  return {
    rawLower,
    latin,
    cjkSegments: [...new Set(cjkSegments)],
    cjkBigrams: [...cjkBigramSet],
  };
}

/** Layered memory store rooted at one scope's `.eta/MEMORY.md`. */
export class MemoryStore {
  readonly fs: MemoryFs;
  /** Path to the hot file, e.g. `<project>/.eta/MEMORY.md`. */
  readonly mainPath: string;
  /** Parent `.eta` directory containing `MEMORY.md` and `memory/`. */
  readonly baseDir: string;
  /** Stable label prefix used in `<label>#<num>`. */
  readonly label: string;
  readonly scope: MemoryScope;

  constructor(options: {
    fs: MemoryFs;
    mainPath: string;
    label: string;
    scope: MemoryScope;
  }) {
    this.fs = options.fs;
    this.mainPath = options.mainPath;
    this.baseDir = dirOf(options.mainPath);
    this.label = options.label;
    this.scope = options.scope;
  }

  get topicsDir(): string {
    return joinPath(this.baseDir, "memory", "topics");
  }

  get journalDir(): string {
    return joinPath(this.baseDir, "memory", "journal");
  }

  get archiveDir(): string {
    return joinPath(this.baseDir, "memory", "_archive");
  }

  topicPath(slug: string): string {
    return joinPath(this.topicsDir, `${normalizeTopicSlug(slug)}.md`);
  }

  journalPath(month: string): string {
    return joinPath(this.journalDir, `${month}.md`);
  }

  archivePath(month: string): string {
    return joinPath(this.archiveDir, `${month}.md`);
  }

  /** Parses an id belonging to this store into its note number; undefined for foreign ids. */
  parseId(id: string): number | undefined {
    const prefix = `${this.label}#`;
    if (!id.startsWith(prefix)) return undefined;
    const rest = id.slice(prefix.length);
    return /^\d+$/.test(rest) ? Number(rest) : undefined;
  }

  formatId(num: number): string {
    return `${this.label}#${num}`;
  }

  /** Reads and parses the hot `MEMORY.md` file. */
  async readHot(): Promise<HotMemoryRead> {
    const raw = (await this.fs.readFile(this.mainPath)) ?? "";
    const doc = MemoryDocument.parse(raw);
    const entries = doc.notes().map((note) =>
      this.#toEntry(note, {
        tier: "core",
        file: this.mainPath,
      }),
    );
    return {
      file: this.mainPath,
      label: this.label,
      scope: this.scope,
      isV2: doc.isV2(),
      pinned: doc.pinnedLines(),
      index: doc.indexLines(),
      entries,
      raw,
    };
  }

  /** Lists all topic files under `memory/topics/`. */
  async listTopics(): Promise<TopicOverview[]> {
    const names = (await this.fs.listFileNames(this.topicsDir))
      .filter((name) => name.endsWith(".md"))
      .sort();
    const out: TopicOverview[] = [];
    for (const name of names) {
      const slug = name.slice(0, -3);
      if (!TOPIC_SLUG_RE.test(slug)) continue;
      const file = joinPath(this.topicsDir, name);
      const raw = await this.fs.readFile(file);
      if (raw === undefined) continue;
      const { meta, body } = parseFrontmatter(raw);
      const notes = MemoryDocument.parse(body).notes();
      const parsed = topicMetaFromRecord(slug, meta, notes);
      out.push({ ...parsed, file, count: notes.length });
    }
    return out;
  }

  /** Reads one topic file's frontmatter and entries. */
  async readTopic(
    slug: string,
  ): Promise<
    { meta: TopicMeta; file: string; entries: StoredMemoryEntry[] } | undefined
  > {
    const clean = normalizeTopicSlug(slug);
    const file = this.topicPath(clean);
    const raw = await this.fs.readFile(file);
    if (raw === undefined) return undefined;
    const { meta, body } = parseFrontmatter(raw);
    const notes = MemoryDocument.parse(body).notes();
    return {
      meta: topicMetaFromRecord(clean, meta, notes),
      file,
      entries: notes.map((note) =>
        this.#toEntry(note, { tier: "topic", topic: clean, file }),
      ),
    };
  }

  /** Lists available journal months, newest first. */
  async listJournalMonths(): Promise<string[]> {
    return (await this.fs.listFileNames(this.journalDir))
      .filter((name) => name.endsWith(".md"))
      .map((name) => name.slice(0, -3))
      .filter((month) => MONTH_RE.test(month))
      .sort()
      .reverse();
  }

  /** Reads one journal month (defaults to the most recent month). */
  async readJournal(month?: string): Promise<
    | {
        month: string;
        file: string;
        entries: StoredMemoryEntry[];
      }
    | undefined
  > {
    const targetMonth = month ?? (await this.listJournalMonths())[0];
    if (targetMonth === undefined || !MONTH_RE.test(targetMonth))
      return undefined;
    const file = this.journalPath(targetMonth);
    const raw = await this.fs.readFile(file);
    if (raw === undefined) return undefined;
    const notes = MemoryDocument.parse(raw).notes();
    return {
      month: targetMonth,
      file,
      entries: notes.map((note) =>
        this.#toEntry(note, { tier: "journal", month: targetMonth, file }),
      ),
    };
  }

  /** Reads all soft-deleted entries under `memory/_archive/`, newest month first. */
  async listArchived(): Promise<StoredMemoryEntry[]> {
    const months = (await this.fs.listFileNames(this.archiveDir))
      .filter((name) => name.endsWith(".md"))
      .map((name) => name.slice(0, -3))
      .filter((month) => MONTH_RE.test(month))
      .sort()
      .reverse();
    const out: StoredMemoryEntry[] = [];
    for (const month of months) {
      const file = this.archivePath(month);
      const raw = await this.fs.readFile(file);
      if (raw === undefined) continue;
      const notes = MemoryDocument.parse(raw).notes();
      for (const note of notes) {
        const decoded = decodeArchiveText(note.text);
        out.push({
          ...this.#toEntry(
            { ...note, text: decoded.text },
            {
              tier: "archive",
              month,
              file,
            },
          ),
          ...(decoded.meta.archivedAt === undefined
            ? {}
            : { archivedAt: decoded.meta.archivedAt }),
          ...(decoded.meta.archivedBy === undefined
            ? {}
            : { archivedBy: decoded.meta.archivedBy }),
          ...(decoded.meta.reason === undefined
            ? {}
            : { archiveReason: decoded.meta.reason }),
          ...(decoded.meta.originTier === undefined
            ? {}
            : { originTier: decoded.meta.originTier }),
          ...(decoded.meta.originTopic === undefined
            ? {}
            : { originTopic: decoded.meta.originTopic }),
        });
      }
    }
    return out;
  }

  /**
   * Aggregates entries across hot, topic, journal, and optionally archive tiers.
   * Deduplicates by note number with hot-layer precedence for crash recovery.
   */
  async allEntries(
    options: { includeArchived?: boolean } = {},
  ): Promise<StoredMemoryEntry[]> {
    const seen = new Set<number>();
    const out: StoredMemoryEntry[] = [];
    const pushUnique = (entries: readonly StoredMemoryEntry[]) => {
      for (const entry of entries) {
        if (seen.has(entry.num)) continue;
        seen.add(entry.num);
        out.push(entry);
      }
    };

    const hot = await this.readHot();
    pushUnique(hot.entries);

    const topics = await this.listTopics();
    for (const topic of topics) {
      const loaded = await this.readTopic(topic.slug);
      if (loaded !== undefined) pushUnique(loaded.entries);
    }

    const months = await this.listJournalMonths();
    for (const month of months) {
      const loaded = await this.readJournal(month);
      if (loaded !== undefined) pushUnique(loaded.entries);
    }

    if (options.includeArchived === true) {
      const archived = await this.listArchived();
      pushUnique(archived);
    }
    return out;
  }

  /** Looks up one entry by stable id across all tiers including archive. */
  async get(id: string): Promise<StoredMemoryEntry | undefined> {
    const num = this.parseId(id);
    if (num === undefined) return undefined;
    const all = await this.allEntries({ includeArchived: true });
    return all.find((entry) => entry.num === num);
  }

  /**
   * Keyword & CJK-bigram search across hot notes, topic files (including
   * frontmatter), journals, and optionally archive entries.
   */
  async search(
    query: string,
    options: {
      includeArchived?: boolean;
      limit?: number;
      tier?: MemoryTier;
      topic?: string;
    } = {},
  ): Promise<MemorySearchHit[]> {
    const tokens = tokenizeSearchQuery(query);
    if (
      tokens.rawLower.length === 0 ||
      (tokens.latin.length === 0 && tokens.cjkBigrams.length === 0)
    )
      return [];

    const topics = new Map((await this.listTopics()).map((t) => [t.slug, t]));
    const all = await this.allEntries({
      includeArchived: options.includeArchived === true,
    });
    const candidates = all.filter(
      (entry) =>
        (options.tier === undefined || entry.tier === options.tier) &&
        (options.topic === undefined || entry.topic === options.topic),
    );
    if (candidates.length === 0) return [];

    // Precompute lightweight document frequency (IDF) across candidates so rare
    // discriminating terms ("英文", "正文", "VACUUM") outrank ubiquitous terms ("PR", "必须").
    const prepared = candidates.map((entry) => {
      const textLower = entry.text.toLowerCase();
      const topicInfo =
        entry.topic === undefined ? undefined : topics.get(entry.topic);
      const metaLower =
        topicInfo === undefined
          ? ""
          : `${topicInfo.slug} ${topicInfo.title} ${topicInfo.triggers.join(" ")} ${topicInfo.summary}`.toLowerCase();
      return { entry, textLower, metaLower };
    });

    const docCount = prepared.length;
    const idfOf = (term: string): number => {
      let df = 0;
      for (const doc of prepared) {
        if (doc.textLower.includes(term) || doc.metaLower.includes(term))
          df += 1;
      }
      return Math.log(1 + docCount / (1 + df));
    };

    const latinIdf = new Map(tokens.latin.map((t) => [t, idfOf(t)]));
    const bigramIdf = new Map(tokens.cjkBigrams.map((bg) => [bg, idfOf(bg)]));
    const totalBigramIdf =
      tokens.cjkBigrams.reduce(
        (sum, bg) => sum + (bigramIdf.get(bg) ?? 1),
        0,
      ) || 1;

    const hits: MemorySearchHit[] = [];

    for (const { entry, textLower, metaLower } of prepared) {
      let score = 0;
      let matched = false;

      // Exact full-query substring match receives the highest boost.
      if (textLower.includes(tokens.rawLower)) {
        score += 10;
        matched = true;
      } else if (metaLower.includes(tokens.rawLower)) {
        score += 5;
        matched = true;
      }

      // Latin / numeric / symbol tokens weighted by IDF.
      let matchedLatin = 0;
      for (const term of tokens.latin) {
        const w = 1 + (latinIdf.get(term) ?? 1);
        const inText = textLower.includes(term);
        const inMeta = metaLower.includes(term);
        if (inText || inMeta) {
          matchedLatin += 1;
          matched = true;
          if (inText) score += 2.2 * w;
          if (inMeta) score += 0.7 * w;
        }
      }
      if (tokens.latin.length > 0 && matchedLatin === tokens.latin.length) {
        score += 4;
      }

      // CJK exact segments + IDF-weighted overlapping bigram coverage.
      for (const seg of tokens.cjkSegments) {
        if (seg.length < 2) continue;
        if (textLower.includes(seg)) {
          score += 4;
          matched = true;
        } else if (metaLower.includes(seg)) {
          score += 2;
          matched = true;
        }
      }

      if (tokens.cjkBigrams.length > 0) {
        let bigramTextWeight = 0;
        let bigramMetaWeight = 0;
        let hitCount = 0;
        for (const bg of tokens.cjkBigrams) {
          const w = bigramIdf.get(bg) ?? 1;
          if (textLower.includes(bg)) {
            bigramTextWeight += w;
            hitCount += 1;
          } else if (metaLower.includes(bg)) {
            bigramMetaWeight += w;
            hitCount += 1;
          }
        }
        const coverage = hitCount / tokens.cjkBigrams.length;
        // Require meaningful bigram coverage (>= 35%) when no full token matched,
        // avoiding noisy single-bigram false positives on long CJK queries.
        if (
          hitCount > 0 &&
          (matched || tokens.cjkBigrams.length <= 2 || coverage >= 0.35)
        ) {
          matched = true;
          score +=
            (bigramTextWeight / totalBigramIdf) * 8 +
            (bigramMetaWeight / totalBigramIdf) * 3;
        }
      }

      if (!matched) continue;

      if (entry.tier === "core") score += 2;
      else if (entry.tier === "topic") score += 1.5;
      else if (entry.tier === "archive") score -= 2;
      hits.push({ entry, score });
    }

    hits.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.entry.num - a.entry.num;
    });
    const limit = options.limit ?? 20;
    return hits.slice(0, Math.max(1, limit));
  }

  /**
   * Writes one note to `core`, `topic`, or `journal`, optionally archiving a
   * superseded note atomically under the same directory lock.
   */
  async write(input: WriteMemoryInput): Promise<WriteMemoryResult> {
    if (!isMemorySection(input.section)) {
      throw new TypeError(
        `memory section must be one of ${MEMORY_SECTIONS.join(" / ")}, got ${String(input.section)}`,
      );
    }
    const flat = flattenMemoryText(input.text);
    if (flat.length === 0) {
      throw new TypeError("memory text must not be empty");
    }
    if (input.allowLong !== true && flat.length > MAX_MEMORY_ENTRY_CHARS) {
      throw new RangeError(
        `memory entry exceeds ${MAX_MEMORY_ENTRY_CHARS} chars (got ${flat.length}); shorten it or split into a topic note`,
      );
    }
    const cleanTopic =
      input.target === "topic"
        ? normalizeTopicSlug(input.topic ?? "")
        : undefined;
    const date = input.date ?? todayDate();
    const author = input.author?.trim() || undefined;

    return withMemoryFileLock(this.fs, this.mainPath, async () => {
      // 1. Idempotent dedupe against active entries (skip when copying a known
      // note number across tiers during crash-safe consolidation/migration).
      if (input.preserveNum === undefined) {
        const active = await this.allEntries({ includeArchived: false });
        const duplicate = active.find(
          (entry) =>
            entry.text.trim() === flat &&
            (input.supersedes === undefined || entry.id !== input.supersedes),
        );
        if (duplicate !== undefined) {
          return { entry: duplicate, deduplicated: true };
        }
      }

      // 2. Allocate a number higher than every file in this scope (including archive).
      const nextNum = input.preserveNum ?? (await this.#computeNextNumLocked());

      // 3. Archive the superseded entry first so a crash never drops it.
      let superseded: StoredMemoryEntry | undefined;
      if (input.supersedes !== undefined) {
        superseded = await this.#archiveLocked(input.supersedes, {
          reason: `superseded by ${this.formatId(nextNum)}`,
          actor: author ?? "system",
          date,
        });
      }

      // 4. Persist to the target tier and refresh the hot index when needed.
      let created: StoredMemoryEntry;
      if (input.target === "core") {
        const raw = (await this.fs.readFile(this.mainPath)) ?? "";
        const doc = MemoryDocument.parse(raw);
        doc.ensureMinNext(nextNum);
        const useCore = doc.isV2();
        const added =
          input.preserveNum !== undefined
            ? (doc.addWithNum(
                {
                  section: input.section,
                  num: nextNum,
                  text: flat,
                  date,
                  ...(author === undefined ? {} : { author }),
                  ...(useCore ? { inCore: true } : {}),
                },
                useCore,
              ),
              {
                section: input.section,
                num: nextNum,
                text: flat,
                date,
                ...(author === undefined ? {} : { author }),
                ...(useCore ? { inCore: true } : {}),
              })
            : doc.add(input.section, flat, {
                date,
                ...(author === undefined ? {} : { author }),
                targetCore: useCore,
              })!;
        if (doc.changed) await this.fs.writeFile(this.mainPath, doc.render());
        created = this.#toEntry(added, { tier: "core", file: this.mainPath });
      } else if (input.target === "topic") {
        const slug = cleanTopic!;
        const file = this.topicPath(slug);
        const existingRaw = await this.fs.readFile(file);
        const { meta: rawMeta, body } = parseFrontmatter(existingRaw ?? "");
        const doc = MemoryDocument.parse(body);
        doc.ensureMinNext(nextNum);
        const note: MemoryNote = {
          section: input.section,
          num: nextNum,
          text: flat,
          date,
          ...(author === undefined ? {} : { author }),
        };
        if (!doc.addWithNum(note, false)) {
          return {
            entry: this.#toEntry(note, { tier: "topic", topic: slug, file }),
            deduplicated: true,
          };
        }
        const baseMeta = topicMetaFromRecord(slug, rawMeta, doc.notes());
        const updatedMeta: TopicMeta = {
          slug,
          title: input.topicTitle?.trim() || baseMeta.title,
          updated: date,
          triggers:
            input.topicTriggers !== undefined && input.topicTriggers.length > 0
              ? [...new Set([...baseMeta.triggers, ...input.topicTriggers])]
              : baseMeta.triggers,
          summary: input.topicSummary?.trim() || baseMeta.summary,
        };
        await this.fs.writeFile(file, renderTopicFile(updatedMeta, doc));
        if (input.skipIndexRebuild !== true) await this.#rebuildIndexLocked();
        created = this.#toEntry(note, { tier: "topic", topic: slug, file });
      } else {
        const month = monthOfDate(date);
        const file = this.journalPath(month);
        const raw =
          (await this.fs.readFile(file)) ??
          `# eta memory journal (${month})\n\n`;
        const doc = MemoryDocument.parse(raw);
        doc.ensureMinNext(nextNum);
        const note: MemoryNote = {
          section: input.section,
          num: nextNum,
          text: flat,
          date,
          ...(author === undefined ? {} : { author }),
        };
        if (!doc.addWithNum(note, false)) {
          return {
            entry: this.#toEntry(note, { tier: "journal", month, file }),
            deduplicated: true,
          };
        }
        await this.fs.writeFile(file, doc.render());
        if (input.skipIndexRebuild !== true) await this.#rebuildIndexLocked();
        created = this.#toEntry(note, { tier: "journal", month, file });
      }

      return {
        entry: created,
        deduplicated: false,
        ...(superseded === undefined ? {} : { superseded }),
      };
    });
  }

  /**
   * Soft-deletes one entry into `memory/_archive/<yyyy-mm>.md`.
   * Never touches `## pinned`; returns undefined if the id is not active.
   */
  async archive(
    id: string,
    options: { reason?: string; actor?: string; date?: string } = {},
  ): Promise<StoredMemoryEntry | undefined> {
    return withMemoryFileLock(this.fs, this.mainPath, () =>
      this.#archiveLocked(id, options),
    );
  }

  /** Restores one archived entry back to its original file and section. */
  async restore(id: string): Promise<StoredMemoryEntry | undefined> {
    return withMemoryFileLock(this.fs, this.mainPath, async () => {
      const num = this.parseId(id);
      if (num === undefined) return undefined;
      const archived = await this.listArchived();
      const target = archived.find((e) => e.num === num);
      if (target === undefined) return undefined;

      const originTier = target.originTier ?? "core";
      // 1. Write back to the original tier first.
      let restoredFile = this.mainPath;
      if (originTier === "topic" && target.originTopic !== undefined) {
        const slug = normalizeTopicSlug(target.originTopic);
        restoredFile = this.topicPath(slug);
        const existingRaw = await this.fs.readFile(restoredFile);
        const { meta, body } = parseFrontmatter(existingRaw ?? "");
        const doc = MemoryDocument.parse(body);
        doc.addWithNum(
          {
            section: target.section,
            num: target.num,
            text: target.text,
            ...(target.date === undefined ? {} : { date: target.date }),
            ...(target.author === undefined ? {} : { author: target.author }),
          },
          false,
        );
        const topicMeta = topicMetaFromRecord(slug, meta, doc.notes());
        await this.fs.writeFile(restoredFile, renderTopicFile(topicMeta, doc));
        await this.#rebuildIndexLocked();
      } else if (originTier === "journal") {
        const month = monthOfDate(target.date ?? todayDate());
        restoredFile = this.journalPath(month);
        const raw =
          (await this.fs.readFile(restoredFile)) ??
          `# eta memory journal (${month})\n\n`;
        const doc = MemoryDocument.parse(raw);
        doc.addWithNum(
          {
            section: target.section,
            num: target.num,
            text: target.text,
            ...(target.date === undefined ? {} : { date: target.date }),
            ...(target.author === undefined ? {} : { author: target.author }),
          },
          false,
        );
        await this.fs.writeFile(restoredFile, doc.render());
        await this.#rebuildIndexLocked();
      } else {
        const raw = (await this.fs.readFile(this.mainPath)) ?? "";
        const doc = MemoryDocument.parse(raw);
        doc.addWithNum(
          {
            section: target.section,
            num: target.num,
            text: target.text,
            ...(target.date === undefined ? {} : { date: target.date }),
            ...(target.author === undefined ? {} : { author: target.author }),
          },
          doc.isV2(),
        );
        await this.fs.writeFile(this.mainPath, doc.render());
      }

      // 2. Remove from the archive file afterwards.
      const archiveRaw = (await this.fs.readFile(target.file)) ?? "";
      const archiveDoc = MemoryDocument.parse(archiveRaw);
      if (archiveDoc.remove(target.num)) {
        await this.fs.writeFile(target.file, archiveDoc.render());
      }

      return {
        id: target.id,
        num: target.num,
        scope: this.scope,
        tier: originTier,
        ...(target.originTopic === undefined
          ? {}
          : { topic: target.originTopic }),
        file: restoredFile,
        section: target.section,
        text: target.text,
        ...(target.date === undefined ? {} : { date: target.date }),
        ...(target.author === undefined ? {} : { author: target.author }),
      };
    });
  }

  /** Rebuilds `## index` deterministically from current `topics/` and recent `journal/` files. */
  async rebuildIndex(): Promise<string[]> {
    return withMemoryFileLock(this.fs, this.mainPath, () =>
      this.#rebuildIndexLocked(),
    );
  }

  /** Prunes archive entries older than `trashDays`; returns count removed. */
  async pruneArchive(
    trashDays = DEFAULT_TRASH_DAYS,
    now = new Date(),
  ): Promise<number> {
    if (trashDays <= 0) return 0;
    const cutoffMs = now.getTime() - trashDays * 24 * 60 * 60 * 1000;
    return withMemoryFileLock(this.fs, this.mainPath, async () => {
      const months = (await this.fs.listFileNames(this.archiveDir))
        .filter((name) => name.endsWith(".md"))
        .map((name) => name.slice(0, -3))
        .filter((month) => MONTH_RE.test(month));
      let pruned = 0;
      for (const month of months) {
        const file = this.archivePath(month);
        const raw = await this.fs.readFile(file);
        if (raw === undefined) continue;
        const doc = MemoryDocument.parse(raw);
        let touched = false;
        for (const note of doc.notes()) {
          const { meta } = decodeArchiveText(note.text);
          const dateStr = meta.archivedAt ?? `${month}-01`;
          const parsedMs = Date.parse(dateStr);
          if (!Number.isNaN(parsedMs) && parsedMs < cutoffMs) {
            if (doc.remove(note.num)) {
              pruned += 1;
              touched = true;
            }
          }
        }
        if (touched) await this.fs.writeFile(file, doc.render());
      }
      return pruned;
    });
  }

  async #computeNextNumLocked(): Promise<number> {
    const raw = (await this.fs.readFile(this.mainPath)) ?? "";
    let next = MemoryDocument.parse(raw).nextNum();
    const all = await this.allEntries({ includeArchived: true });
    for (const entry of all) {
      if (entry.num >= next) next = entry.num + 1;
    }
    return next;
  }

  async #archiveLocked(
    id: string,
    options: { reason?: string; actor?: string; date?: string },
  ): Promise<StoredMemoryEntry | undefined> {
    const num = this.parseId(id);
    if (num === undefined) return undefined;

    // Only active tiers are archivable; ## pinned is never touched.
    const active = await this.allEntries({ includeArchived: false });
    const found = active.find((e) => e.num === num);
    if (found === undefined) return undefined;

    const archivedAt = options.date ?? todayDate();
    const month = monthOfDate(archivedAt);
    const archiveFile = this.archivePath(month);

    // 1. Persist to archive first (idempotent; crash-safe).
    const archiveRaw =
      (await this.fs.readFile(archiveFile)) ??
      `# eta memory archive (${month})\n\n`;
    const archiveDoc = MemoryDocument.parse(archiveRaw);
    const encoded = encodeArchiveText(found.text, {
      archivedAt,
      archivedBy: options.actor ?? "system",
      originTier:
        found.tier === "core" ||
        found.tier === "topic" ||
        found.tier === "journal"
          ? found.tier
          : "core",
      ...(found.topic === undefined ? {} : { originTopic: found.topic }),
      ...(options.reason === undefined ? {} : { reason: options.reason }),
    });
    archiveDoc.addWithNum(
      {
        section: found.section,
        num: found.num,
        text: encoded,
        ...(found.date === undefined ? {} : { date: found.date }),
        ...(found.author === undefined ? {} : { author: found.author }),
      },
      false,
    );
    await this.fs.writeFile(archiveFile, archiveDoc.render());

    // 2. Remove from the source file afterwards.
    if (found.tier === "topic" && found.topic !== undefined) {
      const raw = (await this.fs.readFile(found.file)) ?? "";
      const { meta, body } = parseFrontmatter(raw);
      const doc = MemoryDocument.parse(body);
      if (doc.remove(found.num)) {
        const updatedMeta = topicMetaFromRecord(found.topic, meta, doc.notes());
        updatedMeta.updated = archivedAt;
        await this.fs.writeFile(found.file, renderTopicFile(updatedMeta, doc));
        await this.#rebuildIndexLocked();
      }
    } else {
      const raw = (await this.fs.readFile(found.file)) ?? "";
      const doc = MemoryDocument.parse(raw);
      if (doc.remove(found.num)) {
        await this.fs.writeFile(found.file, doc.render());
        if (found.tier === "journal") await this.#rebuildIndexLocked();
      }
    }

    return {
      ...found,
      tier: "archive",
      file: archiveFile,
      month,
      archivedAt,
      archivedBy: options.actor ?? "system",
      ...(options.reason === undefined
        ? {}
        : { archiveReason: options.reason }),
      originTier:
        found.tier === "core" ||
        found.tier === "topic" ||
        found.tier === "journal"
          ? found.tier
          : "core",
      ...(found.topic === undefined ? {} : { originTopic: found.topic }),
    };
  }

  async #rebuildIndexLocked(): Promise<string[]> {
    const lines: string[] = [];
    const topics = await this.listTopics();
    for (const topic of topics) {
      if (topic.count === 0) continue;
      const trig =
        topic.triggers.length > 0
          ? ` [${topic.triggers.slice(0, 6).join(", ")}]`
          : "";
      lines.push(
        `- [topics/${topic.slug}.md] ${topic.count} notes (${topic.updated}): ${topic.summary}${trig} -> memory_read("${topic.slug}")`,
      );
    }

    // Index only the 2 most recent journal months to keep the index bounded.
    const months = (await this.listJournalMonths()).slice(0, 2);
    for (const month of months) {
      const journal = await this.readJournal(month);
      if (journal === undefined || journal.entries.length === 0) continue;
      const latest = journal.entries.at(-1)!;
      const hint =
        latest.text.length > 48 ? `${latest.text.slice(0, 48)}…` : latest.text;
      lines.push(
        `- [journal/${month}.md] ${journal.entries.length} notes: recent workflow log (e.g. ${hint}) -> memory_search`,
      );
    }

    const raw = (await this.fs.readFile(this.mainPath)) ?? "";
    const doc = MemoryDocument.parse(raw);
    if (raw.trim().length === 0 && lines.length === 0) return lines;
    if (lines.length > 0) doc.ensureV2Header();
    doc.setIndex(lines);
    if (doc.changed) await this.fs.writeFile(this.mainPath, doc.render());
    return lines;
  }

  #toEntry(
    note: MemoryNote,
    extra: {
      tier: MemoryTier;
      file: string;
      topic?: string;
      month?: string;
    },
  ): StoredMemoryEntry {
    return {
      id: this.formatId(note.num),
      num: note.num,
      scope: this.scope,
      tier: extra.tier,
      ...(extra.topic === undefined ? {} : { topic: extra.topic }),
      ...(extra.month === undefined ? {} : { month: extra.month }),
      file: extra.file,
      section: note.section,
      text: note.text,
      ...(note.date === undefined ? {} : { date: note.date }),
      ...(note.author === undefined ? {} : { author: note.author }),
    };
  }
}
