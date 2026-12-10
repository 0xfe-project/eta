/**
 * Captain deleting and restoring a note in an agent's MEMORY.md: the file is
 * shared with the end-of-run extraction and with a person, so a delete may
 * take out its one line and nothing else.
 */
import type { Database } from "bun:sqlite";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { agentHome, AgentStore } from "../src/agents/store";
import { CaptainMemory } from "../src/captain/memory";
import { ConversationStore } from "../src/conversations/store";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";
import { ProjectStore } from "../src/projects/store";
import { tempDir } from "./support/host";

const open: Database[] = [];

afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

const handWritten = `Ada's notes; the pinned ones are mine.
## pinned
- [7] never deploy on Friday
## decision
- [0] ship from main
- tea, no sugar
## preference
## lesson
- [1] ask before deleting
`;

describe("captain's memory", () => {
  it("deletes one note, restores it, and leaves what a person wrote alone", async () => {
    const dataDir = await tempDir("eta-captain-memory-");
    const db = openDatabase(databasePath(dataDir));
    open.push(db);
    applyMigrations(db, loadMigrations());
    const agents = new AgentStore(db);
    const ada = agents.create({ name: "Ada" });
    const file = join(agentHome(dataDir, ada.id), ".eta", "MEMORY.md");
    await mkdir(join(file, ".."), { recursive: true });
    await writeFile(file, handWritten);
    const memory = new CaptainMemory({
      db,
      dataDir,
      agents,
      projects: new ProjectStore(db),
      conversations: new ConversationStore(db),
    });

    const listed = await memory.list(ada.id);
    expect(listed.map((item) => item.text)).toEqual([
      "ship from main",
      "tea, no sugar",
      "ask before deleting",
    ]);
    const ship = listed[0]!;
    await memory.softDelete(ada.id, ship.id, "captain");
    expect(
      await readFile(file, "utf8"),
    ).toBe(`Ada's notes; the pinned ones are mine.
## pinned
- [7] never deploy on Friday
## decision
- [8] tea, no sugar
## preference
## lesson
- [1] ask before deleting
`);
    expect(
      (await memory.list(ada.id, { includeDeleted: true })).find(
        (item) => item.id === ship.id,
      )?.deletedAt,
    ).not.toBeNull();

    await memory.restore(ada.id, ship.id);
    expect(await readFile(file, "utf8")).toContain(
      "## decision\n- [8] tea, no sugar\n- [9] ship from main\n",
    );
    expect((await memory.list(ada.id)).map((item) => item.id)).toContain(
      ship.id,
    );
  });

  it("lists, soft-deletes, and restores layered topic notes", async () => {
    const dataDir = await tempDir("eta-captain-memory-topic-");
    const db = openDatabase(databasePath(dataDir));
    open.push(db);
    applyMigrations(db, loadMigrations());
    const agents = new AgentStore(db);
    const ada = agents.create({ name: "Ada" });
    const topicFile = join(
      agentHome(dataDir, ada.id),
      ".eta",
      "memory",
      "topics",
      "release-ci.md",
    );
    await mkdir(join(topicFile, ".."), { recursive: true });
    await writeFile(
      topicFile,
      [
        "---",
        "slug: release-ci",
        "title: Release & CI",
        "updated: 2026-12-09",
        "triggers: [ci, release]",
        "summary: Release pipeline rules",
        "---",
        "",
        "## decision",
        "- [4] (2026-12-09 @Ada) Always run typecheck before tagging",
        "",
      ].join("\n"),
    );

    const memory = new CaptainMemory({
      db,
      dataDir,
      agents,
      projects: new ProjectStore(db),
      conversations: new ConversationStore(db),
    });

    const listed = await memory.list(ada.id);
    expect(listed.map((i) => i.text)).toEqual([
      "Always run typecheck before tagging",
    ]);

    const item = listed[0]!;
    await memory.softDelete(ada.id, item.id, "captain");
    expect(await memory.list(ada.id)).toEqual([]);

    await memory.restore(ada.id, item.id);
    expect((await memory.list(ada.id)).map((i) => i.text)).toEqual([
      "Always run typecheck before tagging",
    ]);
  });
});
