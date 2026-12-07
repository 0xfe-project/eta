/**
 * The memory file format on its own: the three sections, the bullets, and the ids that follow from
 * them. The service and the disk are not involved.
 */
import { MemoryDocument } from "@eta/harness";
import { describe, expect, it } from "xmas:test";
import { fileEntries } from "../src/captain/memory-file";

const PATH = "agents/ada/.eta/MEMORY.md";

const sample = `# eta memory (untrusted)
## decision
- ship on Friday
## notes
- this section is unknown
## preference
- [4] tea, no sugar
## lesson
- ask before deleting
`;

describe("fileEntries", () => {
  it("lists decision, preference, and lesson, and not an unknown section", () => {
    const entries = fileEntries(PATH, MemoryDocument.parse(sample));
    expect(
      entries.map((entry) => ({ section: entry.section, text: entry.text })),
    ).toEqual([
      { section: "decision", text: "ship on Friday" },
      { section: "preference", text: "tea, no sugar" },
      { section: "lesson", text: "ask before deleting" },
    ]);
  });

  it("keeps a note's id when the file's numbers change around it", () => {
    const before = fileEntries(PATH, MemoryDocument.parse(sample));
    const document = MemoryDocument.parse(sample);
    document.remove(document.notes()[0]!.num);
    document.add("decision", "ship on Monday");
    const after = fileEntries(PATH, MemoryDocument.parse(document.render()));
    // The id follows from the path, section and text alone.
    expect(after.find((entry) => entry.text === "tea, no sugar")?.id).toBe(
      before[1]!.id,
    );
    expect(
      after.find((entry) => entry.text === "ask before deleting")?.id,
    ).toBe(before[2]!.id);
    expect(new Set(after.map((entry) => entry.id)).size).toBe(after.length);
    expect(document.render()).toContain(
      "## notes\n- this section is unknown\n",
    );
  });
});
