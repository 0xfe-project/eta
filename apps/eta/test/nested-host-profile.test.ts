import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { expect, it } from "vitest";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";
import { claimHostProfile, PROFILE_ID_FILE } from "../src/host-profile";
import { resetData } from "../src/reset";
import { tempDir } from "./support/host";

it("reserves a missing default root through a HOME alias, including ambiguous case variants", async () => {
  const root = await tempDir("eta nested profiles ");
  const home = join(root, "home");
  mkdirSync(home);
  const alias = join(root, "home alias");
  symlinkSync(home, alias, "junction");
  const a = join(home, ".eta");
  // A fresh process sees the test account's real os.homedir(), not a cached host value.
  const reset = (dir: string) =>
    spawnSync(
      process.execPath,
      [
        "-e",
        `import { resetData } from ${JSON.stringify(new URL("../src/reset.ts", import.meta.url).href)}; resetData(process.argv[1], { factory: true });`,
        dir,
      ],
      {
        env: {
          HOME: home,
          USERPROFILE: home,
          SystemRoot: process.env.SystemRoot,
          BUN_RUNTIME_TRANSPILER_CACHE_PATH: join(root, "bun-cache"),
        },
        encoding: "utf8",
      },
    );
  const names =
    process.platform === "darwin" || process.platform === "win32"
      ? [".eta", ".ETA"]
      : [".eta"];
  for (const name of names) {
    const refused = reset(join(alias, name, "fresh", "B"));
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("inside another Eta data directory");
    expect(existsSync(join(home, name))).toBe(false);
  }
  const otherCase = join(home, ".ETA");
  mkdirSync(otherCase);
  const known = reset(join(otherCase, "B"));
  if (existsSync(a)) {
    expect(known.status).toBe(1);
    expect(known.stderr).toContain("inside another Eta data directory");
    expect(existsSync(join(otherCase, "B"))).toBe(false);
  } else {
    expect(known.status, known.stderr).toBe(0);
    expect(existsSync(join(otherCase, "B", PROFILE_ID_FILE))).toBe(true);
  }

  // The default itself still works through the alias; .eta-other is a sibling, not a child.
  const initial = reset(join(alias, ".eta"));
  expect(initial.status, initial.stderr).toBe(0);
  expect(existsSync(join(a, PROFILE_ID_FILE))).toBe(false);
  const b = join(home, ".eta-other");
  const id = claimHostProfile(b);
  writeFileSync(join(b, "config.json"), "B");
  writeFileSync(join(a, "config.json"), "A");
  const after = reset(a);
  expect(after.status, after.stderr).toBe(0);
  expect(existsSync(join(a, "config.json"))).toBe(false);
  expect(readFileSync(join(b, "config.json"), "utf8")).toBe("B");
  expect(claimHostProfile(b)).toBe(id);
});

it("refuses existing and missing children through an alias inside a claimed profile", async () => {
  const root = await tempDir("eta nested profiles ");
  const a = join(root, "custom A");
  claimHostProfile(a);
  const existing = join(a, "files");
  mkdirSync(existing);
  const alias = join(root, "looks like a sibling");
  symlinkSync(existing, alias, "junction");
  expect(() => claimHostProfile(alias)).toThrow(
    /inside another Eta data directory/,
  );
  expect(() =>
    resetData(join(alias, "missing", "B"), { factory: true }),
  ).toThrow(/inside another Eta data directory/);
  expect(readdirSync(existing)).toEqual([]);
  expect(existsSync(join(a, PROFILE_ID_FILE))).toBe(true);
});

it("recognizes an enclosing legacy profile without claiming or altering it", async () => {
  const root = await tempDir("eta nested profiles ");
  const a = join(root, "before profile markers");
  mkdirSync(a);
  const db = openDatabase(databasePath(a));
  try {
    applyMigrations(db, loadMigrations());
  } finally {
    db.close();
  }
  const before = readdirSync(a).sort();
  expect(() => claimHostProfile(join(a, "B"))).toThrow(
    /inside another Eta data directory/,
  );
  expect(readdirSync(a).sort()).toEqual(before);
});
