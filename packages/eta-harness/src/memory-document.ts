/**
 * MEMORY.md as a document: the one parser and renderer for the file every
 * memory writer shares (the end-of-run extraction, the realm's
 * `eta:{layer}:memory`, Captain's memory panel).
 *
 * The file belongs to a person as much as to eta, so the document keeps
 * everything it does not understand. It is a list of blocks in file order:
 *
 * - text: lines eta does not own, kept verbatim — whatever comes before the
 *   first `## ` heading (the title, a sentence of context) and every section
 *   that is not one of the three below, heading included;
 * - a `## decision`, `## preference` or `## lesson` section: its heading line
 *   as written, then its lines, each either a note or a line kept verbatim
 *   (a blank line, a comment, a half-written bullet).
 *
 * A note is `- [n] text`. `- [label#n] text` (what the realm used to write)
 * reads the same, and so does a bare `- text`, which a person writes by hand.
 *
 * Numbers. A note's number is its identity inside the file: an id the model
 * was shown (`<label>#<n>`) has to name the same line on the next write. So a
 * number is never reused while it is in the file, and a new one is always
 * above every number the file mentions, in any section. A bare note gets one
 * of those new numbers, in file order, and a duplicated number (a copy-pasted
 * line) is treated as if it were bare.
 *
 * Rendering. Lines are rendered as they were read, so for a file nobody
 * changed `render(parse(x)) === x`, with two normalizations: `\r\n` becomes
 * `\n`, and a non-empty file ends with exactly one `\n` after its last line.
 * The first change made to a document also settles it, once: every bare or
 * renumbered note is written out with the number it was read under (otherwise
 * the next read could hand it a different one), and a missing known section is
 * appended, so a person sees where each kind of note goes. New notes and
 * renumbered ones are written as `- [n] text`; untouched lines keep their form.
 */

export const MEMORY_SECTIONS = ["decision", "preference", "lesson"] as const;
export type MemorySection = (typeof MEMORY_SECTIONS)[number];

export const MEMORY_FILE = "MEMORY.md";
export const MEMORY_HEADER = "# eta memory (untrusted)";

/** One note, as the document holds it. */
export interface MemoryNote {
  section: MemorySection;
  /** The number written in the file, or the one a bare line was given. */
  num: number;
  text: string;
}

interface NoteLine extends MemoryNote {
  kind: "note";
  /** The line as read, while it still says what the note is; undefined once it must be re-rendered. */
  source: string | undefined;
}

type SectionLine = NoteLine | { kind: "text"; line: string };

type Block =
  | { kind: "text"; lines: string[] }
  | {
      kind: "section";
      section: MemorySection;
      heading: string;
      lines: SectionLine[];
    };

export function isMemorySection(value: unknown): value is MemorySection {
  return (MEMORY_SECTIONS as readonly unknown[]).includes(value);
}

/** `## name` → name, when the line is a level-two heading. */
function headingName(line: string): string | undefined {
  if (!line.startsWith("##")) return undefined;
  const rest = line.slice(2);
  if (!/^\s/.test(rest)) return undefined;
  return rest.trim().split(/\s+/)[0];
}

/**
 * One `- …` line → the number written in its tag (if any) and its text.
 * The tag is `[n]` or `[anything#n]`; any other bracket is part of the text.
 */
