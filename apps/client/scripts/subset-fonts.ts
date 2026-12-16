// The common-character cuts of the shipped face (AKRDWGSCNFM-{Regular,Bold}-Common.woff2): what the
// web app draws its first screen with, while the whole files (about 7 MB a weight) download after
// it (src/components/fonts/app-fonts.ts).
//
// A cut keeps every character of the whole face but the CJK ideographs and the Nerd Font Material
// Design icons, and of the ideographs the 3,755 of GB2312 level 1 and every one the app's own text
// uses (src, App.tsx). The list is
// assets/AKRDWGSCNFM-Common.txt, in pyftsubset's `--unicodes-file` form, with the digests of the
// files it was cut from and of the cuts at its top.
//
//   bun scripts/subset-fonts.ts           write the list and cut the faces again (needs uv: it runs
//                                         the pinned fonttools below)
//   bun scripts/subset-fonts.ts --check   check, without Python, that the list is the one the
//                                         sources give and that the cuts hold exactly its characters
//                                         under the whole face's names and weight (`bun run lint`)

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import process from "node:process";
import { brotliDecompressSync } from "node:zlib";

const root = resolve(import.meta.dir, "..");
const assets = join(root, "assets");
const listFile = join(assets, "AKRDWGSCNFM-Common.txt");
const misansListFile = join(assets, "MiSansVF-Common.txt");
const misansCut = join(assets, "MiSansVF-Common.woff2");
const weights = ["Regular", "Bold"] as const;
const whole = (weight: string) => join(assets, `AKRDWGSCNFM-${weight}.woff2`);
const cut = (weight: string) =>
  join(assets, `AKRDWGSCNFM-${weight}-Common.woff2`);

/** The tools that cut the faces, by exact version: another fonttools or Brotli may write other bytes. */
const FONTTOOLS = "fonttools==4.69.1";
const BROTLI = "brotli==1.2.1";
const PYFTSUBSET_OPTIONS = [
  "--flavor=woff2",
  // Every OpenType feature (the Latin half's ligatures among them), name and language: the cut
  // has to set text as the whole face does.
  "--layout-features=*",
  "--name-IDs=*",
  "--name-languages=*",
  "--name-legacy",
  "--notdef-outline",
  "--no-recalc-timestamp",
];

/** The Nerd Font Material Design icons (supplementary private use area A): 6,900 glyphs, about
 * 0.4 MB a weight, which the app's own text never uses. They come with the whole face. */
function materialIcon(code: number) {
  return code >= 0xf0000 && code <= 0xffffd;
}

/** CJK ideographs: what the cut leaves out, but for the common ones. */
function ideograph(code: number) {
  return (
    (code >= 0x2e80 && code <= 0x2fdf) || // radicals
    (code >= 0x3400 && code <= 0x4dbf) || // extension A
    (code >= 0x4e00 && code <= 0x9fff) || // unified
    (code >= 0xf900 && code <= 0xfaff) || // compatibility
    (code >= 0x20000 && code <= 0x3ffff) // extensions B and later
  );
}

/** The 3,755 characters of GB2312 level 1 (rows 16 to 55; row 55 ends at its 89th cell). */
function gb2312Level1(): Set<number> {
  const decoder = new TextDecoder("gb2312", { fatal: true });
  const result = new Set<number>();
  for (let row = 0xb0; row <= 0xd7; row++) {
    for (let cell = 0xa1; cell <= (row === 0xd7 ? 0xf9 : 0xfe); cell++)
      result.add(decoder.decode(new Uint8Array([row, cell])).codePointAt(0)!);
  }
  if (result.size !== 3755)
    throw new Error(
      `GB2312 level 1 should have 3755 characters, got ${result.size}`,
    );
  return result;
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [path]
      : [];
  });
}

/** Every ideograph the app's own text uses: its messages and any other string of its sources. */
function appIdeographs(): Set<number> {
  const result = new Set<number>();
  for (const file of [
    ...sourceFiles(join(root, "src")),
    join(root, "App.tsx"),
  ]) {
    for (const character of readFileSync(file, "utf8")) {
      const code = character.codePointAt(0)!;
      if (ideograph(code)) result.add(code);
    }
  }
  return result;
}

