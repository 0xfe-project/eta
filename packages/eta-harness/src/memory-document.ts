/**
 * MEMORY.md as a document: the single parser and renderer shared by every
 * memory writer (end-of-run extraction, session memory tools, the realm's
 * `eta:{layer}:memory`, Captain's memory panel, and background consolidation).
 *
 * The file belongs to humans as much as to eta, so anything eta does not own
 * is preserved verbatim:
 * - preamble lines before the first `## ` heading;
 * - any unknown `##` section;
 * - `## pinned` (human-authored hard rules, never modified by automation);
 * - blank lines, comments, and sub-headings inside known sections.
 *
 * Both document generations are supported:
 * - v1: `## decision`, `## preference`, `## lesson`;
 * - v2: `<!-- eta-memory v2 -->` + `## pinned`, `## core`, `## index`.
 *
 * Numbers are unique per file and monotonically increasing. Optional inline
 * provenance `(YYYY-MM-DD @Author)` and v2 `[decision|preference|lesson]` tags
 * are parsed when present and omitted when absent so v1 entries stay unchanged.
 */

export const MEMORY_SECTIONS = ["decision", "preference", "lesson"] as const;
export type MemorySection = (typeof MEMORY_SECTIONS)[number];

export const MEMORY_FILE = "MEMORY.md";
export const MEMORY_HEADER = "# eta memory (untrusted)";
export const MEMORY_V2_MARKER = "<!-- eta-memory v2 -->";

/** Default character limit for a single memory entry. */
export const MAX_MEMORY_ENTRY_CHARS = 400;

/** One structured note held by a memory document. */
export interface MemoryNote {
  section: MemorySection;
  /** The number written in the file, or the one assigned to a bare line. */
  num: number;
  text: string;
  /** Optional creation/update date (`YYYY-MM-DD`), included only when present. */
  date?: string;
  /** Optional author label (e.g. `Atlas`, `Forge`, `User`), included only when present. */
  author?: string;
  /** True when the note lives inside a v2 `## core` section. */
  inCore?: boolean;
}

/** Optional metadata supplied when appending a note. */
export interface MemoryAddOptions {
  date?: string | undefined;
  author?: string | undefined;
  /** Write into `## core` (defaults to true only when the document already uses `## core`). */
  targetCore?: boolean | undefined;
}

interface NoteLine extends MemoryNote {
  kind: "note";
  /** Original line text while unchanged; undefined once it must be re-rendered. */
  source: string | undefined;
}

type SectionLine = NoteLine | { kind: "text"; line: string };

type Block =
  | { kind: "text"; lines: string[] }
  | { kind: "pinned"; heading: string; lines: string[] }
  | { kind: "index"; heading: string; lines: string[] }
  | { kind: "core"; heading: string; lines: SectionLine[] }
  | {
      kind: "section";
      section: MemorySection;
      heading: string;
      lines: SectionLine[];
    };

export function isMemorySection(value: unknown): value is MemorySection {
  return (MEMORY_SECTIONS as readonly unknown[]).includes(value);
}

/** `## name ...` -> `name` when the line is a level-two heading. */
function headingName(line: string): string | undefined {
  if (!line.startsWith("##")) return undefined;
  const rest = line.slice(2);
  if (!/^\s/.test(rest)) return undefined;
  return rest.trim().split(/\s+/)[0];
}

interface ParsedNoteLine {
  num: number | undefined;
  date?: string;
  author?: string;
  sectionTag?: MemorySection;
  text: string;
}

/**
 * Parses one `- ...` line into its optional number, provenance `(YYYY-MM-DD @Author)`,
 * optional `[decision|preference|lesson]` tag, and flattened text.
 */
function parseNoteLine(line: string): ParsedNoteLine | undefined {
  const trimmed = line.trim();
  if (!/^-\s/.test(trimmed)) return undefined;
  let rest = trimmed.slice(1).trimStart();
  let num: number | undefined;

  if (rest.startsWith("[")) {
    const close = rest.indexOf("]");
    const tag =
      close > 0 ? /^(?:[^\]#]*#)?(\d+)$/.exec(rest.slice(1, close)) : null;
    if (tag !== null) {
      num = Number(tag[1]);
      rest = rest.slice(close + 1).trimStart();
    }
  }

  let date: string | undefined;
  let author: string | undefined;
  // Optional provenance: (2026-12-09 @Atlas), (2026-12-09), or (@Atlas)
  const metaMatch =
    /^\((?:(\d{4}-\d{2}-\d{2})(?:\s+@([^\s)]+))?|@([^\s)]+))\)\s+/.exec(rest);
  if (metaMatch !== null) {
    if (metaMatch[1] !== undefined) date = metaMatch[1];
    if (metaMatch[2] !== undefined) author = metaMatch[2];
    else if (metaMatch[3] !== undefined) author = metaMatch[3];
    rest = rest.slice(metaMatch[0].length);
  }

  let sectionTag: MemorySection | undefined;
  const secMatch = /^\[(decision|preference|lesson)\]\s+/.exec(rest);
  if (secMatch !== null) {
    sectionTag = secMatch[1] as MemorySection;
    rest = rest.slice(secMatch[0].length);
  }

  const text = rest.trim();
  if (text.length === 0) return undefined;
  return {
    num,
    ...(date === undefined ? {} : { date }),
    ...(author === undefined ? {} : { author }),
    ...(sectionTag === undefined ? {} : { sectionTag }),
    text,
  };
}

