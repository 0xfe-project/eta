/**
 * Background consolidation and v1 -> v2 migration for layered memory stores.
 *
 * Design invariant ("fixed code rules, model judgment inside them"):
 * - `## pinned` is byte-identical before and after consolidation.
 * - No entry is ever silently dropped: every displaced hot entry either moves
 *   to a topic file, moves to a monthly journal, or lands in `memory/_archive/`
 *   with an explicit reason.
 * - Crash-safe write ordering: write all destination files (`topics/`, `journal/`,
 *   `_archive/`) before atomically replacing `MEMORY.md` and rebuilding `## index`.
 * - Works deterministically with zero LLM calls, or accepts an optional model
 *   classifier callback to assign semantic topic slugs and supersede duplicates.
 */

import type { MemoryNote } from "./memory-document";
import type { MemoryStore } from "./memory-store";
import {
  AGENT_HOT_CAP,
  AGENT_SOFT_CAP,
  PROJECT_HOT_CAP,
  PROJECT_SOFT_CAP,
} from "./memory";
import { flattenMemoryText, MemoryDocument } from "./memory-document";
import { withMemoryFileLock } from "./memory-file";
import {
  DEFAULT_TRASH_DAYS,
  normalizeTopicSlug,
  todayDate,
  TOPIC_SLUG_RE,
} from "./memory-store";

export interface ConsolidateOptions {
  /** Trigger consolidation even when the hot file is below the soft cap. */
  force?: boolean | undefined;
  /** Override the soft trigger threshold (chars). */
  softCap?: number | undefined;
  /** Override the target hot file size after consolidation (chars). */
  targetCap?: number | undefined;
  /** Retention window for pruning `memory/_archive/` (days, default 30). */
  trashDays?: number | undefined;
  /** Optional model callback for semantic topic grouping and supersession. */
  call?:
    | ((systemPrompt: string, prompt: string) => Promise<string>)
    | undefined;
  /** Date stamp for archived/moved entries (defaults to today). */
  date?: string | undefined;
  /** Actor name recorded in archive metadata. */
  actor?: string | undefined;
}