// WOFF2 (https://www.w3.org/TR/WOFF2/): the tables are one Brotli stream after the directory.
// `cmap`, `name` and `OS/2` are never transformed, so they are read as they are in the stream.

const knownTags = (
  "cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx " +
  "kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix " +
  "acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak " +
  "Zapf Silf Glat Gloc Feat Sill"
)
  .match(/.{4}\s?/g)!
  .map((tag) => tag.slice(0, 4));

function woff2Tables(data: Buffer): Map<string, Buffer> {
  if (data.toString("latin1", 0, 4) !== "wOF2")
    throw new Error("not a WOFF2 file");
  const count = data.readUInt16BE(12);
  const compressedSize = data.readUInt32BE(20);
  let at = 48;
  const base128 = () => {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const byte = data[at++]!;
      value = value * 128 + (byte & 0x7f);
      if (!(byte & 0x80)) return value;
    }
    throw new Error("bad UIntBase128");
  };
  const entries: { tag: string; length: number }[] = [];
  for (let i = 0; i < count; i++) {
    const flags = data[at++]!;
    let tag = knownTags[flags & 0x3f];
    if ((flags & 0x3f) === 0x3f) {
      tag = data.toString("latin1", at, at + 4);
      at += 4;
    }
    const original = base128();
    const version = flags >> 6;
    const transformed =
      tag === "glyf" || tag === "loca" ? version === 0 : version !== 0;
    entries.push({ tag: tag!, length: transformed ? base128() : original });
  }
  const stream = brotliDecompressSync(data.subarray(at, at + compressedSize));
  const tables = new Map<string, Buffer>();
  let offset = 0;
  for (const { tag, length } of entries) {
    tables.set(tag, stream.subarray(offset, offset + length));
    offset += length;
  }
  return tables;
}

function sfntTables(data: Buffer): Map<string, Buffer> {
  if (data.toString("latin1", 0, 4) === "wOF2") return woff2Tables(data);
  const count = data.readUInt16BE(4);
  const tables = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 16;
    const tag = data.toString("latin1", at, at + 4);
    const offset = data.readUInt32BE(at + 8);
    const length = data.readUInt32BE(at + 12);
    tables.set(tag, data.subarray(offset, offset + length));
  }
  return tables;
}

function fvarAxes(
  fvar: Buffer,
): { tag: string; min: number; defaultValue: number; max: number }[] {
  const axesArrayOffset = fvar.readUInt16BE(4);
  const axisCount = fvar.readUInt16BE(8);
  const axisSize = fvar.readUInt16BE(10);
  const axes: {
    tag: string;
    min: number;
    defaultValue: number;
    max: number;
  }[] = [];
  for (let i = 0; i < axisCount; i++) {
    const at = axesArrayOffset + i * axisSize;
    axes.push({
      tag: fvar.toString("latin1", at, at + 4),
      min: fvar.readInt32BE(at + 4) / 65_536,
      defaultValue: fvar.readInt32BE(at + 8) / 65_536,
      max: fvar.readInt32BE(at + 12) / 65_536,
    });
  }
  return axes;
}

/** The characters a font maps to a glyph, from its Unicode `cmap` subtables. */
function characters(cmap: Buffer): Set<number> {
  const result = new Set<number>();
  const count = cmap.readUInt16BE(2);
  for (let i = 0; i < count; i++) {
    const platform = cmap.readUInt16BE(4 + i * 8);
    const encoding = cmap.readUInt16BE(6 + i * 8);
    if (
      !(
        platform === 0 ||
        (platform === 3 && (encoding === 1 || encoding === 10))
      )
    )
      continue;
    const table = cmap.subarray(cmap.readUInt32BE(8 + i * 8));
    const format = table.readUInt16BE(0);
    if (format === 12) {
      const groups = table.readUInt32BE(12);
      for (let g = 0; g < groups; g++) {
        const start = table.readUInt32BE(16 + g * 12);
        const end = table.readUInt32BE(20 + g * 12);
        const glyph = table.readUInt32BE(24 + g * 12);
        for (let code = start; code <= end; code++)
          if (glyph + code - start !== 0) result.add(code);
      }
    } else if (format === 4) {
      const segments = table.readUInt16BE(6) / 2;
      const ends = 14;
      const starts = ends + segments * 2 + 2;
      const deltas = starts + segments * 2;
      const rangeOffsets = deltas + segments * 2;
      for (let s = 0; s < segments; s++) {
        const start = table.readUInt16BE(starts + s * 2);
        const end = table.readUInt16BE(ends + s * 2);
        const delta = table.readInt16BE(deltas + s * 2);
        const rangeOffset = table.readUInt16BE(rangeOffsets + s * 2);
        for (let code = start; code <= end && code !== 0xffff; code++) {
          let glyph: number;
          if (rangeOffset === 0) {
            glyph = (code + delta) & 0xffff;
          } else {
            const index = table.readUInt16BE(
              rangeOffsets + s * 2 + rangeOffset + (code - start) * 2,
            );
            glyph = index === 0 ? 0 : (index + delta) & 0xffff;
          }
          if (glyph !== 0) result.add(code);
        }
      }
    }
  }
  return result;
}