/** Flattens multi-line input into a single Markdown list line. */
export function flattenMemoryText(text: string): string {
  return text.replace(/\s*\n\s*/g, " ").trim();
}

function isBlank(line: SectionLine): boolean {
  return line.kind === "text" && line.line.trim().length === 0;
}

function formatMeta(date?: string, author?: string): string {
  if (date !== undefined && author !== undefined)
    return ` (${date} @${author})`;
  if (date !== undefined) return ` (${date})`;
  if (author !== undefined) return ` (@${author})`;
  return "";
}

function renderNote(note: MemoryNote): string {
  const meta = formatMeta(note.date, note.author);
  const tag = note.inCore === true ? ` [${note.section}]` : "";
  return `- [${note.num}]${meta}${tag} ${note.text}`;
}

function copyNote(line: NoteLine): MemoryNote {
  return {
    section: line.section,
    num: line.num,
    text: line.text,
    ...(line.date === undefined ? {} : { date: line.date }),
    ...(line.author === undefined ? {} : { author: line.author }),
    ...(line.inCore === true ? { inCore: true } : {}),
  };
}

export class MemoryDocument {
  #blocks: Block[];
  /** Above every number the file mentions and every number handed out since. */
  #next: number;
  #settled = false;
  #hasV2Marker: boolean;

  private constructor(blocks: Block[], next: number, hasV2Marker: boolean) {
    this.#blocks = blocks;
    this.#next = next;
    this.#hasV2Marker = hasV2Marker;
  }

  static parse(text: string): MemoryDocument {
    const normalized = text.replaceAll("\r\n", "\n");
    const lines = normalized.split("\n");
    if (lines.at(-1) === "") lines.pop();

    const hasV2Marker = lines.some((line) => line.trim() === MEMORY_V2_MARKER);
    const blocks: Block[] = [];
    let block: Block = { kind: "text", lines: [] };
    const pending: NoteLine[] = [];
    const used = new Set<number>();
    let highest = -1;

    const flushBlock = () => {
      if (block.kind !== "text" || block.lines.length > 0) blocks.push(block);
    };

    for (const line of lines) {
      const name = headingName(line);
      if (name !== undefined) {
        flushBlock();
        if (name === "pinned") {
          block = { kind: "pinned", heading: line, lines: [] };
        } else if (name === "index") {
          block = { kind: "index", heading: line, lines: [] };
        } else if (name === "core") {
          block = { kind: "core", heading: line, lines: [] };
        } else if (isMemorySection(name)) {
          block = { kind: "section", section: name, heading: line, lines: [] };
        } else {
          block = { kind: "text", lines: [line] };
        }
        continue;
      }

      const item = parseNoteLine(line);
      if (item?.num !== undefined) highest = Math.max(highest, item.num);

      if (
        block.kind === "text" ||
        block.kind === "pinned" ||
        block.kind === "index"
      ) {
        block.lines.push(line);
        continue;
      }

      if (item === undefined) {
        block.lines.push({ kind: "text", line });
        continue;
      }

      const section: MemorySection =
        block.kind === "core" ? (item.sectionTag ?? "decision") : block.section;

      const note: NoteLine = {
        kind: "note",
        section,
        num: item.num ?? -1,
        text: item.text,
        ...(item.date === undefined ? {} : { date: item.date }),
        ...(item.author === undefined ? {} : { author: item.author }),
        ...(block.kind === "core" ? { inCore: true } : {}),
        source: line,
      };
      if (item.num === undefined || used.has(item.num)) pending.push(note);
      else used.add(item.num);
      block.lines.push(note);
    }
    flushBlock();

    // Bare and duplicate notes are numbered after everything already written.
    let next = highest + 1;
    for (const note of pending) note.num = next++;
    return new MemoryDocument(blocks, next, hasV2Marker);
  }