export interface ConsolidateResult {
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

interface ModelConsolidationPlan {
  keep_core_nums?: number[];
  move_to_topic?: {
    num: number;
    topic: string;
    title?: string;
    summary?: string;
    triggers?: string[];
  }[];
  move_to_journal?: number[];
  archive?: { num: number; reason?: string }[];
}

const CONSOLIDATE_SYSTEM_PROMPT =
  "You organize an overflowing project memory file into compact core notes, subsystem topics, episodic journal logs, and archived obsolete notes. Output strictly valid JSON.";

function buildConsolidationPrompt(
  notes: readonly MemoryNote[],
  existingTopics: readonly { slug: string; summary: string }[],
  targetKeepCount: number,
): string {
  const topicList =
    existingTopics.length === 0
      ? "(none yet)"
      : existingTopics.map((t) => `- ${t.slug}: ${t.summary}`).join("\n");
  const noteList = notes
    .map(
      (n) =>
        `- [${n.num}] (${n.section}${n.date ? `, ${n.date}` : ""}) ${n.text}`,
    )
    .join("\n");
  return `Classify the notes below so only the most important ~${targetKeepCount} project-wide rules stay in core.
Move subsystem-specific durable rules into kebab-case topic slugs (reuse existing slugs where appropriate).
Move time-bound task/PR progress or branch/commit handoffs into journal.
Archive entries that are clearly superseded by a newer note in the list.

Existing topics:
${topicList}

Notes:
${noteList}

Output ONLY a JSON object:
{
  "keep_core_nums": [1, 2],
  "move_to_topic": [{"num": 3, "topic": "im-channels", "title": "IM Channels", "summary": "...", "triggers": ["telegram"]}],
  "move_to_journal": [4],
  "archive": [{"num": 5, "reason": "superseded by #12"}]
}`;
}

/**
 * Deterministic fallback classifier: groups obvious time-bound task/PR status
 * lines into journal, subsystem-matching notes into topic slugs, and older
 * overflow notes into `legacy-notes` so nothing is ever lost.
 */
function deterministicClassify(
  note: MemoryNote,
):
  | { dest: "journal" }
  | { dest: "topic"; slug: string; title: string; triggers: string[] } {
  const lower = note.text.toLowerCase();
  if (
    /\bpr\s*#\d+/i.test(note.text) ||
    /\bhead\s+[0-9a-f]{7,}/i.test(note.text) ||
    /cherry-pick|rebase|pack\d+|未推送|未验证|提交到\s*eta\//i.test(note.text)
  ) {
    return { dest: "journal" };
  }
  if (
    /\b(?:telegram|weixin|wechat|discord|send_file|post_in_group)\b|微信|社交账号|渠道|镜像/.test(
      lower,
    )
  ) {
    return {
      dest: "topic",
      slug: "im-channels",
      title: "IM Channels",
      triggers: ["telegram", "weixin", "discord", "send_file", "mirror"],
    };
  }
  if (
    /\b(?:draft_task|task_card|worktree|taskthread|finish_task)\b|任务|看板/.test(
      lower,
    )
  ) {
    return {
      dest: "topic",
      slug: "tasks-workflow",
      title: "Tasks & Board Workflow",
      triggers: ["draft_task", "task", "worktree", "board"],
    };
  }
  if (
    /\b(?:nsh|wasm-bindgen|dockerfile|ci|workflow|release|github|migration|sqlite|knip)\b|迁移|打包/.test(
      lower,
    )
  ) {
    return {
      dest: "topic",
      slug: "build-release-ci",
      title: "Build, Migrations & CI",
      triggers: ["nsh", "ci", "release", "migration", "pr"],
    };
  }
  if (
    /\b(?:sidebar|composer|fold|processbox|ui|avatar|panel|dropdown|actionmenu|rstest)\b|侧栏|头像|折叠|弹窗|设置/.test(
      lower,
    )
  ) {
    return {
      dest: "topic",
      slug: "client-ui",
      title: "Client UI & Interactions",
      triggers: ["ui", "sidebar", "composer", "fold", "panel"],
    };
  }
  return {
    dest: "topic",
    slug: `archived-${note.section}s`,
    title: `Overflow ${note.section} notes`,
    triggers: [note.section],
  };
}

/**
 * Consolidates an overflowing hot `MEMORY.md` into `topics/`, `journal/`, and
 * `_archive/`, preserving `## pinned` byte-for-byte and keeping every note
 * accounted for.
 */
export async function consolidateMemory(
  store: MemoryStore,
  options: ConsolidateOptions = {},
): Promise<ConsolidateResult> {
  const softCap =
    options.softCap ??
    (store.scope === "agent" ? AGENT_SOFT_CAP : PROJECT_SOFT_CAP);
  const targetCap =
    options.targetCap ??
    (store.scope === "agent" ? AGENT_HOT_CAP : PROJECT_HOT_CAP);
  const date = options.date ?? todayDate();
  const actor = options.actor ?? "consolidate";

  const initialRaw = (await store.fs.readFile(store.mainPath)) ?? "";
  const beforeChars = initialRaw.length;
  if (options.force !== true && beforeChars <= softCap) {
    return {
      ran: false,
      reason: "below soft cap",
      beforeChars,
      afterChars: beforeChars,
      keptInCore: MemoryDocument.parse(initialRaw).notes().length,
      movedToTopics: 0,
      movedToJournal: 0,
      archived: 0,
      prunedArchive: 0,
      indexLines: MemoryDocument.parse(initialRaw).indexLines().length,
    };
  }

  // Optional model classification runs outside the write lock so slow LLM calls
  // never block concurrent readers or writers.
  const preDoc = MemoryDocument.parse(initialRaw);
  const preNotes = preDoc.notes();
  let modelPlan: ModelConsolidationPlan | undefined;
  if (options.call !== undefined && preNotes.length > 0) {
    try {
      const existingTopics = await store.listTopics();
      const targetKeep = Math.max(5, Math.min(20, Math.floor(targetCap / 250)));
      const rawReply = await options.call(
        CONSOLIDATE_SYSTEM_PROMPT,
        buildConsolidationPrompt(preNotes, existingTopics, targetKeep),
      );
      const match = /\{[\s\S]*\}/.exec(rawReply);
      if (match !== null) {
        modelPlan = JSON.parse(match[0]) as ModelConsolidationPlan;
      }
    } catch {
      // Fall back cleanly to deterministic classification on model/parse errors.
      modelPlan = undefined;
    }
  }

  // Build lookup maps from the optional model plan.
  const topicAssignments = new Map<
    number,
    { slug: string; title?: string; summary?: string; triggers?: string[] }
  >();
  const journalNums = new Set<number>(modelPlan?.move_to_journal ?? []);
  const archiveReasons = new Map<number, string>();
  const keepSet = new Set<number>(modelPlan?.keep_core_nums ?? []);

  for (const item of modelPlan?.move_to_topic ?? []) {
    if (typeof item.num === "number" && typeof item.topic === "string") {
      const slug = item.topic.trim().toLowerCase();
      if (TOPIC_SLUG_RE.test(slug)) {
        topicAssignments.set(item.num, {
          slug,
          ...(item.title ? { title: item.title } : {}),
          ...(item.summary ? { summary: item.summary } : {}),
          ...(Array.isArray(item.triggers) ? { triggers: item.triggers } : {}),
        });
      }
    }
  }
  for (const item of modelPlan?.archive ?? []) {
    if (typeof item.num === "number") {
      archiveReasons.set(item.num, item.reason?.trim() || "consolidated");
    }
  }

  // Re-read inside the directory lock so hand edits made during model inference
  // are preserved cleanly.
  const planned = await withMemoryFileLock(
    store.fs,
    store.mainPath,
    async () => {
      const raw = (await store.fs.readFile(store.mainPath)) ?? "";
      const doc = MemoryDocument.parse(raw);
      const pinnedBefore = doc.pinnedLines();
      const notes = doc.notes();
      if (notes.length === 0) {
        return {
          kept: [] as MemoryNote[],
          toTopics: [] as {
            note: MemoryNote;
            slug: string;
            title?: string;
            summary?: string;
            triggers?: string[];
          }[],
          toJournal: [] as MemoryNote[],
          toArchive: [] as { note: MemoryNote; reason: string }[],
          pinnedBefore,
        };
      }

      // Compute how many bytes of newest core notes fit comfortably under targetCap
      // (reserving headroom for pinned + index).
      const pinnedChars = pinnedBefore.reduce((s, l) => s + l.length + 1, 0);
      const coreBudget = Math.max(1_200, targetCap - pinnedChars - 2_200);

      const toTopics: {
        note: MemoryNote;
        slug: string;
        title?: string;
        summary?: string;
        triggers?: string[];
      }[] = [];
      const toJournal: MemoryNote[] = [];
      const toArchive: { note: MemoryNote; reason: string }[] = [];
      const candidatesForCore: MemoryNote[] = [];

      for (const note of notes) {
        const archiveReason = archiveReasons.get(note.num);
        if (archiveReason !== undefined) {
          toArchive.push({ note, reason: archiveReason });
          continue;
        }
        const assignedTopic = topicAssignments.get(note.num);
        if (assignedTopic !== undefined) {
          toTopics.push({ note, ...assignedTopic });
          continue;
        }
        if (journalNums.has(note.num)) {
          toJournal.push(note);
          continue;
        }
        candidatesForCore.push(note);
      }

      // Fit core candidates within coreBudget, prioritizing explicit keepSet and
      // newest notes; overflow deterministically into topics/journal so no note is lost.
      const sortedCandidates = [...candidatesForCore].sort((a, b) => {
        const ka = keepSet.has(a.num) ? 1 : 0;
        const kb = keepSet.has(b.num) ? 1 : 0;
        if (ka !== kb) return ka - kb;
        return a.num - b.num;
      });

      const kept: MemoryNote[] = [];
      let used = 0;
      const overflow: MemoryNote[] = [];
      for (let i = sortedCandidates.length - 1; i >= 0; i -= 1) {
        const note = sortedCandidates[i]!;
        const cost = note.text.length + 40;
        if (used + cost <= coreBudget) {
          kept.unshift(note);
          used += cost;
        } else {
          overflow.unshift(note);
        }
      }

      for (const note of overflow) {
        const classified = deterministicClassify(note);
        if (classified.dest === "journal") {
          toJournal.push(note);
        } else {
          toTopics.push({
            note,
            slug: classified.slug,
            title: classified.title,
            triggers: classified.triggers,
          });
        }
      }

      return { kept, toTopics, toJournal, toArchive, pinnedBefore };
    },
  );

  // Crash-safe step 1: write all displaced entries to topics/, journal/, _archive/
  // BEFORE removing them from MEMORY.md.
  let movedToTopics = 0;
  for (const item of planned.toTopics) {
    const res = await store.write({
      target: "topic",
      topic: normalizeTopicSlug(item.slug),
      topicTitle: item.title,
      topicSummary: item.summary,
      topicTriggers: item.triggers,
      section: item.note.section,
      text: flattenMemoryText(item.note.text),
      date: item.note.date ?? date,
      author: item.note.author ?? actor,
      allowLong: true,
      preserveNum: item.note.num,
      skipIndexRebuild: true,
    });
    if (!res.deduplicated) movedToTopics += 1;
  }

  let movedToJournal = 0;
  for (const note of planned.toJournal) {
    const res = await store.write({
      target: "journal",
      section: note.section,
      text: flattenMemoryText(note.text),
      date: note.date ?? date,
      author: note.author ?? actor,
      allowLong: true,
      preserveNum: note.num,
      skipIndexRebuild: true,
    });
    if (!res.deduplicated) movedToJournal += 1;
  }

  let archived = 0;
  for (const item of planned.toArchive) {
    const res = await store.archive(store.formatId(item.note.num), {
      reason: item.reason,
      actor,
      date,
    });
    if (res !== undefined) archived += 1;
  }

  // Crash-safe step 2: rewrite MEMORY.md to remove displaced notes, keep ## pinned
  // intact, and convert to v2 core/index layout.
  const displacedNums = new Set<number>([
    ...planned.toTopics.map((i) => i.note.num),
    ...planned.toJournal.map((n) => n.num),
    ...planned.toArchive.map((i) => i.note.num),
  ]);

  await withMemoryFileLock(store.fs, store.mainPath, async () => {
    const raw = (await store.fs.readFile(store.mainPath)) ?? "";
    const doc = MemoryDocument.parse(raw);
    const pinnedNow = doc.pinnedLines();
    // Hard invariant: ## pinned must never be altered by consolidation.
    if (
      pinnedNow.length !== planned.pinnedBefore.length ||
      pinnedNow.some((line, idx) => line !== planned.pinnedBefore[idx])
    ) {
      throw new Error(
        "consolidation aborted: ## pinned changed unexpectedly while consolidating",
      );
    }
    doc.ensureV2Header();
    for (const num of displacedNums) {
      doc.remove(num);
    }
    // Migrate remaining kept notes into ## core if the file was still v1.
    const remaining = doc.notes();
    for (const note of remaining) {
      if (note.inCore === true) continue;
      doc.remove(note.num);
      doc.addWithNum({ ...note, inCore: true }, true);
    }
    if (doc.changed) await store.fs.writeFile(store.mainPath, doc.render());
  });

  // Crash-safe step 3: rebuild deterministic ## index and lazily prune old archive entries.
  const indexLines = await store.rebuildIndex();
  const prunedArchive = await store.pruneArchive(
    options.trashDays ?? DEFAULT_TRASH_DAYS,
  );
  const afterRaw = (await store.fs.readFile(store.mainPath)) ?? "";

  return {
    ran: true,
    beforeChars,
    afterChars: afterRaw.length,
    keptInCore: MemoryDocument.parse(afterRaw).notes().length,
    movedToTopics,
    movedToJournal,
    archived,
    prunedArchive,
    indexLines: indexLines.length,
  };
}
