/**
 * MEMORY.md read/write. Runs under vitest (the package script), `bun test`
 * and `node --test`: the runner is picked at load time and every assertion
 * goes through node:assert, which all three accept.
 */

import type * as NodeTest from "vitest";
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  createMemoryModule,
  MEMORY_SECTIONS,
  memoryFileLabel,
} from "../../src/realm/memory";

const { afterEach, beforeEach, describe, it } = (
  process.env.VITEST === undefined
    ? await import("node:test")
    : await import("vitest")
) as Pick<typeof NodeTest, "afterEach" | "beforeEach" | "describe" | "it">;

let dir = "";
let file = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "eta-memory-"));
  file = join(dir, "proj", ".eta", "MEMORY.md");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Writes `text` as the layer's MEMORY.md and reads it back through the module. */
async function readAs(text: string) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
  return createMemoryModule(file);
}

describe("reading MEMORY.md", () => {
  it("reads the `- [label#num] text` format into entries", async () => {
    const mem = await readAs(
      [
        "# eta memory (untrusted)",
        "## decision",
        "- [eta~dcdc#0] push to main",
        "- [eta~dcdc#9] task is the subagent",
        "## preference",
        "- [eta~dcdc#1] Use Chinese",
        "## lesson",
        "",
      ].join("\n"),
    );
    const label = memoryFileLabel(file);
    assert.deepEqual(mem.list(), [
      {
        id: `${label}#0`,
        num: 0,
        file,
        section: "decision",
        text: "push to main",
      },
      {
        id: `${label}#9`,
        num: 9,
        file,
        section: "decision",
        text: "task is the subagent",
      },
      {
        id: `${label}#1`,
        num: 1,
        file,
        section: "preference",
        text: "Use Chinese",
      },
    ]);
  });

  it("accepts the harness `- [n]` form and bare hand-written lines", async () => {
    const mem = await readAs(
      "## lesson\n- hand written\n- [3] numbered\n- [x] bracket text\n",
    );
    assert.deepEqual(
      mem.list().map((e) => [e.num, e.text]),
      [
        [4, "hand written"],
        [3, "numbered"],
        [5, "[x] bracket text"],
      ],
    );
  });

  it("ignores lines outside the three sections and renumbers duplicates", async () => {
    const mem = await readAs(
      "- before any section\n## decision\n- [l#2] a\n- [l#2] copy\n## notes\n- other\n",
    );
    assert.deepEqual(
      mem.list().map((e) => e.num),
      [2, 3],
    );
  });

  it("gives a hand-written note the next number, and writes it down on the next change", async () => {
    const mem = await readAs("## decision\n- [4] a\n- hand written\n");
    const [, hand] = mem.list();
    assert.equal(hand?.num, 5);
    const id = await mem.add("lesson", "new");
    assert.equal(mem.get(id)?.num, 6);
    assert.equal(mem.get(hand!.id)?.text, "hand written");
    assert.match(await readFile(file, "utf8"), /^- \[5\] hand written$/m);
  });

  it("keeps a hand-written section and the text above the first heading", async () => {
    const mem = await readAs(
      "Notes for the deploy bot.\n\n## pinned\n- never deploy on Friday\n## decision\n- [0] a\n",
    );
    await mem.add("preference", "tea");
    assert.equal(
      await readFile(file, "utf8"),
      "Notes for the deploy bot.\n\n## pinned\n- never deploy on Friday\n## decision\n- [0] a\n## preference\n- [1] tea\n## lesson\n",
    );
  });

  it("starts a new file with the title and all three sections", async () => {
    const mem = createMemoryModule(file);
    await mem.add("preference", "one");
    const out = await readFile(file, "utf8");
    assert.ok(out.startsWith("# eta memory (untrusted)\n"));
    for (const s of MEMORY_SECTIONS)
      assert.match(out, new RegExp(`^## ${s}$`, "m"));
  });

  it("labels a project file after the directory owning .eta", () => {
    assert.match(
      memoryFileLabel("/w/my proj/.eta/MEMORY.md"),
      /^my_proj~[0-9a-f]{4}$/,
    );
    assert.match(
      memoryFileLabel("/h/.eta/global/MEMORY.md"),
      /^global~[0-9a-f]{4}$/,
    );
  });
});

describe("createMemoryModule", () => {
  it("reads a missing file as empty", async () => {
    const mem = createMemoryModule(file);
    assert.deepEqual(mem.list(), []);
    assert.equal(mem.get("x#0"), undefined);
    assert.equal(await mem.remove("x#0"), false);
  });

  it("sees a hand edit on the next read, and does not overwrite it", async () => {
    const mem = createMemoryModule(file);
    const id = await mem.add("decision", "kept");
    assert.equal(mem.list().length, 1);

    const edited = `${await readFile(file, "utf8")}- added by hand\n`;
    await writeFile(file, edited);
    assert.deepEqual(
      mem.list().map((e) => [e.section, e.text]),
      [
        ["decision", "kept"],
        ["lesson", "added by hand"],
      ],
    );

    await mem.add("preference", "after the edit");
    const texts = createMemoryModule(file)
      .list()
      .map((e) => e.text);
    assert.deepEqual(texts, ["kept", "after the edit", "added by hand"]);
    assert.equal(mem.get(id)?.text, "kept");
  });

  it("serializes concurrent writes and leaves no temp files", async () => {
    const mem = createMemoryModule(file);
    const ids = await Promise.all(
      Array.from({ length: 10 }, (_, i) => mem.add("decision", `n${i}`)),
    );
    assert.equal(new Set(ids).size, 10);
    assert.equal(mem.list().length, 10);
    assert.deepEqual(await readdir(join(dir, "proj", ".eta")), ["MEMORY.md"]);
  });

  it("rejects bad input from realm code, and flattens newlines", async () => {
    const mem = createMemoryModule(file);
    await assert.rejects(
      async () => mem.add("todo" as never, "x"),
      /section must be one of/,
    );
    await assert.rejects(
      async () => mem.add("lesson", "  "),
      /must not be empty/,
    );
    const id = await mem.add("lesson", "one\n## decision\n- two");
    assert.equal(mem.get(id)?.text, "one ## decision - two");
    assert.equal(mem.list().length, 1);
  });
});
