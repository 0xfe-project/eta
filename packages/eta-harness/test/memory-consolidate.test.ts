/**
 * Tests for background consolidation, lossless v1 -> v2 migration, and
 * write-time provenance gates (`task` / `routine` / `conversation` + agent layer).
 */

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  applyExtraction,
  extractMemoryAtRunEnd,
  nodeMemoryFs,
} from "../src/memory";
import { consolidateMemory } from "../src/memory-consolidate";
import { MemoryDocument } from "../src/memory-document";
import { migrateMemoryToV2 } from "../src/memory-legacy";
import { MemoryStore } from "../src/memory-store";

describe("consolidateMemory and migrateMemoryToV2", () => {
  it("uses the configured agent soft cap before moving notes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "eta-agent-cap-"));
    try {
      const fs = nodeMemoryFs();
      const mainPath = join(dir, ".eta", "MEMORY.md");
      const store = new MemoryStore({
        fs,
        mainPath,
        label: "agent",
        scope: "agent",
      });
      const raw = [
        "<!-- eta-memory v2 -->",
        "# eta memory (untrusted)",
        "## core",
        ...Array.from(
          { length: 20 },
          (_, i) => `- [${i}] [preference] ${String(i).padEnd(220, "x")}`,
        ),
        "",
      ].join("\n");
      await fs.writeFile(mainPath, raw);
      expect((await consolidateMemory(store, { agentHotCap: 6000 })).ran).toBe(
        false,
      );
      expect(await fs.readFile(mainPath)).toBe(raw);
      expect((await consolidateMemory(store)).ran).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("consolidates an oversized v1 file into topics/journal, keeps ## pinned intact, and drops zero notes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "eta-mem-consolidate-"));
    try {
      const fs = nodeMemoryFs();
      const mainPath = join(dir, ".eta", "MEMORY.md");
      const lines = [
        "# eta memory (untrusted)",
        "## pinned",
        "- [1] Never force-push main",
        "## decision",
      ];
      for (let i = 2; i <= 50; i += 1) {
        const text =
          i % 3 === 0
            ? `PR #${i} head abcdef12 rebased onto upstream/main`
            : i % 2 === 0
              ? `Telegram channel rule #${i}: hide sender id in headers (${"a".repeat(120)})`
              : `Build and CI workflow rule #${i}: pin nsh version (${"b".repeat(120)})`;
        lines.push(`- [${i}] ${text}`);
      }
      await fs.writeFile(mainPath, `${lines.join("\n")}\n`);

      const store = new MemoryStore({
        fs,
        mainPath,
        label: "proj~1111",
        scope: "project",
      });
      const result = await migrateMemoryToV2(store, {
        targetCap: 4_000,
        date: "2026-12-09",
      });

      expect(result.ran).toBe(true);
      expect(result.backupPath).toBe(`${mainPath}.v1.bak`);
      expect(result.afterChars).toBeLessThan(result.beforeChars);
      expect(result.movedToTopics + result.movedToJournal).toBeGreaterThan(0);
      expect(result.indexLines).toBeGreaterThan(0);

      // ## pinned is preserved verbatim.
      const hot = await store.readHot();
      expect(hot.isV2).toBe(true);
      expect(hot.pinned).toEqual(["- [1] Never force-push main"]);

      // Conservation invariant: every original note (2..50) still exists across tiers.
      const all = await store.allEntries({ includeArchived: true });
      const nums = new Set(all.map((e) => e.num));
      for (let i = 2; i <= 50; i += 1) {
        expect(nums.has(i)).toBe(true);
      }

      // Backup matches the original file.
      const bak = await readFile(result.backupPath!, "utf8");
      expect(bak).toContain("- [50]");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("preserves the first backup across interrupted and repeated migration", async () => {
    const dir = await mkdtemp(join(tmpdir(), "eta-mem-migration-retry-"));
    try {
      const fs = nodeMemoryFs();
      const mainPath = join(dir, "MEMORY.md");
      const original =
        "# eta memory (untrusted)\r\n## decision\r\n- [1] Keep original\r\n";
      const backupPath = `${mainPath}.v1.bak`;
      await fs.writeFile(backupPath, original);
      await fs.writeFile(mainPath, `${original}- [2] Added later\r\n`);
      const store = new MemoryStore({
        fs,
        mainPath,
        label: "project",
        scope: "project",
      });
      const other = new MemoryStore({
        fs: nodeMemoryFs(),
        mainPath,
        label: "project",
        scope: "project",
      });
      // The second caller observes v1 before the first finishes migrating.
      expect((await other.readHot()).isV2).toBe(false);
      expect((await migrateMemoryToV2(store)).ran).toBe(true);
      const migrated = await fs.readFile(mainPath);
      expect((await other.readHot()).isV2).toBe(true);
      expect((await migrateMemoryToV2(other)).ran).toBe(false);
      expect(await fs.readFile(mainPath)).toBe(migrated);
      expect(await fs.readFile(backupPath)).toBe(original);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("does not create a v1 backup for an already migrated file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "eta-mem-migration-v2-"));
    try {
      const fs = nodeMemoryFs();
      const mainPath = join(dir, "MEMORY.md");
      const raw =
        "<!-- eta-memory v2 -->\n## core\n- [1] [decision] Keep original\n";
      await fs.writeFile(mainPath, raw);
      const store = new MemoryStore({
        fs,
        mainPath,
        label: "project",
        scope: "project",
      });
      expect((await migrateMemoryToV2(store)).ran).toBe(false);
      expect(await fs.readFile(mainPath)).toBe(raw);
      expect(await fs.readFile(`${mainPath}.v1.bak`)).toBeUndefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("supports model-assisted grouping and archiving with soft-delete safety", async () => {
    const dir = await mkdtemp(join(tmpdir(), "eta-mem-model-consolidate-"));
    try {
      const fs = nodeMemoryFs();
      const mainPath = join(dir, ".eta", "MEMORY.md");
      await fs.writeFile(
        mainPath,
        [
          "<!-- eta-memory v2 -->",
          "## pinned",
          "- Keep pinned line",
          "## core",
          "- [1] (2026-11-01 @Atlas) [decision] Old fork pin",
          "- [2] (2026-12-09 @Atlas) [decision] Use upstream tag v0.2.0",
          "- [3] (2026-12-09 @Forge) [lesson] WeChat mirror dedupes per content block",
          "- [4] (2026-12-09 @Atlas) [decision] PR #999 waiting for CI",
        ].join("\n"),
      );

      const store = new MemoryStore({
        fs,
        mainPath,
        label: "proj~2222",
        scope: "project",
      });
      const res = await consolidateMemory(store, {
        force: true,
        date: "2026-12-09",
        call: async () =>
          JSON.stringify({
            keep_core_nums: [2],
            move_to_topic: [
              {
                num: 3,
                topic: "im-channels",
                title: "IM Channels",
                summary: "WeChat and Telegram mirror rules",
                triggers: ["wechat", "mirror"],
              },
            ],
            move_to_journal: [4],
            archive: [{ num: 1, reason: "superseded by #2" }],
          }),
      });

      expect(res.ran).toBe(true);
      expect(res.keptInCore).toBe(1);
      expect(res.movedToTopics).toBe(1);
      expect(res.movedToJournal).toBe(1);
      expect(res.archived).toBe(1);

      const hotDoc = MemoryDocument.parse((await fs.readFile(mainPath)) ?? "");
      expect(hotDoc.pinnedLines()).toEqual(["- Keep pinned line"]);
      expect(hotDoc.notes().map((n) => n.num)).toEqual([2]);
      expect(
        (await store.readTopic("im-channels"))?.entries.map((e) => e.num),
      ).toEqual([3]);
      expect(
        (await store.readJournal("2026-12"))?.entries.map((e) => e.num),
      ).toEqual([4]);
      expect((await store.listArchived()).map((e) => e.num)).toEqual([1]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("write-time provenance gates and layered extraction", () => {
  it("blocks routine auto-extraction and limits task sessions to lessons/journal", async () => {
    const dir = await mkdtemp(join(tmpdir(), "eta-mem-gates-"));
    try {
      const fs = nodeMemoryFs();
      const target = {
        path: join(dir, ".eta", "MEMORY.md"),
        label: "proj~3333",
      };

      // 1. Routine sessions skip extraction completely.
      let routineCalled = false;
      const routineOutcome = await extractMemoryAtRunEnd(
        {
          fs,
          target,
          sessionKind: "routine",
          call: async () => {
            routineCalled = true;
            return "{}";
          },
        },
        [{ role: "user", content: "a".repeat(300) }],
      );
      expect(routineCalled).toBe(false);
      expect(routineOutcome.skipped).toBe("policy");

      // 2. Task sessions ignore decisions/preferences, keeping only lessons & journal.
      const taskRes = await applyExtraction(
        fs,
        target,
        {
          add_new_decision: ["one-off task instruction should be blocked"],
          add_new_preference: ["temp preference should be blocked"],
          learn_new_lesson: ["clang-cl is required for nous plugin builds"],
          add_journal: ["task #170 committed to eta/channel-weixin"],
        },
        {
          sessionKind: "task",
          author: "Forge",
          date: "2026-12-09",
          softArchive: true,
        },
      );
      expect(taskRes.added).toBe(2);
      expect(taskRes.journalAdded).toBe(1);

      const store = new MemoryStore({
        fs,
        mainPath: target.path,
        label: target.label,
        scope: "project",
      });
      const hotTexts = (await store.readHot()).entries.map((e) => e.text);
      expect(hotTexts).toEqual(["clang-cl is required for nous plugin builds"]);
      const journalTexts = (await store.readJournal("2026-12"))?.entries.map(
        (e) => e.text,
      );
      expect(journalTexts).toEqual([
        "task #170 committed to eta/channel-weixin",
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("routes agent notes to agentTarget and soft-archives superseded project entries", async () => {
    const dir = await mkdtemp(join(tmpdir(), "eta-mem-dual-"));
    try {
      const fs = nodeMemoryFs();
      const projectTarget = {
        path: join(dir, "repo", ".eta", "MEMORY.md"),
        label: "repo~4444",
      };
      const agentTarget = {
        path: join(dir, "agents", "atlas", ".eta", "MEMORY.md"),
        label: "atlas~5555",
      };
      await fs.writeFile(
        projectTarget.path,
        "<!-- eta-memory v2 -->\n## core\n- [1] (2026-11-01 @Atlas) [decision] Old rule\n",
      );

      const res = await applyExtraction(
        fs,
        projectTarget,
        {
          supersede: [
            {
              old_id: "repo~4444#1",
              new_text: "Updated rule replacing old rule",
              section: "decision",
              target: "core",
            },
          ],
          add_agent_notes: [
            {
              section: "preference",
              text: "Always verify diff before pushing",
            },
          ],
        },
        {
          agentTarget,
          author: "Atlas",
          date: "2026-12-09",
          softArchive: true,
        },
      );

      expect(res.added).toBe(2);
      expect(res.removed).toBe(1);
      expect(res.agentAdded).toBe(1);

      const projStore = new MemoryStore({
        fs,
        mainPath: projectTarget.path,
        label: projectTarget.label,
        scope: "project",
      });
      expect((await projStore.readHot()).entries.map((e) => e.text)).toEqual([
        "Updated rule replacing old rule",
      ]);
      expect((await projStore.listArchived()).map((e) => e.text)).toEqual([
        "Old rule",
      ]);

      const agentStore = new MemoryStore({
        fs,
        mainPath: agentTarget.path,
        label: agentTarget.label,
        scope: "agent",
      });
      expect((await agentStore.readHot()).entries.map((e) => e.text)).toEqual([
        "Always verify diff before pushing",
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