  /** Whether this document uses the v2 layout (marker, `## core`, or `## index`). */
  isV2(): boolean {
    return (
      this.#hasV2Marker ||
      this.#blocks.some((b) => b.kind === "core" || b.kind === "index")
    );
  }

  /** Next safe note number in this document. */
  nextNum(): number {
    return this.#next;
  }

  /** Advances the internal allocator to at least `minNext` for cross-file uniqueness. */
  ensureMinNext(minNext: number): void {
    if (minNext > this.#next) this.#next = minNext;
  }

  /** Non-empty lines under `## pinned` (read-only; never mutated by automation). */
  pinnedLines(): string[] {
    const out: string[] = [];
    for (const block of this.#blocks) {
      if (block.kind !== "pinned") continue;
      for (const line of block.lines) {
        if (line.trim().length > 0) out.push(line);
      }
    }
    return out;
  }

  /** Non-empty lines under `## index`. */
  indexLines(): string[] {
    const out: string[] = [];
    for (const block of this.#blocks) {
      if (block.kind !== "index") continue;
      for (const line of block.lines) {
        if (line.trim().length > 0) out.push(line);
      }
    }
    return out;
  }

  /**
   * Replaces or inserts the `## index` block. Leaves `changed` false when
   * the normalized index lines are already identical.
   */
  setIndex(lines: readonly string[]): void {
    const clean = lines
      .map((line) => flattenMemoryText(line))
      .filter((line) => line.length > 0);
    const existing = this.#blocks.find(
      (b): b is Extract<Block, { kind: "index" }> => b.kind === "index",
    );
    if (existing !== undefined) {
      const prev = existing.lines
        .map((l) => l.trim())
        .filter((l) => l.length > 0);
      if (
        prev.length === clean.length &&
        prev.every((line, idx) => line === clean[idx])
      ) {
        return;
      }
      this.#settle(true);
      existing.lines = clean;
      return;
    }
    if (clean.length === 0) return;
    this.#settle(true);
    // Keep stable order: ## pinned -> ## index -> ## core / sections.
    const pinnedIdx = this.#blocks.findIndex((b) => b.kind === "pinned");
    const insertAt =
      pinnedIdx >= 0
        ? pinnedIdx + 1
        : this.#blocks.findIndex(
            (b) => b.kind === "core" || b.kind === "section",
          );
    const indexBlock: Block = {
      kind: "index",
      heading: "## index",
      lines: clean,
    };
    if (insertAt < 0) this.#blocks.push(indexBlock);
    else this.#blocks.splice(insertAt, 0, indexBlock);
  }

  /** Notes in file order (from `## core` and v1 sections; excludes `## pinned`). */
  notes(section?: MemorySection): MemoryNote[] {
    const out: MemoryNote[] = [];
    for (const block of this.#blocks) {
      if (block.kind !== "section" && block.kind !== "core") continue;
      if (
        block.kind === "section" &&
        section !== undefined &&
        block.section !== section
      )
        continue;
      for (const line of block.lines) {
        if (line.kind !== "note") continue;
        if (section !== undefined && line.section !== section) continue;
        out.push(copyNote(line));
      }
    }
    return out;
  }

  /** Whether any mutating operation changed the document since parsing. */
  get changed(): boolean {
    return this.#settled;
  }

  /**
   * Appends a note to its section (or `## core` in v2 documents) and returns a copy.
   * Empty text adds nothing and returns undefined.
   */
  add(
    section: MemorySection,
    text: string,
    options?: MemoryAddOptions,
  ): MemoryNote | undefined {
    const flat = flattenMemoryText(text);
    if (flat.length === 0) return undefined;

    const useCore =
      options?.targetCore === true ||
      (options?.targetCore !== false &&
        this.#blocks.some((b) => b.kind === "core"));

    this.#settle(useCore);
    const note: NoteLine = {
      kind: "note",
      section,
      num: this.#next++,
      text: flat,
      ...(options?.date === undefined ? {} : { date: options.date }),
      ...(options?.author === undefined ? {} : { author: options.author }),
      ...(useCore ? { inCore: true } : {}),
      source: undefined,
    };

    const block = useCore
      ? this.#ensureCoreBlock()
      : this.#lastSection(section);
    const lines = block.lines;
    let at = lines.length;
    while (at > 0 && lines[at - 1]!.kind !== "note") at -= 1;
    if (at === 0) {
      at = lines.length;
      while (at > 0 && isBlank(lines[at - 1]!)) at -= 1;
    }
    lines.splice(at, 0, note);
    return copyNote(note);
  }

  /**
   * Inserts a note while preserving its existing number (idempotent by number).
   * Used for cross-file moves, migration, and archive restoration.
   */
  addWithNum(note: MemoryNote, targetCore = false): boolean {
    const flat = flattenMemoryText(note.text);
    if (flat.length === 0) return false;
    if (this.notes().some((existing) => existing.num === note.num))
      return false;

    const useCore =
      targetCore ||
      note.inCore === true ||
      this.#blocks.some((b) => b.kind === "core");
    this.#settle(useCore);
    if (note.num >= this.#next) this.#next = note.num + 1;

    const entry: NoteLine = {
      kind: "note",
      section: note.section,
      num: note.num,
      text: flat,
      ...(note.date === undefined ? {} : { date: note.date }),
      ...(note.author === undefined ? {} : { author: note.author }),
      ...(useCore ? { inCore: true } : {}),
      source: undefined,
    };

    const block = useCore
      ? this.#ensureCoreBlock()
      : this.#lastSection(note.section);
    const lines = block.lines;
    let at = lines.length;
    while (at > 0 && lines[at - 1]!.kind !== "note") at -= 1;
    if (at === 0) {
      at = lines.length;
      while (at > 0 && isBlank(lines[at - 1]!)) at -= 1;
    }
    lines.splice(at, 0, entry);
    return true;
  }

  /** Removes the note with `num` (never touches `## pinned`); false if absent. */
  remove(num: number): boolean {
    for (const block of this.#blocks) {
      if (block.kind !== "section" && block.kind !== "core") continue;
      const at = block.lines.findIndex(
        (line) => line.kind === "note" && line.num === num,
      );
      if (at < 0) continue;
      this.#settle(block.kind === "core");
      block.lines.splice(at, 1);
      return true;
    }
    return false;
  }

  /** Ensures the v2 marker header is present at the top of the document. */
  ensureV2Header(): void {
    if (this.#hasV2Marker) return;
    this.#settle(true);
    this.#hasV2Marker = true;
    const first = this.#blocks[0];
    if (first !== undefined && first.kind === "text") {
      if (!first.lines.some((l) => l.trim() === MEMORY_V2_MARKER)) {
        first.lines.unshift(MEMORY_V2_MARKER);
      }
    } else {
      this.#blocks.unshift({
        kind: "text",
        lines: [MEMORY_V2_MARKER, MEMORY_HEADER],
      });
    }
  }

  render(): string {
    const lines: string[] = [];
    for (const block of this.#blocks) {
      if (block.kind === "text") {
        lines.push(...block.lines);
        continue;
      }
      if (block.kind === "pinned" || block.kind === "index") {
        lines.push(block.heading, ...block.lines);
        continue;
      }
      lines.push(block.heading);
      for (const line of block.lines) {
        lines.push(
          line.kind === "text" ? line.line : (line.source ?? renderNote(line)),
        );
      }
    }
    return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
  }

  #ensureCoreBlock(): Extract<Block, { kind: "core" }> {
    const existing = this.#blocks.find(
      (b): b is Extract<Block, { kind: "core" }> => b.kind === "core",
    );
    if (existing !== undefined) return existing;
    const core: Extract<Block, { kind: "core" }> = {
      kind: "core",
      heading: "## core",
      lines: [],
    };
    this.#blocks.push(core);
    return core;
  }

  #lastSection(section: MemorySection): Extract<Block, { kind: "section" }> {
    for (let i = this.#blocks.length - 1; i >= 0; i--) {
      const block = this.#blocks[i]!;
      if (block.kind === "section" && block.section === section) return block;
    }
    throw new Error(`no ## ${section} section after settling`);
  }

  /** Run once before the first mutation: solidifies assigned numbers and ensures headings. */
  #settle(v2Mode = false): void {
    if (this.#settled) {
      if (v2Mode) this.#ensureCoreBlock();
      return;
    }
    this.#settled = true;
    for (const block of this.#blocks) {
      if (block.kind !== "section" && block.kind !== "core") continue;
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
    if (blank) {
      this.#blocks = v2Mode
        ? [{ kind: "text", lines: [MEMORY_V2_MARKER, MEMORY_HEADER] }]
        : [{ kind: "text", lines: [MEMORY_HEADER] }];
      if (v2Mode) this.#hasV2Marker = true;
    }

    if (v2Mode) {
      this.#ensureCoreBlock();
      return;
    }

    // Preserve legacy v1 layout when no ## core block exists.
    if (!this.#blocks.some((b) => b.kind === "core")) {
      for (const section of MEMORY_SECTIONS) {
        if (
          this.#blocks.some(
            (b) => b.kind === "section" && b.section === section,
          )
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
}
