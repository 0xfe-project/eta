import type { SearchWorld } from "./support/search-world";
import { describe, expect, it } from "vitest";
import { fold } from "../src/search/fold";
import { SearchIndexReader } from "../src/search/reader";
import { SNIPPET_BEFORE, SNIPPET_LENGTH } from "../src/search/rules";
import { SearchIndexWriter } from "../src/search/writer";
import {
  between,
  pick,
  searchWorld,
  seededRandom,
} from "./support/search-world";

function referencePiece(char: string): string {
  if (char.length === 1 && char.charCodeAt(0) < 0x80) return char.toLowerCase();
  return char.normalize("NFKC").toLowerCase();
}

function referenceFold(text: string): string {
  let out = "";
  for (const char of text) out += referencePiece(char);
  return out;
}

function referenceCodePointOfFolded(text: string, unit: number): number {
  let units = 0;
  let codePoint = 0;
  for (const char of text) {
    units += referencePiece(char).length;
    if (units > unit) return codePoint;
    codePoint += 1;
  }
  return codePoint;
}

interface ReferenceSnippet {
  text: string;
  before: boolean;
  after: boolean;
}

function referenceSnippetAt(text: string, codePoint: number): ReferenceSnippet {
  const chars = Array.from(text);
  const from = Math.max(0, codePoint - SNIPPET_BEFORE);
  const to = Math.min(chars.length, from + SNIPPET_LENGTH);
  return {
    text: chars.slice(from, to).join("").replace(/\s+/g, " "),
    before: from > 0,
    after: to < chars.length,
  };
}

function referenceSnippetOf(
  text: string,
  query: string,
): ReferenceSnippet | undefined {
  const needle = referenceFold(query.trim());
  if (needle === "") return undefined;
  const at = referenceFold(text).indexOf(needle);
  if (at === -1) return undefined;
  return referenceSnippetAt(text, referenceCodePointOfFolded(text, at));
}

type Source = (rng: () => number) => string;

function codePointSource(low: number, high: number): Source {
  return (rng) => String.fromCodePoint(between(rng, low, high));
}

function oneOf(items: readonly string[]): Source {
  return (rng) => pick(rng, items);
}

const ANY_SAFE_CODE_POINT: Source = (rng) => {
  const codePoint = between(rng, 0x80, 0x10f7ff);
  return String.fromCodePoint(
    codePoint >= 0xd800 ? codePoint + 0x800 : codePoint,
  );
};

const LENGTH_CHANGING = [
  "…",
  "ﬁ",
  "İ",
  "№",
  "Ⅸ",
  "℃",
  "ǅ",
  "½",
  "㎏",
  "ŉ",
  "㌀",
  "ﬀ",
];

const SPECIAL_CASES = ["ẞ", "Σ", "ΑΣ", "K", "Å", "ſ", "Ωmega"];

const DATABASE_SOURCES: readonly Source[] = [
  codePointSource(0x61, 0x7a),
  codePointSource(0x41, 0x5a),
  codePointSource(0x20, 0x7e),
  oneOf(["\t", "\n", "\r", "\u00A0", "\u3000", "\u2028", "\uFEFF"]),
  codePointSource(0x4e00, 0x9fff),
  codePointSource(0x3400, 0x4dbf),
  codePointSource(0xff01, 0xff5e),
  codePointSource(0xff61, 0xff9f),
  codePointSource(0x3041, 0x30ff),
  codePointSource(0xc0, 0xff),
  codePointSource(0x370, 0x4ff),
  (rng) =>
    `${pick(rng, ["e", "A", "n", "o"])}${String.fromCodePoint(between(rng, 0x300, 0x36f))}`,
  codePointSource(0x1f300, 0x1f64f),
  codePointSource(0x20000, 0x2a6df),
  codePointSource(0x10400, 0x1044f),
  codePointSource(0x1d400, 0x1d7ff),
  oneOf(LENGTH_CHANGING),
  oneOf(SPECIAL_CASES),
  ANY_SAFE_CODE_POINT,
];

