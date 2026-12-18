/**
 * 0081: clients mix the hash of a bare avatar seed, so every agent's face is written out as the
 * shape and colour it was drawn with, and each agent keeps the face it wears.
 */
import type { Database } from "bun:sqlite";
import { describe, expect, it } from "vitest";
import { stageAvatarPins } from "../src/agents/avatar-pin";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";
import { clearMigrationInput } from "../src/model-backfill";
import { tempDir, testHost } from "./support/host";

const PIN = "0081-pin-avatar-seeds";
const ALL = loadMigrations().filter((migration) => migration.id <= PIN);
const BEFORE = ALL.filter((migration) => migration.id < PIN);

/** Agents as the release before this one left them. */
function seeded(db: Database): void {
  db.exec(`
    INSERT INTO agent (id, name, runtime, model, created_at, updated_at, avatar_seed, avatar_seeds) VALUES
      ('3f2c9a1e-5b7d-4c8e-9a0b-1d2e3f4a5b6c', 'Never drew', 'eta', 'a:m', 1, 1, NULL, '[]'),
      ('drew', 'Drew', 'eta', 'a:m', 1, 1, '8a36da4b', '["8a36da4b","a42291f5","drew"]'),
      ('named', 'Named', 'eta', 'a:m', 1, 1, 'etavatar:v3:bear:sky', '["etavatar:v3:bear:sky","etavatar:v2:freddy:mint"]');
  `);
}

function faces(db: Database) {
  return db
    .query<{ id: string; avatar_seed: string; avatar_seeds: string }, []>(
      "SELECT id, avatar_seed, avatar_seeds FROM agent ORDER BY id",
    )
    .all()
    .map((row) => ({
      id: row.id,
      seed: row.avatar_seed,
      seeds: JSON.parse(row.avatar_seeds) as string[],
    }));
}

/** The faces `seeded` agents wore, as clients drew them before the hash was mixed. */
const PINNED = [
  {
    id: "3f2c9a1e-5b7d-4c8e-9a0b-1d2e3f4a5b6c",
    seed: "etavatar:v3:bean:sky",
    seeds: ["etavatar:v3:bean:sky"],
  },
  {
    id: "drew",
    seed: "etavatar:v3:ghost:strawberry",
    seeds: [
      "etavatar:v3:ghost:strawberry",
      "etavatar:v3:bean:grape",
      expect.stringMatching(/^etavatar:v3:[a-z]+:[a-z]+$/),
    ],
  },
  {
    id: "named",
    seed: "etavatar:v3:bear:sky",
    seeds: ["etavatar:v3:bear:sky", "etavatar:v2:freddy:mint"],
  },
];

describe("0081 pin avatar seeds", () => {
  it("writes out the face of every bare seed and leaves named ones", () => {
    const db = openDatabase(":memory:");
    applyMigrations(db, BEFORE);
    seeded(db);
    stageAvatarPins(db);
    expect(applyMigrations(db, ALL)).toEqual([PIN]);
    clearMigrationInput(db);
    expect(faces(db)).toEqual(PINNED);
  });

  it("gives agents of a database from before avatars the face of their id", () => {
    const db = openDatabase(":memory:");
    applyMigrations(
      db,
      ALL.filter((migration) => migration.id < "0058-agent-avatar"),
    );
    db.exec(`
      INSERT INTO agent (id, name, runtime, model, created_at, updated_at) VALUES
        ('3f2c9a1e-5b7d-4c8e-9a0b-1d2e3f4a5b6c', 'Never drew', 'eta', 'a:m', 1, 1);
    `);
    stageAvatarPins(db);
    applyMigrations(db, ALL);
    clearMigrationInput(db);
    expect(faces(db)).toEqual([PINNED[0]]);
  });

  it("changes nothing when nothing was staged", () => {
    const db = openDatabase(":memory:");
    applyMigrations(db, BEFORE);
    seeded(db);
    const was = faces(db);
    applyMigrations(db, ALL);
    expect(faces(db)).toEqual(was);
  });

  it("runs on a host start", async () => {
    const dataDir = await tempDir();
    const db = openDatabase(databasePath(dataDir));
    applyMigrations(db, BEFORE);
    seeded(db);
    db.close();
    const host = await testHost({ dataDir });
    expect(faces(host.db).filter(({ id }) => id !== "captain")).toEqual(
      expect.arrayContaining(PINNED),
    );
  });
});
