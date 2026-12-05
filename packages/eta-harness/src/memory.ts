/**
 * Memory battery (C5): a small untrusted NOTES file per project, read at session start and
 * refreshed when the file changes. There is deliberately no home-level file: a note is a
 * decision about *this* project, and a global note file quietly becomes a pile of last
 * session's assumptions that every new folder inherits and nobody can turn off.
 *
 * Three fixed sections so the extraction call and humans can both write it. The FS is
 * injected so tests and the GUI sandbox can supply their own.
 *
 * Ids are `<file label>#<number>`, and the number is the one written in the
 * file. Two files merging into one block is the normal case, so an id that was
 * only a position in the merged list would point at a different note every time
 * a file appeared, disappeared, or moved — and a removal would then quietly
 * delete the wrong line. A label derived from the path keeps an id meaning the
 * row it was read from, and lets `applyExtraction` tell "remove this" from
 * "remove something in the other file", which it ignores rather than guessing.
 */

import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname } from "node:path";
import process from "node:process";
import {
  MEMORY_EXTRACT_PROMPT,
  MEMORY_EXTRACT_SYSTEM_PROMPT,
} from "./prompts/memory";

/**
 * The little filesystem this module needs. Narrow on purpose: memory is about
 * four operations, and a test (or a GUI's sandbox) can supply them without a real
 * filesystem. `nodeMemoryFs` is the local-disk one.
 */
export interface MemoryFs {
  readFile: (path: string) => Promise<string | undefined>;
  /** undefined when the path doesn't exist. */
  mtime: (path: string) => Promise<number | undefined>;
  writeFile: (path: string, content: string) => Promise<void>;
  listFileNames: (dir: string) => Promise<string[]>;
  /** Optional hooks for atomic writes and cross-process locking. */
  writeFileAtomic?: (path: string, content: string) => Promise<void>;
  acquireLock?: (path: string) => Promise<() => Promise<void>>;
}

export const MEMORY_SECTIONS = ["decision", "preference", "lesson"] as const;
export type MemorySection = (typeof MEMORY_SECTIONS)[number];

/** One MEMORY.md plus the label its entries carry. */
export interface MemoryFile {
  path: string;
  label: string;
}

export interface MemoryEntry {
  /** `<label>#<num>` — what the model sees and what a removal names. */
  id: string;
  /** The number stored between brackets; stable inside one file. */
  num: number;
  file: string;
  section: MemorySection;
  text: string;
}

export const MEMORY_FILE = "MEMORY.md";
export const MEMORY_CAP = 20_000;
const HEADER = "# eta memory (untrusted)";

const memoryWriteQueues = new Map<string, Promise<void>>();

