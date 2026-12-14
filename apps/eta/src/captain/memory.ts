import type { Database } from "bun:sqlite";
import type { AgentStore } from "../agents/store";
import type { ConversationStore } from "../conversations/store";
import type { ProjectStore } from "../projects/store";
import type { MemorySection } from "./memory-file";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  MemoryDocument,
  memoryFileLabel,
  MemoryStore,
  nodeMemoryFs,
  updateMemoryFile,
} from "@eta/harness";
import { agentHome } from "../agents/store";
import { fileEntries, fileEntry } from "./memory-file";

export interface CaptainMemoryItem {
  id: string;
  agentId: string;
  text: string;
  source: string | null;
  conversationId: string | null;
  path: string | null;
  section: string | null;
  deletedAt: number | null;
}

const archiveId = (agentId: string, memoryId: string): string =>
  `${agentId}:${memoryId}`;

/**
 * Captain's memory governance view over an agent's private layer
 * (`agent_home/.eta/`) and every project layer (`<project>/.eta/`) the agent
 * participates in, spanning hot `MEMORY.md`, `memory/topics/*.md`, and
 * `memory/journal/*.md`.
 */
export class CaptainMemory {
  readonly #db: Database;
  readonly #dataDir: string;
  readonly #agents: AgentStore;
  readonly #projects: ProjectStore;
  readonly #conversations: ConversationStore;

  constructor(options: {
    db: Database;
    dataDir?: string | undefined;
    /** Kept for callers that used the earlier name; dataDir is the correct root. */
    home?: string | undefined;
    agents: AgentStore;
    projects: ProjectStore;
    conversations: ConversationStore;
  }) {
    this.#db = options.db;
    this.#dataDir = options.dataDir ?? options.home ?? "";
    this.#agents = options.agents;
    this.#projects = options.projects;
    this.#conversations = options.conversations;
  }