/** What a face is registered by: its family and subfamily names and its weight. */
function identity(tables: Map<string, Buffer>) {
  const name = tables.get("name")!;
  const records = name.readUInt16BE(2);
  const storage = name.readUInt16BE(4);
  const names: string[] = [];
  for (let i = 0; i < records; i++) {
    const at = 6 + i * 12;
    const [platform, encoding, language, id, length, offset] = [
      0, 2, 4, 6, 8, 10,
    ].map((n) => name.readUInt16BE(at + n)) as [
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    if (platform !== 3 || encoding !== 1 || ![1, 2, 4, 6, 16, 17].includes(id))
      continue;
    const text = Buffer.from(
      name.subarray(storage + offset, storage + offset + length),
    )
      .swap16()
      .toString("utf16le");
    names.push(`${id}/${language.toString(16)}=${text}`);
  }
  return { names: names.sort(), weight: tables.get("OS/2")!.readUInt16BE(4) };
}

function sha256(file: string) {
  if (!existsSync(file)) return "missing";
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/** The characters as ranges, one per line, the `--unicodes-file` form pyftsubset reads. */
function ranges(codes: Set<number>): string[] {
  const sorted = [...codes].sort((a, b) => a - b);
  const lines: string[] = [];
  const hex = (code: number) =>
    code.toString(16).toUpperCase().padStart(4, "0");
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++;
    lines.push(
      i === j
        ? `U+${hex(sorted[i]!)}`
        : `U+${hex(sorted[i]!)}-${hex(sorted[j]!)}`,
    );
    i = j + 1;
  }
  return lines;
}

function parseRanges(lines: string[], file = listFile): Set<number> {
  const result = new Set<number>();
  for (const line of lines) {
    const match = /^U\+([0-9A-F]+)(?:-([0-9A-F]+))?$/.exec(line);
    if (!match) throw new Error(`${relative(root, file)}: bad line ${line}`);
    const start = Number.parseInt(match[1]!, 16);
    const end = match[2] ? Number.parseInt(match[2], 16) : start;
    for (let code = start; code <= end; code++) result.add(code);
  }
  return result;
}

/** The list the sources give: every character of the whole faces but the ideographs and the
 * Material Design icons, and the
 * ideographs of GB2312 level 1 and of the app's text that the faces have. */
function wanted(): Set<number> {
  const faces = weights.map((weight) =>
    characters(woff2Tables(readFileSync(whole(weight))).get("cmap")!),
  );
  const all = new Set(faces.flatMap((codes) => [...codes]));
  const result = new Set<number>();
  for (const code of all)
    if (!ideograph(code) && !materialIcon(code)) result.add(code);
  for (const code of [...gb2312Level1(), ...appIdeographs()])
    if (all.has(code)) result.add(code);
  return result;
}

function header(digests: Record<string, string>) {
  return [
    "# The characters of the common-character cuts of AKR DWG SC NFM (AKRDWGSCNFM-*-Common.woff2):",
    "# every character of the whole faces but the CJK ideographs and the Nerd Font Material Design icons,",
    "# and the ideographs of GB2312 level 1 and of the app's own text. Written by",
    "# `bun scripts/subset-fonts.ts`, checked by its `--check`.",
    `# Cut with ${FONTTOOLS}, ${BROTLI}: pyftsubset ${PYFTSUBSET_OPTIONS.join(" ")}`,
    ...Object.entries(digests).map(
      ([file, digest]) => `# sha256 ${file} ${digest}`,
    ),
  ];
}

function readList(file = listFile) {
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
  const digests = Object.fromEntries(
    lines
      .filter((line) => line.startsWith("# sha256 "))
      .map((line) => {
        const [, , entry, digest] = line.split(" ");
        return [entry!, digest!];
      }),
  );
  return {
    digests,
    codes: parseRanges(
      lines.filter((line) => !line.startsWith("#")),
      file,
    ),
  };
}

function misansHeader(digests: Record<string, string>) {
  return [
    "# The characters of the common-character cut of MiSans VF (MiSansVF-Common.woff2, Version 4.009):",
    "# non-ideographs (Latin, punctuation, CJK symbols & fullwidth forms) plus GB2312 level 1",
    "# and every ideograph used across src/ (including src/i18n/) and App.tsx, preserving wght 150-700.",
    "# Written by `bun scripts/subset-fonts.ts --misans <MiSansVF.ttf>`, checked by `--check`.",
    `# Cut with ${FONTTOOLS}, ${BROTLI}: pyftsubset ${PYFTSUBSET_OPTIONS.join(" ")}`,
    ...Object.entries(digests).map(
      ([file, digest]) => `# sha256 ${file} ${digest}`,
    ),
  ];
}

function checkMisans(): string[] {
  const problems: string[] = [];
  if (!existsSync(misansListFile)) {
    problems.push(`${relative(root, misansListFile)} is missing`);
    return problems;
  }
  if (!existsSync(misansCut)) {
    problems.push(`${relative(root, misansCut)} is missing`);
    return problems;
  }
  const list = readList(misansListFile);
  const cutName = relative(root, misansCut);
  if (list.digests[cutName] !== sha256(misansCut))
    problems.push(`${cutName} is not the file the list was cut with`);
  const required = [...gb2312Level1(), ...appIdeographs()];
  const missingFromList = required.filter((code) => !list.codes.has(code));
  if (missingFromList.length)
    problems.push(
      `${relative(root, misansListFile)} is missing required characters: ${missingFromList
        .slice(0, 20)
        .map((c) => String.fromCodePoint(c))
        .join("")}`,
    );
  const tables = woff2Tables(readFileSync(misansCut));
  const has = characters(tables.get("cmap")!);
  if (
    has.size !== list.codes.size ||
    [...list.codes].some((code) => !has.has(code))
  )
    problems.push(
      `${cutName} does not hold exactly ${relative(root, misansListFile)}'s characters`,
    );
  const id = identity(tables);
  if (!id.names.includes("1/409=MiSans VF") || id.weight !== 400)
    problems.push(`${cutName} lost its MiSans VF family name or weight 400`);
  const fvar = tables.get("fvar");
  const wght = fvar
    ? fvarAxes(fvar).find((axis) => axis.tag === "wght")
    : undefined;
  if (!wght || wght.min !== 150 || wght.max !== 700)
    problems.push(
      `${cutName} must preserve variable axis wght 150..700 (got ${wght ? `${wght.min}..${wght.max}` : "none"})`,
    );
  return problems;
}

function check(): string[] {
  const problems: string[] = [];
  const list = readList();
  const expected = wanted();
  const added = [...expected].filter((code) => !list.codes.has(code));
  const removed = [...list.codes].filter((code) => !expected.has(code));
  const show = (codes: number[]) =>
    codes
      .slice(0, 20)
      .map((code) => String.fromCodePoint(code))
      .join("") + (codes.length > 20 ? ` and ${codes.length - 20} more` : "");
  if (added.length)
    problems.push(`characters missing from the list: ${show(added)}`);
  if (removed.length)
    problems.push(`characters the sources no longer need: ${show(removed)}`);
  for (const weight of weights) {
    for (const file of [whole(weight), cut(weight)]) {
      const name = relative(root, file);
      if (list.digests[name] !== sha256(file))
        problems.push(`${name} is not the file the list was cut with or from`);
    }
    if (!existsSync(cut(weight))) continue;
    const source = woff2Tables(readFileSync(whole(weight)));
    const subset = woff2Tables(readFileSync(cut(weight)));
    const has = characters(subset.get("cmap")!);
    const sourceCharacters = characters(source.get("cmap")!);
    const want = new Set(
      [...list.codes].filter((code) => sourceCharacters.has(code)),
    );
    if (has.size !== want.size || [...want].some((code) => !has.has(code)))
      problems.push(
        `${relative(root, cut(weight))} does not hold exactly the list's characters`,
      );
    if (JSON.stringify(identity(source)) !== JSON.stringify(identity(subset)))
      problems.push(
        `${relative(root, cut(weight))} is not named and weighted as its whole face`,
      );
  }
  problems.push(...checkMisans());
  return problems;
}

function generateMisans(sourcePath: string) {
  const resolvedSource = resolve(sourcePath);
  if (!existsSync(resolvedSource))
    throw new Error(`MiSans source not found: ${resolvedSource}`);
  const all = characters(sfntTables(readFileSync(resolvedSource)).get("cmap")!);
  const codes = new Set<number>();
  for (const code of all) if (!ideograph(code)) codes.add(code);
  for (const code of [...gb2312Level1(), ...appIdeographs()])
    if (all.has(code)) codes.add(code);
  writeFileSync(misansListFile, `${ranges(codes).join("\n")}\n`);
  const result = spawnSync(
    "uvx",
    [
      "--isolated",
      "--with",
      BROTLI,
      "--from",
      FONTTOOLS,
      "pyftsubset",
      resolvedSource,
      `--unicodes-file=${misansListFile}`,
      ...PYFTSUBSET_OPTIONS,
      `--output-file=${misansCut}`,
    ],
    { stdio: "inherit", env: { ...process.env, SOURCE_DATE_EPOCH: "0" } },
  );
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`pyftsubset exited with status ${result.status}`);
  const digests: Record<string, string> = {
    "upstream/MiSansVF.ttf": sha256(resolvedSource),
    [relative(root, misansCut)]: sha256(misansCut),
  };
  writeFileSync(
    misansListFile,
    `${[...misansHeader(digests), ...ranges(codes)].join("\n")}\n`,
  );
  console.log(
    `MiSans VF: ${codes.size} characters -> ${relative(root, misansCut)}`,
  );
}