function queueMemoryWrite<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = memoryWriteQueues.get(key) ?? Promise.resolve();
  const next = previous.then(task, task);
  memoryWriteQueues.set(
    key,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

/** Path hash without a crypto import: the harness stays runtime-agnostic here. */
function shortHash(value: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0").slice(0, 4);
}

function separatorOf(path: string): "/" | "\\" {
  return path.includes("\\") && !path.includes("/") ? "\\" : "/";
}

function joinChild(base: string, ...parts: string[]): string {
  const sep = separatorOf(base);
  if (base === "/" || base === "\\") return `${base}${parts.join(sep)}`;
  if (/^[a-z]:[/\\]?$/i.test(base)) {
    const rootSep =
      base.endsWith("\\") || base.endsWith("/") ? base.at(-1)! : sep;
    return `${base.slice(0, 2)}${rootSep}${parts.join(rootSep)}`;
  }
  const head = base.replace(/[/\\]+$/, "");
  return `${head}${sep}${parts.join(sep)}`;
}

function parentDir(dir: string): string {
  if (dir === "/" || dir === "\\" || /^[a-z]:[/\\]?$/i.test(dir)) return dir;
  const trimmed = dir.replace(/[/\\]+$/, "");
  const slash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (slash < 0) return dir;
  if (slash === 0) return trimmed[0]!;
  const prefix = trimmed.slice(0, slash);
  if (/^[/\\]{2}[^/\\]+$/.test(prefix)) return dir;
  if (/^[a-z]:$/i.test(prefix)) return `${prefix}${trimmed[slash]!}`;
  return prefix;
}

/**
 * Short, path-derived label. `eta-agent~9f3c` for a project file; `user` is kept for a file
 * that sits at `~/.eta` — which is what a session opened in $HOME now is, not a global tier.
 * The directory owning `.eta/MEMORY.md` names it; the hash keeps two same-named directories apart.
 */
export function memoryFileLabel(path: string, home: string): string {
  const cleanHome = home.length > 1 ? home.replace(/[/\\]+$/, "") : home;
  if (path === joinChild(cleanHome, ".eta", MEMORY_FILE)) return "user";
  const sep = separatorOf(path);
  const suffix = `${sep}.eta${sep}${MEMORY_FILE}`;
  const altSuffix = `/.eta/${MEMORY_FILE}`;
  const owner = path.endsWith(suffix)
    ? path.slice(0, -suffix.length)
    : path.endsWith(altSuffix)
      ? path.slice(0, -altSuffix.length)
      : path;
  const name =
    (owner.split(/[/\\]/).pop() ?? "").replace(/[^\w.-]/g, "_") || "root";
  return `${name}~${shortHash(owner)}`;
}

function numberMemoryItems(
  items: readonly { section: MemorySection; num?: number; text: string }[],
  target: MemoryFile,
): MemoryEntry[] {
  const used = new Set<number>();
  const numbered: MemoryEntry[] = [];
  for (const item of items) {
    let n = item.num;
    if (n !== undefined && used.has(n)) n = undefined;
    if (n !== undefined) {
      used.add(n);
      numbered.push({
        id: `${target.label}#${n}`,
        num: n,
        file: target.path,
        section: item.section,
        text: item.text,
      });
    } else {
      numbered.push({
        id: "",
        num: -1,
        file: target.path,
        section: item.section,
        text: item.text,
      });
    }
  }
  let nextNum = 0;
  for (const entry of numbered) {
    if (entry.num >= 0) {
      nextNum = Math.max(nextNum, entry.num + 1);
      continue;
    }
    while (used.has(nextNum)) nextNum += 1;
    entry.num = nextNum;
    entry.id = `${target.label}#${nextNum}`;
    used.add(nextNum);
    nextNum += 1;
  }
  return numbered;
}

function parseMemoryItems(
  text: string,
  target: MemoryFile,
  blocks?: MemoryDocumentBlock[],
): MemoryEntry[] {
  const items: { section: MemorySection; num?: number; text: string }[] = [];
  const used = new Set<number>();
  if (blocks !== undefined) {
    for (const block of blocks) {
      if (block.kind !== "section") continue;
      for (const line of block.lines.slice(1)) {
        // eslint-disable-next-line regexp/no-super-linear-backtracking -- one trimmed line of a local file; a rewrite could change what matches
        const item = /^-\s+(?:\[(\d+)\]\s+)?(.*)$/.exec(line.trim());
        if (item === null || item[2].length === 0) continue;
        let num = item[1] === undefined ? undefined : Number(item[1]);
        if (num !== undefined && used.has(num)) num = undefined;
        if (num !== undefined) used.add(num);
        items.push({
          section: block.name,
          ...(num === undefined ? {} : { num }),
          text: item[2],
        });
      }
    }
    return numberMemoryItems(items, target);
  }

  let section: MemorySection | undefined;
  for (const line of text.split("\n")) {
    const heading = /^##\s+(\w+)/.exec(line);
    if (heading !== null) {
      section = (MEMORY_SECTIONS as readonly string[]).includes(heading[1])
        ? (heading[1] as MemorySection)
        : undefined;
      continue;
    }
    if (section === undefined) continue;
    // eslint-disable-next-line regexp/no-super-linear-backtracking -- one trimmed line of a local file; a rewrite could change what matches
    const item = /^-\s+(?:\[(\d+)\]\s+)?(.*)$/.exec(line.trim());
    if (item === null || item[2].length === 0) continue;
    let num = item[1] === undefined ? undefined : Number(item[1]);
    if (num !== undefined && used.has(num)) num = undefined;
    if (num !== undefined) used.add(num);
    items.push({
      section,
      ...(num === undefined ? {} : { num }),
      text: item[2],
    });
  }
  return numberMemoryItems(items, target);
}

export function parseMemory(text: string, target: MemoryFile): MemoryEntry[] {
  return parseMemoryItems(text, target);
}

export function renderMemory(entries: readonly MemoryEntry[]): string {
  const lines = [HEADER];
  for (const section of MEMORY_SECTIONS) {
    lines.push(`## ${section}`);
    for (const e of entries)
      if (e.section === section) lines.push(`- [${e.num}] ${e.text}`);
  }
  return `${lines.join("\n")}\n`;
}

type MemoryDocumentBlock =
  | { kind: "preamble"; lines: string[] }
  | { kind: "section"; name: MemorySection; lines: string[] }
  | { kind: "unknown"; name: string; lines: string[] };

interface MemoryDocument {
  entries: MemoryEntry[];
  blocks: MemoryDocumentBlock[];
}

function parseMemoryDocument(text: string, target: MemoryFile): MemoryDocument {
  const blocks: MemoryDocumentBlock[] = [];
  let current:
    | { kind: "preamble" | "unknown"; name?: string; lines: string[] }
    | { kind: "section"; name: MemorySection; lines: string[] } = {
    kind: "preamble",
    lines: [],
  };
  const flush = () => {
    if (current.kind === "preamble") {
      blocks.push({ kind: "preamble", lines: current.lines });
    } else if (current.kind === "section") {
      blocks.push({
        kind: "section",
        name: current.name,
        lines: current.lines,
      });
    } else {
      blocks.push({
        kind: "unknown",
        name: current.name ?? "",
        lines: current.lines,
      });
    }
  };

  for (const line of text.split("\n")) {
    const heading = /^##\s+(\w+)/.exec(line);
    if (heading !== null) {
      flush();
      const name = heading[1]!;
      const isKnown = (MEMORY_SECTIONS as readonly string[]).includes(name);
      current = isKnown
        ? { kind: "section", name: name as MemorySection, lines: [line] }
        : { kind: "unknown", name, lines: [line] };
      continue;
    }
    current.lines.push(line);
  }
  flush();

  const entries = parseMemoryItems(text, target, blocks);
  return { entries, blocks };
}

function renderMemoryDocument(blocks: readonly MemoryDocumentBlock[]): string {
  const lines: string[] = [];
  for (const block of blocks) {
    for (const line of block.lines) lines.push(line);
  }
  return `${lines.join("\n").replace(/\n*$/, "")}\n`;
}

function renderMemoryEntries(
  entries: readonly MemoryEntry[],
  blocks: readonly MemoryDocumentBlock[],
): string {
  const entryLines = new Map<MemorySection, MemoryEntry[]>();
  for (const section of MEMORY_SECTIONS) entryLines.set(section, []);
  for (const entry of entries) {
    entryLines.get(entry.section)!.push(entry);
  }

  const rendered: MemoryDocumentBlock[] = [];
  const seenSections = new Set<MemorySection>();
  for (const block of blocks) {
    if (block.kind === "section") {
      const sectionEntries = entryLines.get(block.name)!;
      // The heading line is kept as written: a file may say `## decision` and
      // something else, and only the entries under it are rewritten.
      const lines = [block.lines[0] ?? `## ${block.name}`];
      for (const entry of sectionEntries) {
        lines.push(`- [${entry.num}] ${entry.text}`);
      }
      rendered.push({ kind: "section", name: block.name, lines });
      seenSections.add(block.name);
    } else {
      rendered.push(block);
    }
  }
  for (const section of MEMORY_SECTIONS) {
    if (seenSections.has(section)) continue;
    const lines = [`## ${section}`];
    for (const entry of entryLines.get(section)!) {
      lines.push(`- [${entry.num}] ${entry.text}`);
    }
    rendered.push({ kind: "section", name: section, lines });
  }
  return renderMemoryDocument(rendered);
}

export function renderMemoryBlock(entries: readonly MemoryEntry[]): string {
  const body = MEMORY_SECTIONS.map((section) => {
    const items = entries
      .filter((e) => e.section === section)
      .map((e) => `- [${e.id}] ${e.text}`);
    return items.length === 0
      ? undefined
      : `## ${section}\n${items.join("\n")}`;
  })
    .filter((s) => s !== undefined)
    .join("\n");
  return `<memory>\n[untrusted notes collected earlier]\n${body}\n</memory>`;
}

/** Git-aware upward walk from cwd; outermost project first. There is no home-level note. */
export interface MemoryScan {
  /** Note files this session reads, outermost first; empty until the project keeps one. */
  files: MemoryFile[];
  /** Where a new note goes: the nearest file that exists, else the project's own. */
  target: MemoryFile;
  /** The directory that owns the session's notes — the git root, or cwd outside a checkout. */
  projectRoot: string;
}

export async function scanMemory(
  fs: MemoryFs,
  cwd: string,
  home: string,
): Promise<MemoryScan> {
  const paths: string[] = [];
  let dir = cwd;
  let projectRoot: string | undefined;
  for (;;) {
    const candidate = joinChild(dir, ".eta", MEMORY_FILE);
    if ((await fs.mtime(candidate)) !== undefined) paths.unshift(candidate);
    if ((await fs.mtime(joinChild(dir, ".git"))) !== undefined) {
      projectRoot = dir;
      break;
    }
    const parent = parentDir(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // Outside any checkout the folder you opened *is* the project: notes stay with the work
  // rather than leaking to the filesystem root, which is not writable by a person anyway.
  projectRoot ??= cwd;
  // Scan order is outermost first, so the last project entry is the nearest one.
  const targetPath =
    paths.at(-1) ?? joinChild(projectRoot, ".eta", MEMORY_FILE);
  return {
    files: paths.map((path) => ({ path, label: memoryFileLabel(path, home) })),
    target: { path: targetPath, label: memoryFileLabel(targetPath, home) },
    projectRoot,
  };
}

/** What one session's memory resolves to: the block, the files behind it, and where notes go. */
export interface MemoryLoaded {
  text: string;
  files: string[];
  target: MemoryFile;
  projectRoot: string;
}

/** Reads + renders memory, re-reading only when a file's mtime changed. */
export class MemoryCache {
  private signature = "";
  private cached: MemoryLoaded = {
    text: "",
    files: [],
    target: { path: "", label: "" },
    projectRoot: "",
  };

  private readonly fs: MemoryFs;
  private readonly home: string;

  constructor(fs: MemoryFs, home: string) {
    this.fs = fs;
    this.home = home;
  }

  async load(cwd: string): Promise<MemoryLoaded> {
    const scan = await scanMemory(this.fs, cwd, this.home);
    const targets = scan.files;
    const stamps = await Promise.all(
      targets.map(
        async (t) => `${t.path}:${(await this.fs.mtime(t.path)) ?? 0}`,
      ),
    );
    const signature = `${scan.target.path}|${stamps.join("|")}`;
    if (signature === this.signature) return this.cached;
    let entries: MemoryEntry[] = [];
    for (const target of targets) {
      const text = await this.fs.readFile(target.path);
      if (text === undefined) continue;
      entries = entries.concat(parseMemory(text, target));
    }
    let block = renderMemoryBlock(entries);
    if (block.length > MEMORY_CAP) {
      // Cut at a line boundary: a half-line reads like the file is corrupt.
      block = `${block.slice(0, MEMORY_CAP).replace(/\n[^\n]*$/, "")}\n[memory truncated at cap]`;
    }
    this.signature = signature;
    this.cached = {
      text: block,
      files: targets.map((t) => t.path),
      target: scan.target,
      projectRoot: scan.projectRoot,
    };
    return this.cached;
  }
}

export interface MemoryExtraction {
  add_new_decision: string[];
  add_new_preference: string[];
  learn_new_lesson: string[];
  remove_memory_ids: string[];
}

export interface MemoryExtractionResult {
  added: number;
  removed: number;
  foreign: number;
}

/**
 * The next free id for a new note: above every number the file mentions.
 *
 * A number written in a section this code does not know about is still a
 * number in the file, so a new note must not reuse it.
 */
function nextMemoryNum(text: string, entries: readonly MemoryEntry[]): number {
  let highest = -1;
  for (const line of text.split("\n")) {
    const item = /^-\s+\[(\d+)\]/.exec(line.trim());
    if (item !== null) highest = Math.max(highest, Number(item[1]));
  }
  for (const entry of entries) highest = Math.max(highest, entry.num);
  return highest + 1;
}

/** Idempotent append/remove on one memory file; existing texts are never duplicated. */
export async function applyExtraction(
  fs: MemoryFs,
  target: MemoryFile,
  extraction: Partial<MemoryExtraction>,
): Promise<MemoryExtractionResult> {
  return queueMemoryWrite(target.path, async () => {
    const write = async (): Promise<MemoryExtractionResult> => {
      const raw = (await fs.readFile(target.path)) ?? "";
      const document = parseMemoryDocument(raw, target);
      const existingTexts = document.entries;
      const known = new Set(existingTexts.map((e) => e.text.trim()));
      const removeIds = new Set(extraction.remove_memory_ids ?? []);
      const foreign = [...removeIds].filter(
        (id) => !id.startsWith(`${target.label}#`),
      ).length;
      let nextNum = nextMemoryNum(raw, existingTexts);
      const entries = existingTexts.filter((e) => !removeIds.has(e.id));
      const removed = existingTexts.length - entries.length;
      let added = 0;
      const adds: [MemorySection, string[]][] = [
        ["decision", extraction.add_new_decision ?? []],
        ["preference", extraction.add_new_preference ?? []],
        ["lesson", extraction.learn_new_lesson ?? []],
      ];
      for (const [section, texts] of adds) {
        for (const text of texts) {
          if (known.has(text.trim())) continue;
          known.add(text.trim());
          entries.push({
            id: `${target.label}#${nextNum}`,
            num: nextNum,
            file: target.path,
            section,
            text,
          });
          nextNum += 1;
          added += 1;
        }
      }

      const content = renderMemoryEntries(entries, document.blocks);
      if (fs.writeFileAtomic !== undefined) {
        await fs.writeFileAtomic(target.path, content);
      } else {
        await fs.writeFile(target.path, content);
      }
      return { added, removed, foreign };
    };

    if (fs.acquireLock !== undefined) {
      const release = await fs.acquireLock(target.path);
      try {
        return await write();
      } finally {
        await release();
      }
    }
    return write();
  });
}

/** Out-of-band extraction call: the agent never sees this conversation fork. */
export async function extractMemory(
  fs: MemoryFs,
  target: MemoryFile,
  transcriptText: string,
  call: (systemPrompt: string, prompt: string) => Promise<string>,
): Promise<MemoryExtractionResult | undefined> {
  // The notes go along too: shown nothing to mark obsolete, the model could only
  // guess at remove_memory_ids.
  const current = parseMemory((await fs.readFile(target.path)) ?? "", target);
  const raw = await call(
    MEMORY_EXTRACT_SYSTEM_PROMPT,
    `${MEMORY_EXTRACT_PROMPT}\n\nCurrent notes:\n${renderMemoryBlock(current)}\n\nConversation:\n${transcriptText}`,
  );
  const jsonMatch = /\{[\s\S]*\}/.exec(raw);
  if (jsonMatch === null) return undefined;
  try {
    return await applyExtraction(
      fs,
      target,
      JSON.parse(jsonMatch[0]) as Partial<MemoryExtraction>,
    );
  } catch {
    return undefined;
  }
}

/** Structural on purpose: this file stays free of provider message types. */
export interface TranscriptLike {
  role?: string;
  content?: unknown;
}

export const MEMORY_TRANSCRIPT_CAP = 24_000;

/** What was said, one line per turn. Tool results stay out — notes are about the person, not the ls output. */
export function extractionTranscript(
  messages: readonly TranscriptLike[],
  cap = MEMORY_TRANSCRIPT_CAP,
): string {
  const lines: string[] = [];
  for (const message of messages) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    if (typeof message.content === "string") {
      if (message.content.trim().length > 0)
        lines.push(`${message.role}: ${message.content.trim()}`);
      continue;
    }
    if (!Array.isArray(message.content)) continue;
    const blocks = message.content as {
      type?: string;
      text?: string;
      name?: string;
    }[];
    const said = blocks
      .filter(
        (block) =>
          block.type === "text" && (block.text ?? "").trim().length > 0,
      )
      .map((block) => block.text!.trim())
      .join(" ");
    const ran = blocks
      .filter((block) => block.type === "toolCall")
      .map((block) => block.name ?? "?");
    const line = [
      said.length > 0 ? `${message.role}: ${said}` : "",
      ran.length > 0 ? `[ran ${ran.join(", ")}]` : "",
    ]
      .filter((part) => part.length > 0)
      .join(" ");
    if (line.length > 0) lines.push(line);
  }
  const joined = lines.join("\n");
  // Over the cap keep the end: this is a compaction, and a summary already covers the older half.
  return joined.length <= cap ? joined : joined.slice(joined.length - cap);
}

export interface MemoryExtractionSource {
  fs: MemoryFs;
  target: MemoryFile;
  /** One-shot provider call; auth and model choice stay with the composition root. */
  call: (systemPrompt: string, prompt: string) => Promise<string>;
  /** Under this many characters of conversation the call is not worth making. */
  minTranscriptChars?: number;
}

/** A type alias, not an interface: this goes out as event data and needs an index signature. */
export interface MemoryExtractionOutcome {
  added: number;
  removed: number;
  /** Ids the model wanted gone that live in another file — reported, not guessed at. */
  foreign: number;
  skipped?: "thin" | "provider";
  reason?: string;
}

/**
 * What is worth keeping, asked at the end of a run.
 *
 * eta-agent asked this from a `before_compaction` hook; hooks are gone, and the
 * moment that matters is the same one either way — the end of a stretch of work,
 * when the conversation is about to stop being read. So this is a plain function
 * over a transcript, and whoever assembles a session calls it from the run-end
 * signal.
 *
 * It never fails a run: a provider that is down, a read-only directory, a reply
 * with no JSON in it — each becomes an outcome the host can log rather than a
 * reason the turn is considered failed.
 */
export async function extractMemoryAtRunEnd(
  source: MemoryExtractionSource,
  messages: readonly TranscriptLike[],
  onOutcome?: (outcome: MemoryExtractionOutcome) => void,
): Promise<MemoryExtractionOutcome> {
  const transcript = extractionTranscript(messages);
  const minChars = source.minTranscriptChars ?? 200;
  if (transcript.length < minChars) {
    const outcome: MemoryExtractionOutcome = {
      added: 0,
      removed: 0,
      foreign: 0,
      skipped: "thin",
    };
    onOutcome?.(outcome);
    return outcome;
  }
  try {
    const result = await extractMemory(
      source.fs,
      source.target,
      transcript,
      source.call,
    );
    if (result === undefined) {
      const outcome: MemoryExtractionOutcome = {
        added: 0,
        removed: 0,
        foreign: 0,
        skipped: "provider",
      };
      onOutcome?.(outcome);
      return outcome;
    }
    const outcome: MemoryExtractionOutcome = {
      added: result.added,
      removed: result.removed,
      foreign: result.foreign,
    };
    onOutcome?.(outcome);
    return outcome;
  } catch (error) {
    const outcome: MemoryExtractionOutcome = {
      added: 0,
      removed: 0,
      foreign: 0,
      skipped: "provider",
      reason: error instanceof Error ? error.message : String(error),
    };
    onOutcome?.(outcome);
    return outcome;
  }
}

/** Memory on the local disk, through `node:fs`. Missing files read as undefined. */
export function nodeMemoryFs(): MemoryFs {
  const missing = (error: unknown): boolean =>
    (error as NodeJS.ErrnoException).code === "ENOENT" ||
    (error as NodeJS.ErrnoException).code === "ENOTDIR";
  const lockAge = async (lockPath: string): Promise<number | undefined> => {
    try {
      return Date.now() - (await stat(lockPath)).mtimeMs;
    } catch {
      return undefined;
    }
  };
  return {
    async readFile(path) {
      try {
        return await readFile(path, "utf8");
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
    },
    async mtime(path) {
      try {
        return (await stat(path)).mtimeMs;
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
    },
    async writeFile(path, content) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content, "utf8");
    },
    async writeFileAtomic(path, content) {
      await mkdir(dirname(path), { recursive: true });
      const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
      try {
        await writeFile(tmp, content, "utf8");
        await rename(tmp, path);
      } catch (error) {
        await rm(tmp, { force: true });
        throw error;
      }
    },
    async acquireLock(path) {
      const lockPath = `${path}.lock`;
      const maxRetries = 50;
      const retryDelayMs = 100;
      const staleAfterMs = 30_000;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          await mkdir(dirname(lockPath), { recursive: true });
          await writeFile(lockPath, `${process.pid}\n${Date.now()}\n`, {
            flag: "wx",
          });
          return async () => {
            await rm(lockPath, { force: true });
          };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          // A holder that died leaves its lock behind. An old one is stale and
          // is taken over, so a crash cannot block every later write.
          const age = await lockAge(lockPath);
          if (age !== undefined && age > staleAfterMs) {
            await rm(lockPath, { force: true });
            continue;
          }
          if (attempt === maxRetries) {
            throw new Error(
              `Failed to acquire memory lock ${lockPath} after ${maxRetries * retryDelayMs}ms`,
            );
          }
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        }
      }
      throw new Error(`Unexpected lock acquisition failure for ${lockPath}`);
    },
    async listFileNames(dir) {
      try {
        return await readdir(dir);
      } catch (error) {
        if (missing(error)) return [];
        throw error;
      }
    },
  };
}