  async list(
    agentId: string,
    options: { query?: string; includeDeleted?: boolean } = {},
  ): Promise<CaptainMemoryItem[]> {
    if (this.#agents.get(agentId) === undefined)
      throw new Error(`no such agent: ${agentId}`);
    const files = await this.#files(agentId);
    const query = options.query?.trim().toLowerCase() ?? "";
    const archived = options.includeDeleted ? this.#archived(agentId) : [];
    return [...files, ...archived].filter(
      (item) => query === "" || item.text.toLowerCase().includes(query),
    );
  }

  async softDelete(agentId: string, id: string, actorAgentId: string) {
    const all = await this.list(agentId, { includeDeleted: false });
    const item = all.find((entry) => entry.id === id);
    if (item === undefined) throw new Error("no such memory");
    if (item.path === null) throw new Error("memory service is not configured");
    const path = item.path;
    const fs = nodeMemoryFs();

    // Notes in layered sub-files (`topics/` or `journal/`) go through MemoryStore
    // so they are also archived under `memory/_archive/` and the index stays in sync.
    const isSubTier =
      path.includes("/memory/topics/") ||
      path.includes("\\memory\\topics\\") ||
      path.includes("/memory/journal/") ||
      path.includes("\\memory\\journal\\");

    if (isSubTier) {
      const mainPath = this.#mainPathOf(path);
      const store = new MemoryStore({
        fs,
        mainPath,
        label: memoryFileLabel(mainPath, ""),
        scope: item.source === "agent" ? "agent" : "project",
      });
      const entries = await store.allEntries({ includeArchived: false });
      const matched = entries.find(
        (candidate) =>
          candidate.file === path &&
          fileEntry(path, {
            section: candidate.section,
            num: candidate.num,
            text: candidate.text,
          }).id === id,
      );
      if (matched === undefined) throw new Error("no such memory");
      this.#recordArchiveRow(
        agentId,
        id,
        path,
        matched.section,
        matched.text,
        actorAgentId,
      );
      const archived = await store.archive(matched.id, {
        reason: `deleted by ${actorAgentId}`,
        actor: actorAgentId,
      });
      if (archived === undefined) throw new Error("no such memory");
      return;
    }

    // Hot MEMORY.md uses updateMemoryFile directly, preserving exact file layout.
    const removed = await updateMemoryFile(fs, path, (document) => {
      const note = document
        .notes()
        .find((candidate) => fileEntry(path, candidate).id === id);
      if (note === undefined) return false;
      // Record before writing so a crash leaves the note in both places, never neither.
      this.#recordArchiveRow(
        agentId,
        id,
        path,
        note.section,
        note.text,
        actorAgentId,
      );
      return document.remove(note.num);
    });
    if (!removed) throw new Error("no such memory");
  }

  async restore(agentId: string, id: string) {
    const row = this.#db
      .query<
        {
          id: string;
          path: string;
          /** The archive only holds sections written from parsed entries. */
          section: MemorySection;
          text: string;
          restored_at: number | null;
        },
        [string, string]
      >(
        `SELECT id, path, section, text, restored_at
           FROM captain_memory_archive
          WHERE id = ? AND agent_id = ?`,
      )
      .get(archiveId(agentId, id), agentId);
    if (row !== null) {
      if (row.restored_at !== null) return;
      const fs = nodeMemoryFs();
      const isSubTier =
        row.path.includes("/memory/topics/") ||
        row.path.includes("\\memory\\topics\\") ||
        row.path.includes("/memory/journal/") ||
        row.path.includes("\\memory\\journal\\");

      if (isSubTier) {
        const mainPath = this.#mainPathOf(row.path);
        const store = new MemoryStore({
          fs,
          mainPath,
          label: memoryFileLabel(mainPath, ""),
          scope: "project",
        });
        const archived = await store.listArchived();
        const hit = archived.find(
          (entry) => entry.section === row.section && entry.text === row.text,
        );
        if (hit !== undefined) {
          await store.restore(hit.id);
        } else {
          await updateMemoryFile(fs, mainPath, (document) =>
            document.add(row.section, row.text),
          );
        }
      } else {
        await updateMemoryFile(fs, row.path, (document) =>
          document.add(row.section, row.text),
        );
      }

      this.#db
        .query(
          "UPDATE captain_memory_archive SET restored_at = ? WHERE id = ? AND agent_id = ?",
        )
        .run(Date.now(), archiveId(agentId, id), agentId);
      return;
    }
    throw new Error("no such memory");
  }

  #recordArchiveRow(
    agentId: string,
    id: string,
    path: string,
    section: MemorySection,
    text: string,
    actorAgentId: string,
  ): void {
    this.#db.transaction(() => {
      this.#db
        .query(
          `INSERT INTO captain_memory_archive
             (id, agent_id, path, section, text, deleted_by, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             agent_id = excluded.agent_id,
             path = excluded.path,
             section = excluded.section,
             text = excluded.text,
             deleted_by = excluded.deleted_by,
             deleted_at = excluded.deleted_at,
             restored_at = NULL`,
        )
        .run(
          archiveId(agentId, id),
          agentId,
          path,
          section,
          text,
          actorAgentId,
          Date.now(),
        );
    })();
  }

  #mainPathOf(subFile: string): string {
    const marker = subFile.includes("\\memory\\") ? "\\memory\\" : "/memory/";
    const idx = subFile.lastIndexOf(marker);
    if (idx < 0) return subFile;
    return join(subFile.slice(0, idx), "MEMORY.md");
  }

  async #files(agentId: string): Promise<CaptainMemoryItem[]> {
    const paths = new Map<string, "agent" | "project">();
    const agent = this.#agents.get(agentId);
    if (agent !== undefined)
      paths.set(
        join(agentHome(this.#dataDir, agentId), ".eta", "MEMORY.md"),
        "agent",
      );
    for (const project of this.#projects.list()) {
      if (project.kind === "agent_home" && project.ownerAgentId === agentId)
        paths.set(join(project.path, ".eta", "MEMORY.md"), "agent");
      const used = this.#conversations
        .list()
        .some(
          (conversation) =>
            conversation.projectId === project.id &&
            this.#conversations
              .participants(conversation.id)
              .some((participant) => participant.agentId === agentId),
        );
      if (used && !paths.has(join(project.path, ".eta", "MEMORY.md")))
        paths.set(join(project.path, ".eta", "MEMORY.md"), "project");
    }

    const fs = nodeMemoryFs();
    const items: CaptainMemoryItem[] = [];
    for (const [mainPath, source] of paths) {
      // 1. Hot MEMORY.md
      const text = await readFile(mainPath, "utf8").catch(() => undefined);
      if (text !== undefined) {
        for (const entry of fileEntries(mainPath, MemoryDocument.parse(text))) {
          items.push({
            id: entry.id,
            agentId,
            text: entry.text,
            source,
            conversationId: null,
            path: mainPath,
            section: entry.section,
            deletedAt: null,
          });
        }
      }

      // 2. Layered topics/*.md and journal/*.md
      const store = new MemoryStore({
        fs,
        mainPath,
        label: memoryFileLabel(mainPath, ""),
        scope: source,
      });
      for (const topic of await store.listTopics()) {
        const loaded = await store.readTopic(topic.slug);
        if (loaded === undefined) continue;
        for (const entry of loaded.entries) {
          const hashed = fileEntry(entry.file, {
            section: entry.section,
            num: entry.num,
            text: entry.text,
          });
          items.push({
            id: hashed.id,
            agentId,
            text: entry.text,
            source,
            conversationId: null,
            path: entry.file,
            section: entry.section,
            deletedAt: null,
          });
        }
      }
      for (const month of await store.listJournalMonths()) {
        const loaded = await store.readJournal(month);
        if (loaded === undefined) continue;
        for (const entry of loaded.entries) {
          const hashed = fileEntry(entry.file, {
            section: entry.section,
            num: entry.num,
            text: entry.text,
          });
          items.push({
            id: hashed.id,
            agentId,
            text: entry.text,
            source,
            conversationId: null,
            path: entry.file,
            section: entry.section,
            deletedAt: null,
          });
        }
      }
    }
    return items;
  }

  #archived(agentId: string): CaptainMemoryItem[] {
    return this.#db
      .query<
        {
          id: string;
          path: string;
          /** The archive only holds sections written from parsed entries. */
          section: MemorySection;
          text: string;
          deleted_at: number;
        },
        [string]
      >(
        `SELECT id, path, section, text, deleted_at
           FROM captain_memory_archive
          WHERE agent_id = ? AND restored_at IS NULL
          ORDER BY deleted_at DESC`,
      )
      .all(agentId)
      .map((row) => ({
        id: row.id.includes(":")
          ? row.id.slice(row.id.indexOf(":") + 1)
          : row.id,
        agentId,
        text: row.text,
        source: "project",
        conversationId: null,
        path: row.path,
        section: row.section,
        deletedAt: row.deleted_at,
      }));
  }
}
