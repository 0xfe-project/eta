/**
 * MEMORY.md as a document: what is read out of a file, and what is written
 * back. A person edits this file too, so the rule under test is that eta only
 * ever changes the lines a change is about.
 */

import { describe, expect, it } from "xmas:test";
import { MemoryDocument } from "../src/memory-document";

const handEdited = [
  "# eta memory (untrusted)",
  "Context a person wrote above the sections.",
  "",
  "## pinned",
  "- [12] a number in a section eta does not own",
  "free text",
  "## decision",
  "- [0] use bun",
  "- a bare note",
  "  - [eta~dcdc#2] indented, realm-style",
  "### a sub-heading stays inside the section",
  "",
  "## lesson   (most recent last)",
  "- [0] a copy-pasted number",
  "-",
  "",
].join("\n");

describe("the memory document", () => {
  it("renders a file nobody changed exactly as it was read", () => {
    expect(MemoryDocument.parse(handEdited).render()).toBe(handEdited);
    expect(MemoryDocument.parse("").render()).toBe("");
  });

  it("normalizes only line endings and the final newline", () => {
    expect(MemoryDocument.parse("## decision\r\n- [0] a\r\n").render()).toBe(
      "## decision\n- [0] a\n",
    );
    expect(MemoryDocument.parse("## decision\n- [0] a").render()).toBe(
      "## decision\n- [0] a\n",
    );
  });

  it("numbers bare and duplicated notes above every number in the file", () => {
    expect(MemoryDocument.parse(handEdited).notes()).toEqual([
      { section: "decision", num: 0, text: "use bun" },
      { section: "decision", num: 13, text: "a bare note" },
      { section: "decision", num: 2, text: "indented, realm-style" },
      { section: "lesson", num: 14, text: "a copy-pasted number" },
    ]);
  });

  it("changes only the lines a change is about, and writes down the numbers it gave", () => {
    const doc = MemoryDocument.parse(handEdited);
    expect(doc.add("decision", "multi\nline")).toEqual({
      section: "decision",
      num: 15,
      text: "multi line",
    });
    expect(doc.remove(2)).toBe(true);
    expect(doc.remove(99)).toBe(false);
    expect(doc.render()).toBe(
      [
        "# eta memory (untrusted)",
        "Context a person wrote above the sections.",
        "",
        "## pinned",
        "- [12] a number in a section eta does not own",
        "free text",
        "## decision",
        "- [0] use bun",
        "- [13] a bare note",
        "- [15] multi line",
        "### a sub-heading stays inside the section",
        "",
        "## lesson   (most recent last)",
        "- [14] a copy-pasted number",
        "-",
        "## preference",
        "",
      ].join("\n"),
    );
  });

  it("reports no change when nothing was added or removed", () => {
    const doc = MemoryDocument.parse(handEdited);
    expect(doc.add("lesson", "  \n ")).toBeUndefined();
    expect(doc.remove(99)).toBe(false);
    expect(doc.changed).toBe(false);
  });

  it("starts an empty file with the title and the three sections", () => {
    const doc = MemoryDocument.parse("\n");
    doc.add("lesson", "first");
    expect(doc.render()).toBe(
      "# eta memory (untrusted)\n## decision\n## preference\n## lesson\n- [0] first\n",
    );
  });
});
