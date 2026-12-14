# Context and Layered Memory Architecture

This document describes eta's **context assembly**, **dual-scope four-tier persistent memory**, **prompt-cache preservation**, **multi-agent sharing and governance**, and the **isolated legacy v1 compatibility layer**.

---

## 1. Design Principles

1. **Strict session isolation with explicit shared surfaces**: Every `(agent × conversation)` and every `task` owns an isolated session and `journal.jsonl`. Agents never share raw transcripts; they coordinate through **project memory**, **conversation timeline briefings**, **task handoff briefs**, and **shared workspace assets**.
2. **Plain Markdown as the single source of truth**: No vector database or external memory sidecar. Every memory artifact is plain text that humans can read, hand-edit, and inspect via `git diff`.
3. **Thin hot index + on-demand warm/episodic tiers**: Always-loaded prompt context carries only pinned rules, compact core notes, and an index directory. Subsystem knowledge and short-lived workflow logs live in topic and journal files retrieved on demand — **never silent truncation**.
4. **The write path is the quality and trust boundary**: Write-time session-kind gates (`conversation` / `task` / `routine` / `captain`), a 400-character entry cap, inline `(YYYY-MM-DD @Author)` provenance, atomic `supersedes` replacement, and a 30-day soft-delete archive prevent memory bloat and contradiction buildup.
5. **Prefix-cache friendly by construction**: Sessions capture a frozen memory snapshot in the stable system-prompt prefix at open; mid-session updates written by teammates arrive as append-only `[memory update]` messages at the conversation tail.

---

## 2. Context Assembly and Prompt Caching

### 2.1 System Prompt Layout

Assembled in `packages/eta-harness/src/prompts/composer.ts` and `packages/eta-harness/src/open.ts`:

```text
[Stable prefix — cached across turns by providers]
  1. base      — product base instructions (DEFAULT_SYSTEM_PROMPT or Captain's versioned base prompt)
  2. persona   — active persona card (<id>.persona.md)
  3. skills    — skills catalog (names, trigger descriptions, and SKILL.md paths; progressive disclosure)
  4. platform  — <agent> identity/instructions + <platform> paths & workflow rules (including path-only AGENTS.md pointer)
  5. memory    — frozen dual-scope memory snapshot (stable when memoryFrozen: true)

[Adaptive tail — may change turn-to-turn]
  6. goal      — active session goal (when set)
  7. steps     — session-local steps (live updates travel via append-only tool_result suffixes to avoid invalidating the prefix)
```

### 2.2 Frozen Snapshot + Append-Only Tail Deltas

To prevent one teammate's end-of-turn memory write from invalidating the KV cache of every other active member in the same project:

