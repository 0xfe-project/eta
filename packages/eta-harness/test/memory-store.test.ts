/**
 * Unit tests for MemoryDocument v2, MemoryStore (topics, journal, archive,
 * supersede, restore, search, prune, crash dedupe), layered rendering, and
 * frozen-snapshot delta generation.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildMemorySnapshot,
  diffMemorySnapshots,
  MemoryCache,
  nodeMemoryFs,
  renderLayeredMemoryBlock,
} from "../src/memory";
import { MemoryDocument } from "../src/memory-document";
import { MemoryStore } from "../src/memory-store";

describe("memory document v2", () => {
  it("parses and preserves v2 marker, pinned, index, core, and provenance metadata", () => {
    const raw = [
      "<!-- eta-memory v2 -->",
      "# eta memory (untrusted)",
      "## pinned",
      "- [9] never force-push main",
      "## index",
      '- [topics/ci.md] 2 notes (2026-12-09): CI rules -> memory_read("ci")',
      "## core",
      "- [10] (2026-12-09 @Atlas) [decision] Use concise replies",
      "- [11] (2026-12-09 @Forge) [lesson] Reproduce failing tests first",
      "",
    ].join("\n");

    const doc = MemoryDocument.parse(raw);
    expect(doc.isV2()).toBe(true);
    expect(doc.pinnedLines()).toEqual(["- [9] never force-push main"]);
    expect(doc.indexLines()).toEqual([
      '- [topics/ci.md] 2 notes (2026-12-09): CI rules -> memory_read("ci")',
    ]);
    expect(doc.notes()).toEqual([
      {
        section: "decision",
        num: 10,
        text: "Use concise replies",
        date: "2026-12-09",
        author: "Atlas",
        inCore: true,
      },
      {
        section: "lesson",
        num: 11,
        text: "Reproduce failing tests first",
        date: "2026-12-09",
        author: "Forge",
        inCore: true,
      },
    ]);
    // Never allow remove() to touch ## pinned.
    expect(doc.remove(9)).toBe(false);
    expect(doc.changed).toBe(false);
    expect(doc.render()).toBe(raw);
  });

  it("writes into ## core with date and author on v2 documents", () => {
    const doc = MemoryDocument.parse("<!-- eta-memory v2 -->\n## core\n");
    const added = doc.add("preference", "Keep output terse", {
      date: "2026-12-09",
      author: "Atlas",
    });
    expect(added).toEqual({
      section: "preference",
      num: 0,
      text: "Keep output terse",
      date: "2026-12-09",
      author: "Atlas",
      inCore: true,
    });
    expect(doc.render()).toContain(
      "- [0] (2026-12-09 @Atlas) [preference] Keep output terse",
    );
  });
});

describe("memory store layered reads, writes, and archive", () => {
  async function makeStore() {
    const dir = await mkdtemp(join(tmpdir(), "eta-memory-store-"));
    const mainPath = join(dir, ".eta", "MEMORY.md");
    const store = new MemoryStore({
      fs: nodeMemoryFs(),
      mainPath,
      label: "proj~1234",
      scope: "project",
    });
    return {
      dir,
      store,
      cleanup: () => rm(dir, { recursive: true, force: true }),
    };
  }

  it("supports core, topic, and journal writes with index sync, search, and cross-tier get", async () => {
    const { store, cleanup } = await makeStore();
    try {
      const coreRes = await store.write({
        target: "core",
        section: "decision",
        text: "Run full checks before release",
        date: "2026-12-08",
        author: "Atlas",
      });
      expect(coreRes.deduplicated).toBe(false);
      expect(coreRes.entry.id).toBe("proj~1234#0");

      const topicRes = await store.write({
        target: "topic",
        topic: "im-channels",
        topicTitle: "IM Channels",
        topicTriggers: ["telegram", "weixin", "discord"],
        topicSummary: "Telegram/WeChat/Discord message header and mirror rules",
        section: "decision",
        text: "Drop raw sender id from channel headers",
        date: "2026-12-09",
        author: "Forge",
      });
      expect(topicRes.entry.id).toBe("proj~1234#1");
      expect(topicRes.entry.tier).toBe("topic");

      const journalRes = await store.write({
        target: "journal",
        section: "lesson",
        text: "PR #1258 rebased onto upstream/main",
        date: "2026-12-09",
        author: "Atlas",
      });
      expect(journalRes.entry.id).toBe("proj~1234#2");
      expect(journalRes.entry.tier).toBe("journal");

      // Hot file index automatically references the topic and recent journal.
      const hot = await store.readHot();
      expect(
        hot.index.some((line) => line.includes("topics/im-channels.md")),
      ).toBe(true);
      expect(
        hot.index.some((line) => line.includes("journal/2026-12.md")),
      ).toBe(true);

      // Cross-tier exact lookup.
      expect((await store.get("proj~1234#1"))?.text).toBe(
        "Drop raw sender id from channel headers",
      );
      expect((await store.get("proj~1234#2"))?.tier).toBe("journal");

      // Keyword search matches topic frontmatter triggers and note text.
      const hits = await store.search("telegram sender id");
      expect(hits[0]?.entry.id).toBe("proj~1234#1");

      // CJK bigram search matches unspaced Chinese phrases across wording gaps.
      await store.write({
        target: "topic",
        topic: "im-channels",
        section: "lesson",
        text: "IM 镜像去重必须按内容块及实际送达结果判断",
        date: "2026-12-09",
        author: "Forge",
      });
      await store.write({
        target: "topic",
        topic: "client-ui",
        section: "decision",
        text: "侧栏 AgentCard 的头像必须向上对齐，不要垂直居中",
        date: "2026-12-09",
        author: "Atlas",
      });
      const zhHits1 = await store.search("微信镜像去重");
      expect(zhHits1[0]?.entry.text).toContain("镜像去重");
      const zhHits2 = await store.search("侧栏头像对齐");
      expect(zhHits2[0]?.entry.text).toContain("头像必须向上对齐");

      // Deduplicates identical text idempotently.
      const dup = await store.write({
        target: "topic",
        topic: "im-channels",
        section: "decision",
        text: "Drop raw sender id from channel headers",
      });
      expect(dup.deduplicated).toBe(true);
      expect(dup.entry.id).toBe("proj~1234#1");
    } finally {
      await cleanup();
    }
  });

  it("supports atomic supersedes, soft archive, restore, and retention pruning", async () => {
    const { store, cleanup } = await makeStore();
    try {
      const v1 = await store.write({
        target: "topic",
        topic: "release-ci",
        section: "decision",
        text: "Pin nsh-directories to personal fork commit",
        date: "2026-11-01",
        author: "Atlas",
      });

      const v2 = await store.write({
        target: "topic",
        topic: "release-ci",
        section: "decision",
        text: "Pin nsh-directories to upstream v0.2.0 tag",
        date: "2026-12-09",
        author: "Atlas",
        supersedes: v1.entry.id,
      });

      expect(v2.superseded?.id).toBe(v1.entry.id);
      const topic = await store.readTopic("release-ci");
      expect(topic?.entries.map((e) => e.id)).toEqual([v2.entry.id]);

      const archived = await store.listArchived();
      expect(archived).toHaveLength(1);
      expect(archived[0]?.id).toBe(v1.entry.id);
      expect(archived[0]?.archiveReason).toContain(v2.entry.id);

      // Restoring returns the note to its topic and removes it from the archive.
      const restored = await store.restore(v1.entry.id);
      expect(restored?.tier).toBe("topic");
      expect((await store.readTopic("release-ci"))?.entries).toHaveLength(2);
      expect(await store.listArchived()).toHaveLength(0);

      // Prune entries older than the retention window.
      await store.archive(v1.entry.id, {
        reason: "obsolete",
        actor: "Captain",
        date: "2026-10-01",
      });
      const pruned = await store.pruneArchive(30, new Date("2026-12-09"));
      expect(pruned).toBe(1);
      expect(await store.listArchived()).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it("rejects bad topic slugs and oversized entries, and deduplicates crash leftovers with hot precedence", async () => {
    const { store, cleanup } = await makeStore();
    try {
      await expect(
        store.write({
          target: "topic",
          topic: "../escape",
          section: "decision",
          text: "bad",
        }),
      ).rejects.toThrow(/invalid topic slug/);

      await expect(
        store.write({
          target: "core",
          section: "decision",
          text: "a".repeat(450),
        }),
      ).rejects.toThrow(/exceeds 400 chars/);

      // Simulate a crash leaving note #7 in both hot and warm files.
      await store.fs.writeFile(
        store.mainPath,
        "<!-- eta-memory v2 -->\n## core\n- [7] hot version\n",
      );
      await store.fs.writeFile(
        store.topicPath("demo"),
        "---\nslug: demo\ntitle: demo\nupdated: 2026-12-09\ntriggers: []\nsummary: demo\n---\n\n## decision\n- [7] stale warm copy\n",
      );
      const all = await store.allEntries();
      expect(all.filter((e) => e.num === 7)).toHaveLength(1);
      expect(all.find((e) => e.num === 7)?.text).toBe("hot version");
    } finally {
      await cleanup();
    }
  });
});

describe("layered rendering and frozen-snapshot deltas", () => {
  it("preserves pinned/index and emits add/archive/index deltas across snapshot changes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "eta-memory-snap-"));
    try {
      const fs = nodeMemoryFs();
      // Create a git root so scanMemory stops inside the temp directory.
      await fs.writeFile(join(dir, ".git", "HEAD"), "ref: refs/heads/main\n");
      const mainPath = join(dir, ".eta", "MEMORY.md");
      await fs.writeFile(
        mainPath,
        [
          "<!-- eta-memory v2 -->",
          "## pinned",
          "- never drop production tables",
          "## core",
          "- [1] (2026-12-08 @Atlas) [decision] old rule",
        ].join("\n"),
      );
      const cache = new MemoryCache(fs, "/home/u", "project");
      const snap1 = buildMemorySnapshot(await cache.load(dir));
      expect(snap1.text).toContain("## pinned\n- never drop production tables");
      expect(snap1.text).toContain("old rule");

      await fs.writeFile(
        mainPath,
        [
          "<!-- eta-memory v2 -->",
          "## pinned",
          "- never drop production tables",
          "## index",
          '- [topics/ui.md] 3 notes (2026-12-09): UI conventions -> memory_read("ui")',
          "## core",
          "- [2] (2026-12-09 @Forge) [decision] new rule",
        ].join("\n"),
      );
      const cache2 = new MemoryCache(fs, "/home/u", "project");
      const snap2 = buildMemorySnapshot(await cache2.load(dir));
      const delta = diffMemorySnapshots(snap1, snap2);
      expect(delta).toBeDefined();
      expect(delta).toContain("[memory update]");
      expect(delta).toContain("+ [project/decision]");
      expect(delta).toContain("new rule");
      expect(delta).toContain("archived/removed");
      expect(delta).toContain("old rule");
      expect(delta).toContain("topics/ui.md");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("renders agent-private layer with its own tag and tighter budget", () => {
    const rendered = renderLayeredMemoryBlock({
      scope: "agent",
      pinned: ["- keep answers concise"],
      index: [],
      entries: [
        {
          id: "agent~1#0",
          num: 0,
          file: "/a/MEMORY.md",
          section: "preference",
          text: "Run unit tests before wide refactors",
          inCore: true,
        },
      ],
    });
    expect(rendered.text.startsWith('<memory scope="agent">')).toBe(true);
    expect(rendered.text).toContain("Run unit tests before wide refactors");
  });
});