function generate() {
  const codes = wanted();
  // The ranges first, so pyftsubset reads them; the digests are added once the cuts exist.
  writeFileSync(listFile, `${ranges(codes).join("\n")}\n`);
  const digests: Record<string, string> = {};
  for (const weight of weights) {
    const result = spawnSync(
      "uvx",
      [
        "--isolated",
        "--with",
        BROTLI,
        "--from",
        FONTTOOLS,
        "pyftsubset",
        whole(weight),
        `--unicodes-file=${listFile}`,
        ...PYFTSUBSET_OPTIONS,
        `--output-file=${cut(weight)}`,
      ],
      { stdio: "inherit", env: { ...process.env, SOURCE_DATE_EPOCH: "0" } },
    );
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw new Error(`pyftsubset exited with status ${result.status}`);
    digests[relative(root, whole(weight))] = sha256(whole(weight));
    digests[relative(root, cut(weight))] = sha256(cut(weight));
  }
  writeFileSync(
    listFile,
    `${[...header(digests), ...ranges(codes)].join("\n")}\n`,
  );
  console.log(`${codes.size} characters; cut ${weights.join(", ")}`);
}

function misansArg(argv: string[]): string | undefined {
  const idx = argv.findIndex(
    (arg) => arg === "--misans" || arg.startsWith("--misans="),
  );
  if (idx === -1) return undefined;
  const arg = argv[idx]!;
  const value = arg.startsWith("--misans=")
    ? arg.slice("--misans=".length)
    : argv[idx + 1];
  if (!value)
    throw new Error(
      "Usage: bun scripts/subset-fonts.ts --misans <MiSansVF.ttf>",
    );
  return value;
}

const misansSource = misansArg(process.argv.slice(2));
if (process.argv.includes("--check")) {
  const problems = check();
  if (problems.length) {
    console.error(
      `${problems.map((problem) => `subset-fonts: ${problem}`).join("\n")}\n` +
        "Run `bun scripts/subset-fonts.ts` in apps/client to write the list and cut the faces again.",
    );
    process.exit(1);
  }
} else if (misansSource) {
  generateMisans(misansSource);
} else {
  generate();
}