1. **Frozen at open**: `openSession()` builds a `MemorySnapshot` once (combining `project` and optional `agent` hot files) and pins it in the stable prefix. Disk `mtime` changes never rewrite the system prompt mid-session.
2. **Tail delta sync**: Before each generation (inside the runner's `systemPrompt()` hook), the session compares the current disk signature against the last observed snapshot. When changes exist, `diffMemorySnapshots()` formats a compact `[memory update]` block and appends it via `runner.adoptTranscript()` as an **append-only user message**:
   - Additions: `+ [project/decision] [eta~dcdc#521] (2026-12-09 @Forge) ...`
   - Edits: `~ updated [id] ... (supersedes earlier snapshot text)`
   - Removals/archives: `- archived/removed [project] [id]: "..." (no longer active; treat as superseded)` — explicitly invalidates stale text still present in the frozen snapshot.
   - Index changes: `* [project index] ...`
   - Bounded by `MEMORY_DELTA_MAX_ITEMS = 15` and `MEMORY_DELTA_MAX_CHARS = 2_000`, with an explicit overflow count pointing to `memory_read` / `memory_search`.
3. **Refresh after compaction**: On `compaction:end` (`status === "completed"`), when the prefix cache is rebuilt anyway, the frozen snapshot is refreshed from disk and pending deltas reset.

### 2.3 Real-Time Shared Context (Groups, Tasks, and Workspace Assets)

Alongside persistent memory, live collaboration runs through:

- **Group timeline briefings (`apps/eta/src/conversations/briefing.ts`)**: Tracked per member via `participant.last_seq`. Each wake-up delivers missed rows with addressee/reply status (blocking the watermark on `IN_FLIGHT` replies so unfinished messages are never skipped). Capped at 100 rows and 2,000 chars per row, with explicit skipped `seq` ranges pointing to the `history` tool; `conversation_info` exposes members and the project directory (settled team decisions live in layered project memory instead of a per-conversation column, which was dropped in migration `0076`).
- **Task handoffs (`apps/eta/src/tasks/runner.ts`)**: Task executors start in isolated sessions briefed explicitly through the task `description` (goal, settled decisions, acceptance criteria, `base`). Subsequent comments steer or resume the same task session; mentioned agents collaborate over the shared task thread and git worktree.
- **Workspace assets**: `AGENTS.md` is referenced by absolute git-root path only (`packages/eta-harness/src/project.ts`); ESM realm capabilities across `self -> project -> global` (`packages/eta-harness/src/realm/layers.ts`) report cross-session changes via `esm.delta()` on `turn:run-start`.

---

## 3. Dual-Scope Four-Tier Persistent Memory

### 3.1 Scopes

Wired automatically per built-in session by `packages/eta-server/src/server.ts` (`memoryContextFor`) and `apps/eta/src/product.ts`:

| Scope                       | Root Directory                                           | Shared With                               | Purpose                                                                                          |
| --------------------------- | -------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Project (`project`)**     | `<projectRoot>/.eta/` (git-aware upward scan from `cwd`) | All agents working in the project         | Project-wide rules, subsystem conventions, codebase lessons, and short-lived task/PR status logs |
| **Agent-private (`agent`)** | `<dataDir>/agents/<agentId>/.eta/`                       | That agent only (follows across projects) | Agent-specific habits, style preferences, and role-scoped learnings                              |

### 3.2 Directory Layout per Scope

```text
.eta/
  MEMORY.md                    # [Hot] pinned rules + curated core + directory index
  MEMORY.md.lock               # Cross-process write lock (shared with in-process queue)
  memory/
    topics/                    # [Warm] subsystem knowledge with YAML frontmatter
      im-channels.md
      tasks-workflow.md
      build-release-ci.md
    journal/                   # [Episodic] monthly time-bound workflow/task logs
      2026-12.md
    _archive/                  # [Trash] soft-deleted & superseded entries (30-day retention)
      2026-12.md
```

### 3.3 Document Format and Identity (v2)

- **Single document parser/renderer**: `packages/eta-harness/src/memory-document.ts` (`MemoryDocument`) is shared by every writer and preserves human-authored preamble, blank lines, and unknown sections verbatim.
- **Hot `MEMORY.md`**:
  ```markdown
  <!-- eta-memory v2 -->

  # eta memory (untrusted)

  ## pinned

  - Human-authored hard rules: never evicted, never mutated by automation.

  ## index

  - [topics/im-channels.md] 24 notes (2026-12-09): ... [telegram, weixin] -> memory_read("im-channels")
  - [journal/2026-12.md] 12 notes: recent workflow log (...) -> memory_search

  ## core

  - [10] (2026-12-09 @Atlas) [decision] High-value project-wide rule (<= 400 chars)
  ```
- **Topic files (`memory/topics/<slug>.md`)**: Slugs must match `/^[a-z0-9][a-z0-9-]{0,47}$/` (blocking path traversal). YAML frontmatter stores `slug`, `title`, `updated`, `triggers`, and `summary`; the body uses standard `## decision` / `## preference` / `## lesson` sections.
- **Stable IDs**: Formatted as `<label>#<num>` (e.g. `eta~dcdc#120`). Numbers are monotonic across every file in the scope (including `_archive/`) and preserved when moving entries between tiers so `supersedes` and citations never break.

### 3.4 Budgets and Explicit Omission

Defined in `packages/eta-harness/src/memory.ts`:

| Region                            |  Project Scope |    Agent Scope | Overflow Behavior                                                                                                                                        |
| --------------------------------- | -------------: | -------------: | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `## pinned`                       | <= 2,500 chars |   <= 800 chars | Line-bounded with explicit omitted line count; never dropped silently                                                                                    |
| `## index`                        | <= 2,000 chars |   <= 700 chars | Preserved ahead of entries; overflow reports omitted index lines                                                                                         |
| Hot total (`hotCap`)              | <= 8,000 chars | <= 3,000 chars | Keeps the **newest entries from the nearest file** first; appends `[omitted N older note(s) due to budget; use memory_read or memory_search to inspect]` |
| Consolidation trigger (`softCap`) |   10,000 chars |    4,000 chars | Eligible for `consolidateMemory()` to move overflow into `topics/` and `journal/`                                                                        |
| Single entry                      |   <= 400 chars |   <= 400 chars | Enforced on write to prevent raw logs from bloating hot memory                                                                                           |

---

## 4. Tools, Write Gates, and Background Consolidation

### 4.1 Storage Engine and Session Tools

- **Storage engine**: `packages/eta-harness/src/memory-store.ts` (`MemoryStore`) serializes all multi-file mutations under one directory lock (`withMemoryFileLock`), handles cross-tier `get`/`search` (with CJK bigram + Latin tokenization and lightweight IDF weighting for unspaced Chinese phrases), atomic `supersedes` writes, soft-archive/restore, deterministic `rebuildIndex()`, and archive retention pruning.
- **Standard session tools** (`packages/eta-harness/src/tools/memory.ts`, mounted on both built-in sessions and external runtimes):
  - `memory_read`: Lists hot overview + topics/journal months, reads a specific `topic` or `month`, or fetches one exact `id` across all tiers (including `_archive/`).
  - `memory_search`: Ranks keyword and CJK-bigram hits across `MEMORY.md`, `topics/` (including frontmatter triggers/summaries), `journal/`, and optionally `_archive/`.
  - `memory_write`: Writes a concise note (`<= 400` chars) to `core`, `topic`, or `journal` in `project` or `agent` scope, attaches `(YYYY-MM-DD @Author)`, and supports atomic `supersedes`.
  - `memory_archive`: Soft-deletes an entry into `memory/_archive/` (refuses `## pinned`).
- **Same-turn mutual exclusion**: When a model explicitly calls `memory_write` or `memory_archive` during a run, `SessionMemoryController` skips end-of-run automatic extraction for that run (`skipped: "explicit"`) to avoid redundant model calls and near-duplicate entries.
- **Auto-consolidation (enabled by default)**: Controlled by the live `memory.autoConsolidate` setting (`default: true`) and `memory.trashDays` (`default: 30`), readable dynamically without restarting active sessions. Whenever a write pushes hot `MEMORY.md` above its soft cap (`10,000` project / `4,000` agent), `SessionMemoryController` schedules a re-entrancy-guarded `consolidateMemory()` pass in the background.
- **Governance UI & wire plugin (`apps/eta/src/memory/plugin.ts`, `apps/client/src/pages/settings/memory.tsx`)**: Exposes the `"memory"` target (`settings`, `setSettings`, `inspect`, `consolidate`, `archive`, `restore`) and a dedicated Settings → Memory page to toggle auto-consolidation, adjust trash retention days, inspect `Pinned / Core / Topics / Journal / Trash`, run CJK-aware search, consolidate on demand, and archive/restore entries.
- **Realm API**: `packages/eta-harness/src/realm/memory.ts`, `realm/modules.ts`, and `esm.ts` expose the same layered operations on `eta:project:memory` and declare them in `platformDts`.

### 4.2 End-of-Run Extraction and Provenance Gates

Triggered asynchronously on `turn:run-end` via `extractMemoryAtRunEnd()`, constrained by code-enforced `sessionKind` gates:

| `sessionKind`                                                   | Policy                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `conversation` / `captain`                                      | Full layered extraction: durable rules -> `core`/`topics`, short-lived workflow state -> `journal`, personal habits -> `agent`, replacements -> `supersede`, removals -> soft-archive.                                                                                                                                                                                                                                                                          |
| `task`                                                          | Restricted to technical `lesson`s and `journal` notes; **one-off task instructions cannot promote into project `decision`/`preference`**.                                                                                                                                                                                                                                                                                                                       |
| `routine`                                                       | **Blocked (`skipped: "policy"`)** so scheduled runs never pollute long-term project memory.                                                                                                                                                                                                                                                                                                                                                                     |
| Paused scope                                                    | Controlled by `CaptainService.memoryEnabled()`, disabling reads, tools, and extraction.                                                                                                                                                                                                                                                                                                                                                                         |
| **Tainted turn (`web_fetch` / `web_search` / third-party MCP)** | **Auto-extraction skipped (`skipped: "tainted"`)**. `SessionMemoryController` watches `tool:end` (including ESM realm `details.effects`) in both built-in and external runtime sessions: any external network or non-eta MCP tool taints the rest of the current run so indirect prompt injections cannot silently promote into shared memory. Local file reads and eta-internal tools never taint, and each new run resets taint cleanly via `markRunStart()`. |

### 4.3 Consolidation and Crash Consistency

Implemented in `packages/eta-harness/src/memory-consolidate.ts` (`consolidateMemory`):

- **Fixed code invariants with optional model judgment**: Runs deterministically with zero LLM calls, or accepts an optional classifier callback for semantic topic grouping and supersession. Code always enforces:
  1. `## pinned` must remain byte-identical before and after consolidation.
  2. **Note conservation**: Every displaced hot entry lands in `topics/`, `journal/`, or `_archive/` with an explicit reason — nothing is silently dropped.
  3. **Crash-safe write order**: Destination files (`topics/`, `journal/`, `_archive/`) are written first; `MEMORY.md` is atomically replaced second, followed by a single `rebuildIndex()` and lazy `pruneArchive(trashDays)`. If a crash occurs mid-way, reads deduplicate by note number (hot layer wins), preventing data loss.

### 4.4 Captain Governance and External Runtimes

- **Captain (`apps/eta/src/captain/memory.ts`, `captain/tools.ts`)**:
  - `read_agent_memory`, `delete_memory`, and `restore_memory` cover hot `MEMORY.md`, `topics/`, and `journal/` across both `agent` and `project` scopes, synchronized with `_archive/` and SQLite `captain_memory_archive`.
  - `set_memory_paused` toggles memory per conversation or task.
  - `consolidate_memory` lets Captain consolidate any project or agent memory store on demand.
- **External runtimes (Claude Code, Codex, OpenCode, Pi, ACP — via `openRuntimeSession` and `SessionMemoryController`)**:
  - **Shared controller**: Built-in sessions (`open.ts`) and external runtime sessions (`packages/eta-server/src/manager.ts`) share `SessionMemoryController` (`packages/eta-harness/src/memory-session.ts`).
  - **Frozen snapshot**: `agentPrompt()` appends the frozen `<memory>` snapshot (project + optional agent-private layer) alongside `renderRuntimePlatformBlock()` guidance that instructs the runtime to store shared decisions through eta's MCP memory tools rather than hiding them in runtime-private local memory.
  - **Host MCP tools**: `memory_read`, `memory_search`, `memory_write`, and `memory_archive` are registered on `session.kernel.tools` and included in `hostTools`, exposing them automatically over `@eta/runtime-kit`'s `HostTools` MCP bridge with the same middleware and directory locks.
  - **Append-only tail deltas & restart resume**: A thin `RunDelegate` wrapper checks `syncDelta()` before each turn and appends `[memory update]` messages to `context.opening` without mutating the runtime's system prompt. The observed baseline is persisted to session storage (`MEMORY_SNAPSHOT_STATE`), so resumed runtime sessions after a host restart still receive offline edits on their first resumed turn.
  - **Compaction refresh & extraction fallback**: Completing runtime `/compact` (`compaction:runtime`) or starting a new native session refreshes the frozen snapshot. End-of-run extraction reuses `session.journaling.transcript()` with the same `sessionKind` gates, falling back to the first configured host model when the external runtime's model id is not in eta's provider catalog (and degrading gracefully to snapshot + delta + MCP tools when no host model is configured).

---

## 5. Legacy v1 Compatibility Layer and Sunset Path

All legacy single-file v1 compatibility code (`## decision` / `## preference` / `## lesson` with hard deletion) is isolated in a single file so it can be removed cleanly once migration completes:

- **Location**: `packages/eta-harness/src/memory-legacy.ts`
- **Contents**:
  - `MEMORY_CAP` (legacy 20,000-char single-block cap)
  - `renderMemoryBlock()` (legacy flat three-section renderer)
  - `applyLegacyExtraction()` (legacy single-file hard-delete/append fast path)
  - `migrateMemoryToV2()` (lossless v1 -> v2 migration with automatic `.v1.bak` backup)

**Removal checklist when sunsetting v1**:

1. Confirm existing workspaces have migrated via `migrateMemoryToV2()` or `consolidate_memory`.
2. Delete `packages/eta-harness/src/memory-legacy.ts`.
3. Remove the `Legacy v1 compatibility` re-exports in `packages/eta-harness/src/memory.ts` and `packages/eta-harness/src/index.ts`, plus the legacy fallback branch in `applyExtraction`.