const FOLD_SOURCES: readonly Source[] = [
  ...DATABASE_SOURCES,
  codePointSource(0xd800, 0xdbff),
  codePointSource(0xdc00, 0xdfff),
  codePointSource(0, 0x10ffff),
];

function surrogateBoundary(rng: () => number): string {
  const high = String.fromCharCode(between(rng, 0xd800, 0xdbff));
  const low = String.fromCharCode(between(rng, 0xdc00, 0xdfff));
  return pick(rng, [
    `${high}${low}`,
    `${high}a`,
    `${high}\uFF21`,
    `${low}a`,
    low,
  ]);
}

function randomFoldText(rng: () => number, target: number): string {
  let text = "";
  while (text.length < target) {
    if (rng() < 0.05) text += surrogateBoundary(rng);
    else text += pick(rng, FOLD_SOURCES)(rng);
  }
  return text;
}

function foldTargetLength(rng: () => number, index: number): number {
  if (index % 40 === 0) return 0;
  if (index % 20 === 1) return between(rng, 40000, 50000);
  return between(rng, 1, 400);
}

function atomsOf(rng: () => number, count: number): string {
  let out = "";
  for (let i = 0; i < count; i += 1) out += pick(rng, DATABASE_SOURCES)(rng);
  return out;
}

const MARKERS = [
  "目标",
  "file",
  "ＦＩＬＥ",
  "ﬁle",
  "İstanbul",
  "e\u0301t",
  "😀目标",
  "目标🎉",
  "甲…乙",
  "…目标",
  "目标…",
  "№7",
  "Ⅸ世",
  "ǅ",
  "𝐀bc",
  "𐐀x",
  "ẞ",
  "ΑΣ",
  "甲 乙\n丙",
  "a\u0301b\u0308",
  "１２３",
  "ｶﾀｶﾅ",
  "中文ABC",
  "Ωmega",
];

const NEGATIVES = [
  "零零零零",
  "zzqjxk",
  "ＺＺＱＪ",
  "未出现的一段话",
  "\u0001",
];

const SPECIALS = [
  "😀",
  "𠀀",
  "𝐀",
  "𐐀",
  "👍🏽",
  "🇨🇳",
  "e\u0301",
  "a\u0308\u0301",
  "\uFF21",
  "ｶ",
  "…",
  "ﬁ",
  "İ",
  "№",
  "ẞ",
  "Σ",
  "ΑΣ",
  "中",
  "\u3000",
  "ǅ",
  "ŉ",
  "℃",
  "㌀",
];

const PREFIX_SIZES: readonly number[] = [
  0, 1, 29, 30, 31, 32, 60, 119, 150, 400,
];
const SUFFIX_SIZES: readonly number[] = [
  0, 1, 87, 88, 89, 90, 119, 120, 121, 300,
];

function randomBody(rng: () => number): string {
  const body =
    atomsOf(rng, pick(rng, PREFIX_SIZES)) +
    (rng() < 0.85 ? pick(rng, MARKERS) : "") +
    atomsOf(rng, pick(rng, SUFFIX_SIZES));
  return body === "" ? pick(rng, MARKERS) : body;
}

function cut(rng: () => number, text: string): string {
  const chars = Array.from(text);
  if (chars.length === 0) return "";
  const from = between(rng, 0, chars.length - 1);
  return chars.slice(from, from + between(rng, 1, 60)).join("");
}

function cutUnits(rng: () => number, text: string): string {
  if (text.length === 0) return "";
  const from = between(rng, 0, text.length - 1);
  return text.slice(from, from + between(rng, 1, 60));
}

function caseFlipped(rng: () => number, text: string): string {
  return rng() < 0.5 ? text.toUpperCase() : text.toLowerCase();
}

