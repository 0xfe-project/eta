/**
 * The artifacts' rows: what exists, which versions it has, and which of them are shared. The
 * bytes are files (`service.ts`); a row is written only once its files are there.
 */
import type { TaskArtifactRef } from "@eta/client-contracts";
import type { Database } from "bun:sqlite";
import { ArtifactError } from "./files";

export interface ArtifactRecord {
  id: string;
  title: string;
  publisherAgentId: string | null;
  taskId: string | null;
  conversationId: string | null;
  routineRun: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface VersionRecord {
  id: string;
  artifactId: string;
  number: number;
  /** The kind that judged it and answers for it (`kinds/`). */
  kind: string;
  /** What that kind stored when it was published, as JSON. */
  manifest: string;
  files: number;
  bytes: number;
  size: number;
  createdAt: number;
}

export interface ShareRecord {
  token: string;
  versionId: string;
  createdAt: number;
}

interface ArtifactRow {
  id: string;
  title: string;
  publisher_agent: string | null;
  task_id: string | null;
  conversation_id: string | null;
  routine_run: string | null;
  created_at: number;
  updated_at: number;
}

interface VersionRow {
  id: string;
  artifact_id: string;
  number: number;
  kind: string;
  manifest: string;
  files: number;
  bytes: number;
  size: number;
  created_at: number;
}

interface ShareRow {
  token: string;
  version_id: string;
  created_at: number;
}

const artifactOf = (row: ArtifactRow): ArtifactRecord => ({
  id: row.id,
  title: row.title,
  publisherAgentId: row.publisher_agent,
  taskId: row.task_id,
  conversationId: row.conversation_id,
  routineRun: row.routine_run,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const versionOf = (row: VersionRow): VersionRecord => ({
  id: row.id,
  artifactId: row.artifact_id,
  number: row.number,
  kind: row.kind,
  manifest: row.manifest,
  files: row.files,
  bytes: row.bytes,
  size: row.size,
  createdAt: row.created_at,
});

const shareOf = (row: ShareRow): ShareRecord => ({
  token: row.token,
  versionId: row.version_id,
  createdAt: row.created_at,
});

export class ArtifactStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Newest first. */
  list(): ArtifactRecord[] {
    return this.#db
      .query<ArtifactRow, []>(
        "SELECT * FROM scoped_artifact ORDER BY updated_at DESC, created_at DESC, id",
      )
      .all()
      .map(artifactOf);
  }

  get(id: string): ArtifactRecord | undefined {
    const row = this.#db
      .query<ArtifactRow, [string]>(
        "SELECT * FROM scoped_artifact WHERE id = ?",
      )
      .get(id);
    return row === null ? undefined : artifactOf(row);
  }

  /** Use the task's current group, not the group recorded when a version was published. */
  conversationOfTask(taskId: string): string | null {
    return (
      this.#db
        .query<{ conversation_id: string | null }, [string]>(
          "SELECT conversation_id FROM task WHERE id = ?",
        )
        .get(taskId)?.conversation_id ?? null
    );
  }

  /** Scope title matching to one publisher's task, or conversation if not on a task. */
  named(
    title: string,
    agent: string,
    task: string | null,
    conversation: string | null,
    explicit = false,
  ): ArtifactRecord[] {
    if (task === null && conversation === null) return [];
    return this.#db
      .query<
        ArtifactRow,
        [
          string,
          string,
          string | null,
          string | null,
          boolean,
          string | null,
          string | null,
        ]
      >(
        `SELECT * FROM scoped_artifact WHERE title = ? AND publisher_agent = ? AND
          ((task_id IS ? AND (task_id IS NOT NULL OR conversation_id IS ?)) OR
           (? AND conversation_id = ? AND (task_id IS NULL OR ? IS NULL)))`,
      )
      .all(title, agent, task, conversation, explicit, conversation, task)
      .map(artifactOf);
  }

  /** Every version of every artifact, newest first within an artifact. */
  versions(): VersionRecord[] {
    return this.#db
      .query<VersionRow, []>(
        "SELECT * FROM artifact_version ORDER BY artifact_id, number DESC",
      )
      .all()
      .map(versionOf);
  }

  versionsOf(artifactId: string): VersionRecord[] {
    return this.#db
      .query<VersionRow, [string]>(
        "SELECT * FROM artifact_version WHERE artifact_id = ? ORDER BY number DESC",
      )
      .all(artifactId)
      .map(versionOf);
  }

  versionById(id: string): VersionRecord | undefined {
    const row = this.#db
      .query<VersionRow, [string]>(
        "SELECT * FROM artifact_version WHERE id = ?",
      )
      .get(id);
    return row === null ? undefined : versionOf(row);
  }

  version(artifactId: string, number: number): VersionRecord | undefined {
    const row = this.#db
      .query<VersionRow, [string, number]>(
        "SELECT * FROM artifact_version WHERE artifact_id = ? AND number = ?",
      )
      .get(artifactId, number);
    return row === null ? undefined : versionOf(row);
  }

  nextNumber(artifactId: string): number {
    return (
      this.#db
        .query<{ n: number }, [string]>(
          "SELECT COALESCE(MAX(number), 0) + 1 AS n FROM artifact_version WHERE artifact_id = ?",
        )
        .get(artifactId)?.n ?? 1
    );
  }

  /**
   * Record a published version, and the artifact it belongs to when it is the first, in one
   * write. `taskId` links an existing artifact to a task when given.
   */
  addVersion(input: {
    artifact: {
      id: string;
      title: string;
      publisherAgentId: string | null;
      taskId: string | null;
      conversationId: string | null;
      routineRun: string | null;
    };
    isNew: boolean;
    version: Omit<VersionRecord, "createdAt">;
  }): void {
    const now = Date.now();
    const { artifact, version } = input;
    this.#db.transaction(() => {
      // Files were collected asynchronously. A move during that handoff must not silently
      // deliver them to a different audience. A deleted task is rejected by the foreign key.
      if (
        artifact.taskId !== null &&
        this.#db
          .query("SELECT 1 FROM task WHERE id = ? AND conversation_id IS NOT ?")
          .get(artifact.taskId, artifact.conversationId)
      )
        throw new ArtifactError(
          "the task's group changed; check the destination and retry publishing",
        );
      if (input.isNew) {
        this.#db
          .query(
            `INSERT INTO artifact (id, title, publisher_agent, task_id, conversation_id, routine_run, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            artifact.id,
            artifact.title,
            artifact.publisherAgentId,
            artifact.taskId,
            artifact.taskId === null ? artifact.conversationId : null,
            artifact.routineRun,
            now,
            now,
          );
      } else {
        this.#db
          .query(
            "UPDATE artifact SET title = ?, task_id = ?, conversation_id = ?, updated_at = ? WHERE id = ?",
          )
          .run(
            artifact.title,
            artifact.taskId,
            artifact.taskId === null ? artifact.conversationId : null,
            now,
            artifact.id,
          );
      }
      this.#db
        .query(
          `INSERT INTO artifact_version (id, artifact_id, number, kind, manifest, files, bytes, size, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          version.id,
          version.artifactId,
          version.number,
          version.kind,
          version.manifest,
          version.files,
          version.bytes,
          version.size,
          now,
        );
    })();
  }

  /** Delete an artifact; its versions and their shares go with it. */
  remove(id: string): boolean {
    return (
      this.#db.query("DELETE FROM artifact WHERE id = ?").run(id).changes > 0
    );
  }

  /** Explicit existing evidence may be a task's own, or an unassigned artifact of its current group. */
  reviewEvidence(
    taskId: string,
    artifactId: string,
  ): TaskArtifactRef | undefined {
    return (
      this.#db
        .query<TaskArtifactRef, [string, string]>(
          `SELECT a.id AS artifactId, a.title, v.number AS version
         FROM task t JOIN artifact a JOIN artifact_version v ON v.artifact_id = a.id
        WHERE t.id = ? AND a.id = ? AND
          (a.task_id = t.id OR (a.task_id IS NULL AND a.conversation_id = t.conversation_id))
        ORDER BY v.number DESC LIMIT 1`,
        )
        .get(taskId, artifactId) ?? undefined
    );
  }

  citingTasks(artifactId: string): string[] {
    return this.#db
      .query<{ task_id: string }, [string]>(
        "SELECT DISTINCT task_id FROM submitted_artifact WHERE artifact_id = ?",
      )
      .all(artifactId)
      .map((row) => row.task_id);
  }

  /** Only receipts in the returning group can regain a report when its owning task is deleted. */
  tasksRegainingEvidence(owner: string, conversation: string): string[] {
    return this.#db
      .query<{ task_id: string }, [string, string, string]>(
        `SELECT DISTINCT e.task_id FROM artifact a
         JOIN submitted_artifact e ON e.artifact_id = a.id
         JOIN task t ON t.id = e.task_id
        WHERE a.task_id = ? AND e.task_id <> ? AND t.conversation_id = ?`,
      )
      .all(owner, owner, conversation)
      .map((row) => row.task_id);
  }

  latestOfTask(taskId: string): TaskArtifactRef[] {
    return this.#db
      .query<{ id: string; title: string; version: number }, [string, string]>(
        `WITH refs AS (
           SELECT a.id, a.title, v.number, a.created_at FROM artifact a
             JOIN artifact_version v ON v.artifact_id = a.id WHERE a.task_id = ?
           UNION ALL
           SELECT a.id, e.title, v.number, a.created_at FROM submitted_artifact e
             JOIN task t ON t.id = e.task_id JOIN artifact a ON a.id = e.artifact_id
               AND a.task_id IS NULL AND a.conversation_id = t.conversation_id
             JOIN artifact_version v ON v.artifact_id = a.id AND v.number = e.number
            WHERE e.task_id = ?)
         SELECT id, title, MAX(number) AS version FROM refs GROUP BY id ORDER BY created_at, id`,
      )
      .all(taskId, taskId)
      .map((row) => ({
        artifactId: row.id,
        title: row.title,
        version: row.version,
      }));
  }

  /* ---------------------------------------------------------------- shares */

  /** Every share that has not been taken back. */
  liveShares(): ShareRecord[] {
    return this.#db
      .query<ShareRow, []>(
        "SELECT * FROM artifact_share WHERE revoked_at IS NULL ORDER BY created_at",
      )
      .all()
      .map(shareOf);
  }

  /** A share by its token, if it has not been taken back. */
  liveShare(token: string): ShareRecord | undefined {
    const row = this.#db
      .query<ShareRow, [string]>(
        "SELECT * FROM artifact_share WHERE token = ? AND revoked_at IS NULL",
      )
      .get(token);
    return row === null ? undefined : shareOf(row);
  }

  liveShareOf(versionId: string): ShareRecord | undefined {
    const row = this.#db
      .query<ShareRow, [string]>(
        "SELECT * FROM artifact_share WHERE version_id = ? AND revoked_at IS NULL",
      )
      .get(versionId);
    return row === null ? undefined : shareOf(row);
  }

  addShare(token: string, versionId: string): ShareRecord {
    const now = Date.now();
    this.#db
      .query(
        "INSERT INTO artifact_share (token, version_id, created_at) VALUES (?, ?, ?)",
      )
      .run(token, versionId, now);
    return { token, versionId, createdAt: now };
  }

  /** Take back a version's shares, for good. False when it had none. */
  revokeShares(versionId: string): boolean {
    return (
      this.#db
        .query(
          "UPDATE artifact_share SET revoked_at = ? WHERE version_id = ? AND revoked_at IS NULL",
        )
        .run(Date.now(), versionId).changes > 0
    );
  }
}