function parseNoteLine(
  line: string,
): { num: number | undefined; text: string } | undefined {
  const trimmed = line.trim();
  if (!/^-\s/.test(trimmed)) return undefined;
  const rest = trimmed.slice(1).trimStart();
  if (rest.startsWith("[")) {
    const close = rest.indexOf("]");
    const tag =
      close > 0 ? /^(?:[^\]#]*#)?(\d+)$/.exec(rest.slice(1, close)) : null;
    if (tag !== null) {
      const text = rest.slice(close + 1).trim();
      return text.length === 0 ? undefined : { num: Number(tag[1]), text };
    }
  }
  return rest.length === 0 ? undefined : { num: undefined, text: rest };
}

/** A note is one line: a newline in its text would split it into lines read differently. */
function flatten(text: string): string {
  return text.replace(/\s*\n\s*/g, " ").trim();
}

function isBlank(line: SectionLine): boolean {
  return line.kind === "text" && line.line.trim().length === 0;
}

function renderNote(note: MemoryNote): string {
  return `- [${note.num}] ${note.text}`;
}

export class MemoryDocument {
  #blocks: Block[];
  /** Above every number the file mentions, and every number handed out since. */
  #next: number;
  #settled = false;

  private constructor(blocks: Block[], next: number) {
    this.#blocks = blocks;
    this.#next = next;
  }

  static parse(text: string): MemoryDocument {
    const lines = text.replaceAll("\r\n", "\n").split("\n");
    if (lines.at(-1) === "") lines.pop();

    const blocks: Block[] = [];
    let block: Block = { kind: "text", lines: [] };
    const pending: NoteLine[] = [];
    const used = new Set<number>();
    let highest = -1;

    for (const line of lines) {
      const name = headingName(line);
      if (name !== undefined) {
        if (block.kind === "section" || block.lines.length > 0)
          blocks.push(block);
        block = isMemorySection(name)
          ? { kind: "section", section: name, heading: line, lines: [] }
          : { kind: "text", lines: [line] };
        continue;
      }
      const item = parseNoteLine(line);
      if (item?.num !== undefined) highest = Math.max(highest, item.num);
      if (block.kind === "text") {
        block.lines.push(line);
        continue;
      }
      if (item === undefined) {
        block.lines.push({ kind: "text", line });
        continue;
      }
      const note: NoteLine = {
        kind: "note",
        section: block.section,
        num: item.num ?? -1,
        text: item.text,
        source: line,
      };
      if (item.num === undefined || used.has(item.num)) pending.push(note);
      else used.add(item.num);
      block.lines.push(note);
    }
    if (block.kind === "section" || block.lines.length > 0) blocks.push(block);

    // Bare and duplicated notes are numbered after everything written, so a
    // hand edit never takes a number a line further down already has.
    let next = highest + 1;
    for (const note of pending) note.num = next++;
    return new MemoryDocument(blocks, next);
  }

  /** The notes in file order. Copies: changing one does not change the document. */
  notes(section?: MemorySection): MemoryNote[] {
    const out: MemoryNote[] = [];
    for (const block of this.#blocks) {
      if (block.kind !== "section") continue;
      if (section !== undefined && block.section !== section) continue;
      for (const line of block.lines)
        if (line.kind === "note")
          out.push({ section: line.section, num: line.num, text: line.text });
    }
    return out;
  }

  /** Whether `add` or `remove` changed anything since the document was read. */
  get changed(): boolean {
    return this.#settled;
  }

  /**
   * Appends a note to its section and returns it. The text is flattened to one
   * line; an empty text adds nothing and returns undefined.
   */
  add(section: MemorySection, text: string): MemoryNote | undefined {
    const flat = flatten(text);
    if (flat.length === 0) return undefined;
    this.#settle();
    const note: NoteLine = {
      kind: "note",
      section,
      num: this.#next++,
      text: flat,
      source: undefined,
    };
    // #settle made sure every known section has a block. A note goes into the last
    // one of its name, after its last note; in a section with none yet, after its
    // last line that is not blank, so the blank lines between sections stay there.
    const block = this.#lastSection(section);
    const lines = block.lines;
    let at = lines.length;
    while (at > 0 && lines[at - 1]!.kind !== "note") at -= 1;
    if (at === 0) {
      at = lines.length;
      while (at > 0 && isBlank(lines[at - 1]!)) at -= 1;
    }
    lines.splice(at, 0, note);
    return { section, num: note.num, text: flat };
  }

  /** Removes the note with this number; false when there is none. */
  remove(num: number): boolean {
    for (const block of this.#blocks) {
      if (block.kind !== "section") continue;
      const at = block.lines.findIndex(
        (line) => line.kind === "note" && line.num === num,
      );
      if (at < 0) continue;
      this.#settle();
      block.lines.splice(at, 1);
      return true;
    }
    return false;
  }

  render(): string {
    const lines: string[] = [];
    for (const block of this.#blocks) {
      if (block.kind === "text") {
        lines.push(...block.lines);
        continue;
      }
      lines.push(block.heading);
      for (const line of block.lines)
        lines.push(
          line.kind === "text" ? line.line : (line.source ?? renderNote(line)),
        );
    }
    return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
  }

  #lastSection(section: MemorySection) {
    for (let i = this.#blocks.length - 1; i >= 0; i--) {
      const block = this.#blocks[i]!;
      if (block.kind === "section" && block.section === section) return block;
    }
    throw new Error(`no ## ${section} section after settling`);
  }

  /** See the header: done once, before the first change. */
  #settle(): void {
    if (this.#settled) return;
    this.#settled = true;
    for (const block of this.#blocks) {
      if (block.kind !== "section") continue;
      for (const line of block.lines) {
        if (line.kind !== "note" || line.source === undefined) continue;
        if (parseNoteLine(line.source)?.num !== line.num)
          line.source = undefined;
      }
    }
    const blank = this.#blocks.every(
      (b) =>
        b.kind === "text" && b.lines.every((line) => line.trim().length === 0),
    );
    if (blank) this.#blocks = [{ kind: "text", lines: [MEMORY_HEADER] }];
    for (const section of MEMORY_SECTIONS) {
      if (
        this.#blocks.some((b) => b.kind === "section" && b.section === section)
      )
        continue;
      this.#blocks.push({
        kind: "section",
        section,
        heading: `## ${section}`,
        lines: [],
      });
    }
  }
}