function widened(rng: () => number, text: string): string {
  return Array.from(text, (char) => {
    const code = char.codePointAt(0)!;
    return code >= 0x21 && code <= 0x7e && rng() < 0.5
      ? String.fromCodePoint(code + 0xfee0)
      : char;
  }).join("");
}

function randomQuery(rng: () => number, texts: readonly string[]): string {
  const roll = rng();
  const base =
    roll < 0.08
      ? pick(rng, NEGATIVES)
      : roll < 0.25
        ? pick(rng, MARKERS)
        : cut(rng, pick(rng, texts));
  const cased = rng() < 0.5 ? caseFlipped(rng, base) : base;
  const wide = rng() < 0.3 ? widened(rng, cased) : cased;
  return wide.trim() === "" ? pick(rng, MARKERS) : wide;
}

const ASCII_WORDS = [
  "The",
  "QUICK",
  "brown",
  "Fox",
  "JUMPS",
  "over",
  "LAZY",
  "dog",
  "Meeting",
  "NOTES",
  "Thanks",
  "ALICE",
  "bob",
  "CONFIG",
  "server",
  "Error",
];

function asciiText(rng: () => number): string {
  let out = "";
  const words = between(rng, 1, 60);
  for (let i = 0; i < words; i += 1)
    out += `${pick(rng, ASCII_WORDS)}${pick(rng, [" ", " ", ", ", ". ", "\n"])}`;
  return out;
}

interface StoredBody {
  id: string;
  text: string;
}

function appendBodies(
  world: SearchWorld,
  texts: readonly string[],
): readonly StoredBody[] {
  const conversationId = world.group("parity");
  return texts.map((text) => {
    const id = world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text,
    }).id;
    const stored = world.db
      .query<{ text: string }, [string]>(
        "SELECT text FROM message WHERE id = ?",
      )
      .get(id)!;
    return { id, text: stored.text };
  });
}

function syncIndex(world: SearchWorld): void {
  const writer = new SearchIndexWriter(world.indexPath, world.mainPath);
  try {
    writer.sync({ full: true });
  } finally {
    writer.close();
  }
}

function expectSearchMatchesReference(
  search: SearchIndexReader,
  bodies: readonly StoredBody[],
  query: string,
): number {
  const result = search.search({ query, limit: 100 });
  const expected: Record<string, ReferenceSnippet> = {};
  for (const body of bodies) {
    const snippet = referenceSnippetOf(body.text, query);
    if (snippet !== undefined) expected[body.id] = snippet;
  }
  expect(result.nextCursor).toBeUndefined();
  expect(
    Object.fromEntries(result.hits.map((hit) => [hit.messageId, hit.snippet])),
  ).toEqual(expected);
  return Object.keys(expected).length;
}

function runRound(
  texts: readonly string[],
  queries: readonly string[],
): number {
  const world = searchWorld();
  const search = new SearchIndexReader(world.indexPath, world.db, () => 0);
  try {
    const bodies = appendBodies(world, texts);
    syncIndex(world);
    let hits = 0;
    for (const query of queries)
      hits += expectSearchMatchesReference(search, bodies, query);
    return hits;
  } finally {
    search.close();
    world.close();
  }
}

describe("fold agrees with the per-code-point rule it replaced", () => {
  it("agrees on every code point, lone surrogates included", () => {
    const mismatches: number[] = [];
    for (let codePoint = 0; codePoint <= 0x10ffff; codePoint += 1) {
      const char = String.fromCodePoint(codePoint);
      if (fold(char) !== referenceFold(char)) mismatches.push(codePoint);
    }
    expect(mismatches).toEqual([]);
  });

  it("agrees on 2000 seeded random strings of every kind of character, from empty to about 50 thousand units", () => {
    const rng = seededRandom(20260603);
    const mismatches: number[] = [];
    for (let index = 0; index < 2000; index += 1) {
      const text = randomFoldText(rng, foldTargetLength(rng, index));
      if (fold(text) !== referenceFold(text)) mismatches.push(index);
    }
    expect(mismatches).toEqual([]);
  });

  it("keeps the character after U+FFFF a single unit wide", () => {
    expect(fold("\uFFFFA")).toBe("\uFFFFa");
    expect(fold("\uFFFF\uFF21b")).toBe("\uFFFFab");
  });

  it("agrees on a folding character right after each code point at a bitmap word edge or a BMP and plane seam", () => {
    const mismatches: number[] = [];
    for (let codePoint = 0; codePoint <= 0x10ffff; codePoint += 1) {
      const edge = codePoint & 31;
      if (edge !== 0 && edge !== 1 && edge !== 30 && edge !== 31) continue;
      const char = String.fromCodePoint(codePoint);
      for (const tail of ["A", "\uFF21"]) {
        const text = `${char}${tail}b`;
        if (fold(text) !== referenceFold(text)) mismatches.push(codePoint);
      }
    }
    expect(mismatches).toEqual([]);
  });
});

describe("a confirmed hit and its snippet agree with the reference, through the reader", () => {
  it("agrees for hits at the start, the middle and the end of a text, in any case or width", () => {
    const rng = seededRandom(31);
    let hits = 0;
    for (let round = 0; round < 6; round += 1) {
      const texts = Array.from({ length: 40 }, () => randomBody(rng));
      const queries = Array.from({ length: 30 }, () => randomQuery(rng, texts));
      hits += runRound(texts, queries);
    }
    expect(hits).toBeGreaterThan(150);
  });

  it("agrees for hits next to astral, combining, full-width, and length-changing characters", () => {
    const rng = seededRandom(47);
    const texts = SPECIALS.flatMap((special) => [
      atomsOf(rng, pick(rng, PREFIX_SIZES)) +
        special +
        atomsOf(rng, pick(rng, SUFFIX_SIZES)),
      special + atomsOf(rng, 40),
      atomsOf(rng, 35) + special,
    ]);
    const queries = SPECIALS.flatMap((special) => [
      special,
      caseFlipped(rng, special),
      widened(rng, special),
      special.slice(1),
      special.slice(0, -1),
      cut(rng, special + atomsOf(rng, 3)),
    ]);
    expect(runRound(texts, queries)).toBeGreaterThan(800);
  });

  it("agrees for queries cut between UTF-16 units, and for misses", () => {
    const rng = seededRandom(59);
    const texts = Array.from({ length: 40 }, () => randomBody(rng));
    const queries = [
      ...Array.from({ length: 40 }, () => cutUnits(rng, pick(rng, texts))),
      ...NEGATIVES,
    ];
    expect(runRound(texts, queries)).toBeGreaterThan(20);
  });

  it("agrees when the hit starts inside an astral character's folding, after 30 or more characters", () => {
    const texts = [
      `${"甲".repeat(40)}\u{1F201}ーヒー${"乙".repeat(100)}`,
      `${"甲".repeat(40)}\u{1F100}${"乙".repeat(100)}`,
      `${"甲".repeat(40)}\u{1F600}${"乙".repeat(100)}`,
    ];
    const queries = ["コーヒー", ".", "\u{1F600}".slice(1)];
    expect(runRound(texts, queries)).toBe(3);
  });

  it("agrees for pure ASCII texts with capitals, queried in the other case", () => {
    const rng = seededRandom(73);
    const texts = Array.from({ length: 40 }, () => asciiText(rng));
    const queries = Array.from({ length: 40 }, () => {
      const base = cut(rng, pick(rng, texts));
      const flipped = rng() < 0.5 ? base.toUpperCase() : base.toLowerCase();
      return flipped.trim() === "" ? "The" : flipped;
    });
    expect(runRound(texts, queries)).toBeGreaterThan(100);
  });
});
