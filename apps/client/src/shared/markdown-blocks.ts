import type { Signal } from "nsh";
import type {
  MarkdownExtension,
  TextViewBlock,
  TextViewCustomNode,
} from "nsh/base";
import { signal } from "nsh";

/** Canonical custom-node names produced by `ETA_MARKDOWN_EXTENSIONS`. */
export const ETA_BLOCK_NAMES = {
  plot: "etaPlot",
  diff: "etaDiff",
  metrics: "etaMetrics",
  cards: "etaCards",
  tabs: "etaTabs",
  tab: "etaTab",
} as const;

/** NSH `MarkdownExtension` definitions for native UI blocks rendered inside `TextView`. */
export const ETA_MARKDOWN_EXTENSIONS: readonly MarkdownExtension[] = [
  { name: ETA_BLOCK_NAMES.plot, language: "plot" },
  { name: ETA_BLOCK_NAMES.diff, language: "diff" },
  { name: ETA_BLOCK_NAMES.metrics, language: "metrics" },
  { name: ETA_BLOCK_NAMES.cards, language: "cards" },
  { name: ETA_BLOCK_NAMES.tabs, container: "tabs" },
  { name: ETA_BLOCK_NAMES.tab, container: "tab" },
];

const ETA_EXTENSION_SET = new WeakSet<MarkdownExtension>(
  ETA_MARKDOWN_EXTENSIONS,
);

const TABS_DIRECTIVE_PATTERN = /(?:^|\n) {0,3}:{3,}[ \t]*tabs?\b/i;

/** Returns whether an extension can match anything in `markdown`, avoiding unnecessary parser work. */
export function extensionMatchesMarkdown(
  extension: MarkdownExtension,
  markdown: string,
): boolean {
  if (!ETA_EXTENSION_SET.has(extension)) return true;
  if (extension.language) {
    const langPattern = new RegExp(
      `(?:^|\\n) {0,3}(?:\`{3,}|~{3,})[ \\t]*${extension.language}\\b`,
      "i",
    );
    return langPattern.test(markdown);
  }
  if (extension.container === "tabs" || extension.container === "tab") {
    return TABS_DIRECTIVE_PATTERN.test(markdown);
  }
  return true;
}

/** Parsed JSX-style attributes from a code fence info string (`key="val"`, `key=123`, `flag`). */
export type FenceMeta = Record<string, string | number | boolean>;

function isIdentStart(ch: string): boolean {
  return /[A-Z_]/i.test(ch);
}

function isIdentChar(ch: string): boolean {
  return /[\w:-]/.test(ch);
}

function unescapeQuoted(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch === "\\" && i + 1 < raw.length) {
      const next = raw[i + 1]!;
      if (next === "n") out += "\n";
      else if (next === "t") out += "\t";
      else if (next === "r") out += "\r";
      else out += next;
      i++;
      continue;
    }
    out += ch;
  }
  return out;
}

function coerceScalar(raw: string): string | number | boolean {
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)) {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return raw;
}

/**
 * Parses space-separated JSX-style fence attributes such as:
 * `type="bar" title='Latency (ms)' columns=3 stacked collapsed={true}`.
 * Tolerates trailing unclosed quotes while tokens are still streaming.
 */
export function parseFenceMeta(meta?: string | null): FenceMeta {
  const result: FenceMeta = {};
  if (!meta) return result;
  let src = meta.trim();
  if (!src) return result;
  if (src.startsWith("{") && src.endsWith("}")) {
    src = src.slice(1, -1).trim();
  }
  let i = 0;
  const len = src.length;
  while (i < len) {
    while (i < len && /\s/.test(src[i]!)) i++;
    if (i >= len) break;
    if (!isIdentStart(src[i]!)) {
      i++;
      continue;
    }
    const keyStart = i;
    while (i < len && isIdentChar(src[i]!)) i++;
    const key = src.slice(keyStart, i);
    while (i < len && /\s/.test(src[i]!)) i++;
    if (i >= len || src[i] !== "=") {
      result[key] = true;
      continue;
    }
    i++; // skip '='
    while (i < len && /\s/.test(src[i]!)) i++;
    if (i >= len) {
      result[key] = "";
      break;
    }
    const ch = src[i]!;
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      const start = i;
      while (i < len) {
        if (src[i] === "\\" && i + 1 < len) {
          i += 2;
          continue;
        }
        if (src[i] === quote) break;
        i++;
      }
      result[key] = unescapeQuoted(src.slice(start, i));
      if (i < len && src[i] === quote) i++;
      continue;
    }
    if (ch === "{") {
      i++;
      const start = i;
      let depth = 1;
      let inQuote: string | undefined;
      while (i < len && depth > 0) {
        const cur = src[i]!;
        if (inQuote) {
          if (cur === "\\" && i + 1 < len) {
            i += 2;
            continue;
          }
          if (cur === inQuote) inQuote = undefined;
        } else if (cur === '"' || cur === "'") {
          inQuote = cur;
        } else if (cur === "{") {
          depth++;
        } else if (cur === "}") {
          depth--;
          if (depth === 0) break;
        }
        i++;
      }
      const inner = src.slice(start, i).trim();
      if (i < len && src[i] === "}") i++;
      if (
        (inner.startsWith('"') && inner.endsWith('"') && inner.length >= 2) ||
        (inner.startsWith("'") && inner.endsWith("'") && inner.length >= 2)
      ) {
        result[key] = unescapeQuoted(inner.slice(1, -1));
      } else {
        result[key] = coerceScalar(inner);
      }
      continue;
    }
    const start = i;
    while (i < len && !/\s/.test(src[i]!)) i++;
    result[key] = coerceScalar(src.slice(start, i));
  }
  return result;
}

function metaString(meta: FenceMeta, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = meta[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return undefined;
}

function metaNumber(meta: FenceMeta, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const val = meta[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (typeof val === "string" && val.trim()) {
      const parsed = Number(val.trim());
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

function metaBoolean(meta: FenceMeta, ...keys: string[]): boolean {
  for (const key of keys) {
    const val = meta[key];
    if (val === true) return true;
    if (typeof val === "string" && val.toLowerCase() === "true") return true;
  }
  return false;
}

export type JsonInputState = "empty" | "valid" | "incomplete" | "malformed";

type JsonFrame =
  | { kind: "array"; expect: "valueOrEnd" | "value" | "commaOrEnd" }
  | {
      kind: "object";
      expect: "keyOrEnd" | "key" | "colon" | "value" | "commaOrEnd";
    };

function isJsonWs(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function isHex(ch: string): boolean {
  return (
    (ch >= "0" && ch <= "9") ||
    (ch >= "a" && ch <= "f") ||
    (ch >= "A" && ch <= "F")
  );
}

/**
 * Classifies text strictly as empty, valid JSON, a valid prefix of JSON truncated mid-stream
 * (`"incomplete"`), or syntactically invalid JSON (`"malformed"`).
 */
export function classifyJsonInput(input: string): JsonInputState {
  const src = input.trim();
  if (!src) return "empty";
  try {
    JSON.parse(src);
    return "valid";
  } catch {
    // Fall through to strict prefix lexer.
  }

  const stack: JsonFrame[] = [];
  let rootDone = false;
  let i = 0;
  const len = src.length;

  const canStartValue = (): boolean => {
    if (stack.length === 0) return !rootDone;
    const top = stack.at(-1)!;
    if (top.kind === "array") {
      return top.expect === "valueOrEnd" || top.expect === "value";
    }
    return top.expect === "value";
  };

  const finishValue = () => {
    if (stack.length === 0) {
      rootDone = true;
      return;
    }
    stack.at(-1)!.expect = "commaOrEnd";
  };

  const scanString = (): "complete" | "incomplete" | "malformed" => {
    i++; // opening quote
    while (i < len) {
      const ch = src[i]!;
      const code = ch.charCodeAt(0);
      if (code < 0x20) return "malformed";
      if (ch === '"') {
        i++;
        return "complete";
      }
      if (ch === "\\") {
        i++;
        if (i >= len) return "incomplete";
        const esc = src[i]!;
        if (esc === "u") {
          for (let k = 0; k < 4; k++) {
            i++;
            if (i >= len) return "incomplete";
            if (!isHex(src[i]!)) return "malformed";
          }
          i++;
          continue;
        }
        if (!'"\\/bfnrt'.includes(esc)) return "malformed";
        i++;
        continue;
      }
      i++;
    }
    return "incomplete";
  };

  const scanNumber = (): "complete" | "incomplete" | "malformed" => {
    if (src[i] === "-") {
      i++;
      if (i >= len) return "incomplete";
    }
    if (src[i] === "0") {
      i++;
      if (i < len && isDigit(src[i]!)) return "malformed";
    } else if (isDigit(src[i]!)) {
      while (i < len && isDigit(src[i]!)) i++;
    } else {
      return "malformed";
    }
    if (i < len && src[i] === ".") {
      i++;
      if (i >= len) return "incomplete";
      if (!isDigit(src[i]!)) return "malformed";
      while (i < len && isDigit(src[i]!)) i++;
    }
    if (i < len && (src[i] === "e" || src[i] === "E")) {
      i++;
      if (i >= len) return "incomplete";
      if (src[i] === "+" || src[i] === "-") {
        i++;
        if (i >= len) return "incomplete";
      }
      if (!isDigit(src[i]!)) return "malformed";
      while (i < len && isDigit(src[i]!)) i++;
    }
    return "complete";
  };

  const scanKeyword = (
    word: string,
  ): "complete" | "incomplete" | "malformed" => {
    for (let k = 0; k < word.length; k++) {
      if (i >= len) return "incomplete";
      if (src[i] !== word[k]) return "malformed";
      i++;
    }
    return "complete";
  };

  while (i < len) {
    while (i < len && isJsonWs(src[i]!)) i++;
    if (i >= len) break;
    const ch = src[i]!;
    const top = stack.at(-1);

    if (top?.kind === "object") {
      if (top.expect === "keyOrEnd" || top.expect === "key") {
        if (ch === "}" && top.expect === "keyOrEnd") {
          stack.pop();
          finishValue();
          i++;
          continue;
        }
        if (ch !== '"') return "malformed";
        const state = scanString();
        if (state !== "complete") return state;
        top.expect = "colon";
        continue;
      }
      if (top.expect === "colon") {
        if (ch !== ":") return "malformed";
        top.expect = "value";
        i++;
        continue;
      }
      if (top.expect === "commaOrEnd") {
        if (ch === ",") {
          top.expect = "key";
          i++;
          continue;
        }
        if (ch === "}") {
          stack.pop();
          finishValue();
          i++;
          continue;
        }
        return "malformed";
      }
    }

    if (top?.kind === "array") {
      if (ch === "]" && top.expect === "valueOrEnd") {
        stack.pop();
        finishValue();
        i++;
        continue;
      }
      if (top.expect === "commaOrEnd") {
        if (ch === ",") {
          top.expect = "value";
          i++;
          continue;
        }
        if (ch === "]") {
          stack.pop();
          finishValue();
          i++;
          continue;
        }
        return "malformed";
      }
    }

    if (!canStartValue()) return "malformed";

    if (ch === "{") {
      stack.push({ kind: "object", expect: "keyOrEnd" });
      i++;
      continue;
    }
    if (ch === "[") {
      stack.push({ kind: "array", expect: "valueOrEnd" });
      i++;
      continue;
    }
    if (ch === '"') {
      const state = scanString();
      if (state !== "complete") return state;
      finishValue();
      continue;
    }
    if (ch === "-" || isDigit(ch)) {
      const state = scanNumber();
      if (state !== "complete") return state;
      finishValue();
      continue;
    }
    if (ch === "t") {
      const state = scanKeyword("true");
      if (state !== "complete") return state;
      finishValue();
      continue;
    }
    if (ch === "f") {
      const state = scanKeyword("false");
      if (state !== "complete") return state;
      finishValue();
      continue;
    }
    if (ch === "n") {
      const state = scanKeyword("null");
      if (state !== "complete") return state;
      finishValue();
      continue;
    }
    return "malformed";
  }

  if (stack.length > 0 || !rootDone) return "incomplete";
  return "valid";
}

/**
 * Extracts completed top-level objects from an incomplete streaming JSON array (`[{"a":1},{"b":...`)
 * so `cards` and `plot` render finished items progressively.
 */
function extractStreamingJsonArrayObjects(
  input: string,
): Record<string, unknown>[] {
  const src = input.trim();
  if (!src.startsWith("[")) return [];
  const items: Record<string, unknown>[] = [];
  let i = 1;
  const len = src.length;
  while (i < len) {
    while (i < len && (isJsonWs(src[i]!) || src[i] === ",")) i++;
    if (i >= len || src[i] !== "{") break;
    const start = i;
    let depth = 0;
    let inString = false;
    let escaped = false;
    while (i < len) {
      const ch = src[i]!;
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
      } else {
        if (ch === '"') inString = true;
        else if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
        }
      }
      i++;
    }
    if (depth !== 0) break;
    try {
      const parsed = JSON.parse(src.slice(start, i)) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        items.push(parsed as Record<string, unknown>);
      }
    } catch {
      break;
    }
  }
  return items;
}

// ---------------------------------------------------------------------------
// Plot parser
// ---------------------------------------------------------------------------

type PlotKind = "bar" | "line" | "area" | "pie" | "donut";

interface PlotSeries {
  key: string;
  label: string;
}

export interface PlotRow {
  label: string;
  values: Record<string, number | null>;
}

interface PlotMeta {
  type: PlotKind;
  title?: string;
  subtitle?: string;
  unit?: string;
  stacked: boolean;
  xField?: string;
}

export interface PlotSpec {
  type: PlotKind;
  title?: string;
  subtitle?: string;
  unit?: string;
  stacked: boolean;
  series: PlotSeries[];
  rows: PlotRow[];
  incomplete?: boolean;
}

export type PlotParseResult =
  | { status: "streaming"; meta: PlotMeta }
  | { status: "ready"; spec: PlotSpec }
  | { status: "error"; message: string; raw: string; meta: PlotMeta };

const PLOT_LABEL_KEYS = [
  "x",
  "label",
  "name",
  "category",
  "date",
  "day",
  "time",
  "month",
  "period",
  "key",
] as const;

function normalizePlotKind(raw: unknown): PlotKind {
  if (typeof raw !== "string") return "bar";
  const lower = raw.trim().toLowerCase();
  if (lower === "line") return "line";
  if (lower === "area") return "area";
  if (lower === "pie") return "pie";
  if (lower === "donut" || lower === "doughnut") return "donut";
  return "bar";
}

function toFiniteNumber(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw === "string") {
    const cleaned = raw.trim().replace(/,/g, "");
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function buildRowsFromObjects(
  objects: readonly Record<string, unknown>[],
  xField?: string,
): { series: PlotSeries[]; rows: PlotRow[] } | null {
  if (objects.length === 0) return null;
  const allKeys: string[] = [];
  const keySet = new Set<string>();
  for (const obj of objects) {
    for (const key of Object.keys(obj)) {
      if (!keySet.has(key)) {
        keySet.add(key);
        allKeys.push(key);
      }
    }
  }
  let labelKey =
    xField && keySet.has(xField)
      ? xField
      : PLOT_LABEL_KEYS.find((k) => keySet.has(k));
  if (!labelKey) {
    labelKey = allKeys.find((k) =>
      objects.some((obj) => typeof obj[k] === "string"),
    );
  }
  const seriesKeys = allKeys.filter(
    (k) =>
      k !== labelKey && objects.some((obj) => toFiniteNumber(obj[k]) !== null),
  );
  if (seriesKeys.length === 0) return null;
  const series: PlotSeries[] = seriesKeys.map((key) => ({ key, label: key }));
  const rows: PlotRow[] = objects.map((obj, index) => {
    const rawLabel = labelKey ? obj[labelKey] : undefined;
    const label =
      rawLabel !== undefined && rawLabel !== null
        ? String(rawLabel)
        : String(index + 1);
    const values: Record<string, number | null> = {};
    for (const key of seriesKeys) {
      values[key] = toFiniteNumber(obj[key]);
    }
    return { label, values };
  });
  return { series, rows };
}

function parsePlotJsonValue(
  parsed: unknown,
  meta: PlotMeta,
): { spec: PlotSpec } | { error: string } {
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return { error: "Plot data is empty." };
    if (parsed.every((item) => typeof item === "number")) {
      const nums = parsed as number[];
      return {
        spec: {
          type: meta.type,
          title: meta.title,
          subtitle: meta.subtitle,
          unit: meta.unit,
          stacked: meta.stacked,
          series: [{ key: "value", label: "value" }],
          rows: nums.map((n, idx) => ({
            label: String(idx + 1),
            values: { value: Number.isFinite(n) ? n : null },
          })),
        },
      };
    }
    const objects = parsed.filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === "object" && !Array.isArray(item),
    );
    const built = buildRowsFromObjects(objects, meta.xField);
    if (!built) return { error: "Plot array has no numeric series." };
    return {
      spec: {
        type: meta.type,
        title: meta.title,
        subtitle: meta.subtitle,
        unit: meta.unit,
        stacked: meta.stacked,
        ...built,
      },
    };
  }

  if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    const effectiveMeta: PlotMeta = {
      type: obj.type !== undefined ? normalizePlotKind(obj.type) : meta.type,
      title:
        typeof obj.title === "string" && obj.title.trim()
          ? obj.title.trim()
          : meta.title,
      subtitle:
        typeof obj.subtitle === "string" && obj.subtitle.trim()
          ? obj.subtitle.trim()
          : meta.subtitle,
      unit:
        typeof obj.unit === "string" && obj.unit.trim()
          ? obj.unit.trim()
          : meta.unit,
      stacked: typeof obj.stacked === "boolean" ? obj.stacked : meta.stacked,
      xField: typeof obj.x === "string" ? obj.x : meta.xField,
    };

    if (Array.isArray(obj.series)) {
      const rawLabels = Array.isArray(obj.labels)
        ? obj.labels
        : Array.isArray(obj.categories)
          ? obj.categories
          : undefined;
      const seriesList: PlotSeries[] = [];
      const dataVectors: (number | null)[][] = [];
      for (let idx = 0; idx < obj.series.length; idx++) {
        const entry = obj.series[idx] as Record<string, unknown> | undefined;
        if (!entry || typeof entry !== "object") continue;
        const vec = Array.isArray(entry.data)
          ? entry.data
          : Array.isArray(entry.values)
            ? entry.values
            : undefined;
        if (!vec) continue;
        const label =
          typeof entry.label === "string" && entry.label.trim()
            ? entry.label.trim()
            : typeof entry.name === "string" && entry.name.trim()
              ? entry.name.trim()
              : `Series ${idx + 1}`;
        const key =
          typeof entry.key === "string" && entry.key.trim()
            ? entry.key.trim()
            : label;
        const nums = vec.map(toFiniteNumber);
        if (nums.some((n) => n !== null)) {
          seriesList.push({ key, label });
          dataVectors.push(nums);
        }
      }
      if (seriesList.length === 0) {
        return { error: "Plot series contain no numeric values." };
      }
      const rowCount = Math.max(
        rawLabels?.length ?? 0,
        ...dataVectors.map((v) => v.length),
      );
      if (rowCount === 0) return { error: "Plot series are empty." };
      const rows: PlotRow[] = Array.from({ length: rowCount }, (_, rIdx) => {
        const label =
          rawLabels?.[rIdx] !== undefined
            ? String(rawLabels[rIdx])
            : String(rIdx + 1);
        const values: Record<string, number | null> = {};
        for (let sIdx = 0; sIdx < seriesList.length; sIdx++) {
          values[seriesList[sIdx]!.key] = dataVectors[sIdx]![rIdx] ?? null;
        }
        return { label, values };
      });
      return {
        spec: {
          type: effectiveMeta.type,
          title: effectiveMeta.title,
          subtitle: effectiveMeta.subtitle,
          unit: effectiveMeta.unit,
          stacked: effectiveMeta.stacked,
          series: seriesList,
          rows,
        },
      };
    }

    const rowArray = Array.isArray(obj.data)
      ? obj.data
      : Array.isArray(obj.rows)
        ? obj.rows
        : undefined;
    if (rowArray) {
      return parsePlotJsonValue(rowArray, effectiveMeta);
    }

    // Flat key -> number map, e.g. {"API": 120, "Worker": 45}.
    const entries = Object.entries(obj).filter(
      ([k]) =>
        ![
          "type",
          "title",
          "subtitle",
          "unit",
          "stacked",
          "x",
          "labels",
          "categories",
        ].includes(k),
    );
    const numericEntries = entries
      .map(([k, v]) => [k, toFiniteNumber(v)] as const)
      .filter((pair): pair is [string, number] => pair[1] !== null);
    if (numericEntries.length > 0) {
      return {
        spec: {
          type: effectiveMeta.type,
          title: effectiveMeta.title,
          subtitle: effectiveMeta.subtitle,
          unit: effectiveMeta.unit,
          stacked: effectiveMeta.stacked,
          series: [{ key: "value", label: effectiveMeta.title || "value" }],
          rows: numericEntries.map(([label, value]) => ({
            label,
            values: { value },
          })),
        },
      };
    }
  }

  return { error: "Unsupported plot JSON structure." };
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parsePlotDelimited(raw: string, meta: PlotMeta): PlotParseResult {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) return { status: "streaming", meta };
  const headerLine = lines[0]!;
  const delimiter = headerLine.includes("\t")
    ? "\t"
    : headerLine.includes(",")
      ? ","
      : undefined;
  if (!delimiter) {
    return {
      status: "error",
      message: "Expected JSON or CSV/TSV rows with headers.",
      raw,
      meta,
    };
  }
  const headers = splitDelimitedLine(headerLine, delimiter);
  if (headers.length < 2) {
    return {
      status: "error",
      message: "Expected at least a label column and one numeric column.",
      raw,
      meta,
    };
  }
  if (lines.length === 1) {
    return { status: "streaming", meta };
  }
  const xIndex = meta.xField ? Math.max(0, headers.indexOf(meta.xField)) : 0;
  const seriesCols = headers
    .map((label, col) => ({ label: label || `Series ${col}`, col }))
    .filter((entry) => entry.col !== xIndex);

  const rows: PlotRow[] = [];
  let hadPartialTrailing = false;
  for (let r = 1; r < lines.length; r++) {
    const isLast = r === lines.length - 1;
    const cells = splitDelimitedLine(lines[r]!, delimiter);
    if (isLast && cells.length < headers.length) {
      hadPartialTrailing = true;
      break;
    }
    const label = cells[xIndex] ?? String(r);
    const values: Record<string, number | null> = {};
    let hasNumber = false;
    for (const col of seriesCols) {
      const n = toFiniteNumber(cells[col.col]);
      values[col.label] = n;
      if (n !== null) hasNumber = true;
    }
    if (hasNumber) {
      rows.push({ label, values });
    } else if (isLast && rows.length === 0) {
      hadPartialTrailing = true;
    }
  }

  if (rows.length === 0) {
    return hadPartialTrailing
      ? { status: "streaming", meta }
      : {
          status: "error",
          message: "No numeric rows found in CSV/TSV data.",
          raw,
          meta,
        };
  }

  const activeSeries = seriesCols
    .filter((col) => rows.some((row) => row.values[col.label] !== null))
    .map((col) => ({ key: col.label, label: col.label }));
  if (activeSeries.length === 0) {
    return {
      status: "error",
      message: "No numeric columns found in CSV/TSV data.",
      raw,
      meta,
    };
  }

  return {
    status: "ready",
    spec: {
      type: meta.type,
      title: meta.title,
      subtitle: meta.subtitle,
      unit: meta.unit,
      stacked: meta.stacked,
      series: activeSeries,
      rows,
      ...(hadPartialTrailing ? { incomplete: true } : {}),
    },
  };
}

/** Parses a `plot` fence's JSX-style `meta` and JSON/NDJSON/CSV/TSV body into a chart spec. */
export function parsePlotSpec(
  metaRaw: string | undefined,
  text: string,
): PlotParseResult {
  const attrs = parseFenceMeta(metaRaw);
  const meta: PlotMeta = {
    type: normalizePlotKind(attrs.type),
    title: metaString(attrs, "title"),
    subtitle: metaString(attrs, "subtitle"),
    unit: metaString(attrs, "unit"),
    stacked: metaBoolean(attrs, "stacked"),
    xField: metaString(attrs, "x"),
  };
  const trimmed = text.trim();
  if (!trimmed) return { status: "streaming", meta };

  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const jsonState = classifyJsonInput(trimmed);
    if (jsonState === "valid") {
      const parsed = JSON.parse(trimmed) as unknown;
      const outcome = parsePlotJsonValue(parsed, meta);
      return "spec" in outcome
        ? { status: "ready", spec: outcome.spec }
        : { status: "error", message: outcome.error, raw: text, meta };
    }
    if (jsonState === "incomplete") {
      if (trimmed.startsWith("[")) {
        const partialObjects = extractStreamingJsonArrayObjects(trimmed);
        const built = buildRowsFromObjects(partialObjects, meta.xField);
        if (built) {
          return {
            status: "ready",
            spec: {
              type: meta.type,
              title: meta.title,
              subtitle: meta.subtitle,
              unit: meta.unit,
              stacked: meta.stacked,
              ...built,
              incomplete: true,
            },
          };
        }
      }
      return { status: "streaming", meta };
    }

    // Try NDJSON when lines are separate valid JSON objects.
    if (trimmed.startsWith("{") && trimmed.includes("\n")) {
      const lines = trimmed
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const objects: Record<string, unknown>[] = [];
      let allOk = true;
      for (const line of lines) {
        try {
          const obj = JSON.parse(line) as unknown;
          if (obj && typeof obj === "object" && !Array.isArray(obj)) {
            objects.push(obj as Record<string, unknown>);
          } else {
            allOk = false;
            break;
          }
        } catch {
          allOk = false;
          break;
        }
      }
      if (allOk && objects.length > 0) {
        const built = buildRowsFromObjects(objects, meta.xField);
        if (built) {
          return {
            status: "ready",
            spec: {
              type: meta.type,
              title: meta.title,
              subtitle: meta.subtitle,
              unit: meta.unit,
              stacked: meta.stacked,
              ...built,
            },
          };
        }
      }
    }

    return {
      status: "error",
      message: "Invalid plot JSON syntax.",
      raw: text,
      meta,
    };
  }

  return parsePlotDelimited(trimmed, meta);
}

/** Formats a numeric datum with an optional unit suffix/prefix for axes and tooltips. */
export function formatPlotValue(value: number, unit?: string): string {
  const abs = Math.abs(value);
  const formatted = Number.isInteger(value)
    ? value.toLocaleString("en-US")
    : abs >= 100
      ? value.toFixed(1)
      : value.toFixed(2).replace(/\.?0+$/, "");
  if (!unit) return formatted;
  const trimmed = unit.trim();
  if (trimmed === "%" || trimmed === "°") return `${formatted}${trimmed}`;
  if (
    trimmed === "$" ||
    trimmed === "€" ||
    trimmed === "¥" ||
    trimmed === "£"
  ) {
    return value < 0
      ? `-${trimmed}${formatted.slice(1)}`
      : `${trimmed}${formatted}`;
  }
  return `${formatted} ${trimmed}`;
}

export interface StackedAreaPoint {
  label: string;
  x: number;
  y0: number;
  y1: number;
}

/** Computes cumulative `[y0, y1]` bands for stacked `<Area>` marks in order of `seriesKeys`. */
export function computeStackedAreaSeries(
  rows: readonly PlotRow[],
  seriesKeys: readonly string[],
): Record<string, StackedAreaPoint[]> {
  const totals = rows.map(() => 0);
  const result: Record<string, StackedAreaPoint[]> = {};
  for (const key of seriesKeys) {
    result[key] = rows.map((row, idx) => {
      const raw = row.values[key] ?? 0;
      const val = raw > 0 ? raw : 0;
      const y0 = totals[idx]!;
      const y1 = y0 + val;
      totals[idx] = y1;
      return { label: row.label, x: idx, y0, y1 };
    });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Diff parser
// ---------------------------------------------------------------------------

type DiffLineKind = "hunk" | "add" | "del" | "context" | "note";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  oldNumber?: number;
  newNumber?: number;
}

interface DiffSpec {
  path?: string;
  collapsed: boolean;
  lines: DiffLine[];
  additions: number;
  deletions: number;
  contextCount: number;
  raw: string;
}

export type DiffParseResult =
  | { status: "ready"; spec: DiffSpec }
  | {
      status: "fallback";
      path?: string;
      collapsed: boolean;
      raw: string;
      incomplete: boolean;
    };

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(?: .*)?$/;

function stripDiffPrefix(raw: string): string | undefined {
  const trimmed = raw.trim().split("\t")[0]?.trim() ?? "";
  if (!trimmed || trimmed === "/dev/null") return undefined;
  return trimmed.replace(/^[ab]\//, "");
}

/** Parses a unified diff (with or without `@@` hunks) and falls back cleanly for non-diff text. */
export function parseDiffSpec(
  metaRaw: string | undefined,
  text: string,
): DiffParseResult {
  const attrs = parseFenceMeta(metaRaw);
  const explicitPath = metaString(attrs, "path", "file", "title");
  const collapsed = metaBoolean(attrs, "collapsed");
  const raw = text.replace(/\r\n/g, "\n").replace(/\n$/, "");
  if (!raw.trim()) {
    return {
      status: "fallback",
      path: explicitPath,
      collapsed,
      raw,
      incomplete: true,
    };
  }

  const inputLines = raw.split("\n");
  let oldPath: string | undefined;
  let newPath: string | undefined;
  let sawHeader = false;
  let sawHunk = false;
  let oldLine = 1;
  let newLine = 1;
  let additions = 0;
  let deletions = 0;
  let contextCount = 0;
  const parsed: DiffLine[] = [];

  for (const line of inputLines) {
    if (line.startsWith("diff --git ")) {
      sawHeader = true;
      continue;
    }
    if (
      line.startsWith("index ") ||
      line.startsWith("old mode ") ||
      line.startsWith("new mode ") ||
      line.startsWith("new file mode ") ||
      line.startsWith("deleted file mode ") ||
      line.startsWith("similarity index ") ||
      line.startsWith("rename from ") ||
      line.startsWith("rename to ")
    ) {
      sawHeader = true;
      continue;
    }
    if (line.startsWith("--- ")) {
      sawHeader = true;
      oldPath = stripDiffPrefix(line.slice(4));
      continue;
    }
    if (line.startsWith("+++ ")) {
      sawHeader = true;
      newPath = stripDiffPrefix(line.slice(4));
      continue;
    }
    const hunkMatch = HUNK_HEADER.exec(line);
    if (hunkMatch) {
      sawHunk = true;
      oldLine = Number.parseInt(hunkMatch[1]!, 10);
      newLine = Number.parseInt(hunkMatch[2]!, 10);
      parsed.push({ kind: "hunk", text: line });
      continue;
    }
    if (line.startsWith("\\ ")) {
      if (sawHunk || sawHeader) parsed.push({ kind: "note", text: line });
      continue;
    }
    if (sawHunk) {
      if (line.startsWith("+")) {
        additions++;
        parsed.push({ kind: "add", text: line.slice(1), newNumber: newLine++ });
      } else if (line.startsWith("-")) {
        deletions++;
        parsed.push({
          kind: "del",
          text: line.slice(1),
          oldNumber: oldLine++,
        });
      } else if (line.startsWith(" ") || line === "") {
        contextCount++;
        parsed.push({
          kind: "context",
          text: line.startsWith(" ") ? line.slice(1) : "",
          oldNumber: oldLine++,
          newNumber: newLine++,
        });
      } else {
        // Non-diff line inside a partial stream ends the hunk cleanly without crashing.
        return {
          status: "fallback",
          path: explicitPath ?? newPath ?? oldPath,
          collapsed,
          raw,
          incomplete: false,
        };
      }
    }
  }

  const resolvedPath = explicitPath ?? newPath ?? oldPath;
  if (sawHunk && parsed.length > 0) {
    return {
      status: "ready",
      spec: {
        path: resolvedPath,
        collapsed,
        lines: parsed,
        additions,
        deletions,
        contextCount,
        raw,
      },
    };
  }

  // Only headers arrived so far while streaming.
  if (sawHeader) {
    return {
      status: "fallback",
      path: resolvedPath,
      collapsed,
      raw,
      incomplete: true,
    };
  }

  // Hunkless `+`/`-`/context diff snippet.
  const nonEmpty = inputLines.filter((line) => line.length > 0);
  const allDiffPrefixed = nonEmpty.every(
    (line) =>
      line.startsWith("+") ||
      line.startsWith("-") ||
      line.startsWith(" ") ||
      line.startsWith("\\ "),
  );
  const hasChange = nonEmpty.some(
    (line) => line.startsWith("+") || line.startsWith("-"),
  );
  if (allDiffPrefixed && hasChange) {
    const simpleLines: DiffLine[] = [];
    let o = 1;
    let n = 1;
    let adds = 0;
    let dels = 0;
    let ctx = 0;
    for (const line of inputLines) {
      if (line.startsWith("+")) {
        adds++;
        simpleLines.push({ kind: "add", text: line.slice(1), newNumber: n++ });
      } else if (line.startsWith("-")) {
        dels++;
        simpleLines.push({ kind: "del", text: line.slice(1), oldNumber: o++ });
      } else if (line.startsWith("\\ ")) {
        simpleLines.push({ kind: "note", text: line });
      } else {
        ctx++;
        simpleLines.push({
          kind: "context",
          text: line.startsWith(" ") ? line.slice(1) : "",
          oldNumber: o++,
          newNumber: n++,
        });
      }
    }
    return {
      status: "ready",
      spec: {
        path: resolvedPath,
        collapsed,
        lines: simpleLines,
        additions: adds,
        deletions: dels,
        contextCount: ctx,
        raw,
      },
    };
  }

  return {
    status: "fallback",
    path: resolvedPath,
    collapsed,
    raw,
    incomplete: false,
  };
}

export type DiffDisplayRow =
  | { kind: "line"; key: string; line: DiffLine }
  | { kind: "collapsed"; key: string; count: number };

/** Folds contiguous unchanged context lines when `collapseContext` is enabled. */
export function buildDiffDisplayRows(
  lines: readonly DiffLine[],
  collapseContext: boolean,
): DiffDisplayRow[] {
  if (!collapseContext) {
    return lines.map((line, index) => ({
      kind: "line",
      key: `l-${index}`,
      line,
    }));
  }
  const rows: DiffDisplayRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.kind !== "context") {
      rows.push({ kind: "line", key: `l-${i}`, line });
      i++;
      continue;
    }
    const start = i;
    while (i < lines.length && lines[i]!.kind === "context") i++;
    rows.push({ kind: "collapsed", key: `c-${start}`, count: i - start });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Metrics / Cards parser
// ---------------------------------------------------------------------------

export type CardTone = "positive" | "negative" | "warning" | "info" | "neutral";

export interface CardItem {
  label: string;
  value: string;
  delta?: string;
  tone: CardTone;
  detail?: string;
  prompt?: string;
}

interface CardsMeta {
  title?: string;
  columns?: number;
}

interface CardsSpec {
  title?: string;
  columns?: number;
  items: CardItem[];
  incomplete?: boolean;
}

export type CardsParseResult =
  | { status: "streaming"; meta: CardsMeta }
  | { status: "ready"; spec: CardsSpec }
  | { status: "error"; message: string; raw: string; meta: CardsMeta };

function normalizeCardTone(raw: unknown): CardTone {
  if (typeof raw !== "string") return "neutral";
  const lower = raw.trim().toLowerCase();
  if (
    lower === "positive" ||
    lower === "good" ||
    lower === "success" ||
    lower === "up" ||
    lower === "green"
  ) {
    return "positive";
  }
  if (
    lower === "negative" ||
    lower === "bad" ||
    lower === "danger" ||
    lower === "error" ||
    lower === "down" ||
    lower === "red"
  ) {
    return "negative";
  }
  if (lower === "warning" || lower === "warn" || lower === "amber") {
    return "warning";
  }
  if (lower === "info" || lower === "blue") {
    return "info";
  }
  return "neutral";
}

function normalizeCardItem(raw: unknown): CardItem | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const label =
    typeof obj.label === "string" && obj.label.trim()
      ? obj.label.trim()
      : typeof obj.title === "string" && obj.title.trim()
        ? obj.title.trim()
        : undefined;
  const rawValue = obj.value;
  const value =
    typeof rawValue === "string"
      ? rawValue.trim()
      : typeof rawValue === "number" && Number.isFinite(rawValue)
        ? String(rawValue)
        : undefined;
  if (!label || value === undefined || value === "") return null;
  const delta =
    typeof obj.delta === "string" && obj.delta.trim()
      ? obj.delta.trim()
      : typeof obj.delta === "number" && Number.isFinite(obj.delta)
        ? `${obj.delta > 0 ? "+" : ""}${obj.delta}`
        : undefined;
  const detail =
    typeof obj.detail === "string" && obj.detail.trim()
      ? obj.detail.trim()
      : typeof obj.subtitle === "string" && obj.subtitle.trim()
        ? obj.subtitle.trim()
        : undefined;
  const prompt =
    typeof obj.prompt === "string" && obj.prompt.trim()
      ? obj.prompt.trim()
      : undefined;
  return {
    label,
    value,
    ...(delta ? { delta } : {}),
    tone: normalizeCardTone(obj.tone),
    ...(detail ? { detail } : {}),
    ...(prompt ? { prompt } : {}),
  };
}

function clampColumns(raw: number | undefined): number | undefined {
  if (raw === undefined || !Number.isFinite(raw)) return undefined;
  return Math.max(1, Math.min(4, Math.round(raw)));
}

/** Parses `metrics` or `cards` fenced JSON blocks into responsive KPI cards. */
export function parseCardsSpec(
  metaRaw: string | undefined,
  text: string,
): CardsParseResult {
  const attrs = parseFenceMeta(metaRaw);
  const meta: CardsMeta = {
    title: metaString(attrs, "title"),
    columns: clampColumns(metaNumber(attrs, "columns", "cols")),
  };
  const trimmed = text.trim();
  if (!trimmed) return { status: "streaming", meta };

  const jsonState = classifyJsonInput(trimmed);
  if (jsonState === "incomplete") {
    if (trimmed.startsWith("[")) {
      const partial = extractStreamingJsonArrayObjects(trimmed)
        .map(normalizeCardItem)
        .filter((item): item is CardItem => item !== null);
      if (partial.length > 0) {
        return {
          status: "ready",
          spec: {
            title: meta.title,
            columns: meta.columns,
            items: partial,
            incomplete: true,
          },
        };
      }
    }
    return { status: "streaming", meta };
  }

  if (jsonState === "malformed") {
    return {
      status: "error",
      message: "Invalid metrics/cards JSON syntax.",
      raw: text,
      meta,
    };
  }

  const parsed = JSON.parse(trimmed) as unknown;
  let title = meta.title;
  let columns = meta.columns;
  let list: unknown[] | undefined;

  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.title === "string" && obj.title.trim()) {
      title = obj.title.trim();
    }
    if (typeof obj.columns === "number" && Number.isFinite(obj.columns)) {
      columns = clampColumns(obj.columns);
    }
    if (Array.isArray(obj.items)) list = obj.items;
    else if (Array.isArray(obj.cards)) list = obj.cards;
    else if (Array.isArray(obj.metrics)) list = obj.metrics;
  }

  if (!list) {
    return {
      status: "error",
      message: "Expected a JSON array of metric cards.",
      raw: text,
      meta,
    };
  }
  const items = list
    .map(normalizeCardItem)
    .filter((item): item is CardItem => item !== null);
  if (items.length === 0) {
    return {
      status: "error",
      message: "No valid metric cards with label and value found.",
      raw: text,
      meta,
    };
  }
  return {
    status: "ready",
    spec: { title, columns, items },
  };
}

/** Chooses card grid columns: 1 on phone, 2–3 on tablet/desktop (honoring requested `columns`). */
export function resolveCardColumns(
  requested: number | undefined,
  count: number,
  isPhone: boolean,
): number {
  if (isPhone || count <= 1) return 1;
  if (requested !== undefined) return Math.max(1, Math.min(3, requested));
  if (count === 2 || count === 4) return 2;
  return 3;
}

/** Splits an array into fixed-size rows for responsive flex grids. */
export function chunkItems<T>(items: readonly T[], size: number): T[][] {
  const safeSize = Math.max(1, size);
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    rows.push(items.slice(i, i + safeSize));
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Tabs extractor
// ---------------------------------------------------------------------------

export interface TabPanelSpec {
  label: string;
  children: TextViewBlock[];
}

function collectTabChildren(
  blocks: readonly TextViewBlock[],
  out: TabPanelSpec[],
  untitledLabel: (index: number) => string,
) {
  let loose: TextViewBlock[] = [];
  const flushLoose = () => {
    if (loose.length === 0) return;
    out.push({ label: untitledLabel(out.length + 1), children: loose });
    loose = [];
  };
  for (const block of blocks) {
    if (block.type === "custom" && block.name === ETA_BLOCK_NAMES.tab) {
      flushLoose();
      const rawChildren = block.children ?? [];
      // Lift any nested `etaTab` accidentally left unclosed inside a preceding `etaTab`.
      const direct: TextViewBlock[] = [];
      const lifted: TextViewBlock[] = [];
      let sawNestedTab = false;
      for (const child of rawChildren) {
        if (
          sawNestedTab ||
          (child.type === "custom" && child.name === ETA_BLOCK_NAMES.tab)
        ) {
          sawNestedTab = true;
          lifted.push(child);
        } else {
          direct.push(child);
        }
      }
      const label =
        block.attributes?.label?.trim() || untitledLabel(out.length + 1);
      out.push({ label, children: direct });
      if (lifted.length > 0) collectTabChildren(lifted, out, untitledLabel);
      continue;
    }
    loose.push(block);
  }
  flushLoose();
}

/** Extracts ordered tab panels from an `etaTabs` container node's `children`. */
export function extractTabPanels(
  children: readonly TextViewBlock[] | undefined,
  untitledLabel: (index: number) => string = (index) => `Tab ${index}`,
): TabPanelSpec[] {
  if (!children || children.length === 0) return [];
  const panels: TabPanelSpec[] = [];
  collectTabChildren(children, panels, untitledLabel);
  return panels;
}

// ---------------------------------------------------------------------------
// Per-message stateful store (survives mid-block streaming re-renders)
// ---------------------------------------------------------------------------

export interface MarkdownBlockStateStore {
  tabIndex: (key: string) => Signal<number>;
  diffCollapsed: (key: string, initial: boolean) => Signal<boolean>;
  hiddenSeries: (key: string) => Signal<ReadonlySet<string>>;
}

/** Creates a reactive signal store keyed by block identity so state survives streaming updates. */
export function createMarkdownBlockStateStore(): MarkdownBlockStateStore {
  const tabs = new Map<string, Signal<number>>();
  const diffs = new Map<string, Signal<boolean>>();
  const plots = new Map<string, Signal<ReadonlySet<string>>>();

  return {
    tabIndex(key) {
      let entry = tabs.get(key);
      if (!entry) {
        entry = signal(0);
        tabs.set(key, entry);
      }
      return entry;
    },
    diffCollapsed(key, initial) {
      let entry = diffs.get(key);
      if (!entry) {
        entry = signal(initial);
        diffs.set(key, entry);
      }
      return entry;
    },
    hiddenSeries(key) {
      let entry = plots.get(key);
      if (!entry) {
        entry = signal<ReadonlySet<string>>(new Set());
        plots.set(key, entry);
      }
      return entry;
    },
  };
}

/** Deterministic key for a `:::tabs` node based on its first tab label and metadata. */
export function tabsStateKey(node: TextViewCustomNode): string {
  const panels = extractTabPanels(node.children);
  const firstLabel = panels[0]?.label ?? "";
  const id = node.attributes?.id ?? "";
  return `tabs:${id || firstLabel}`;
}

/** Deterministic key for a `diff` block based on path/meta or opening line. */
export function diffStateKey(
  metaRaw: string | undefined,
  path: string | undefined,
  raw: string,
): string {
  if (path) return `diff:${path}`;
  if (metaRaw?.trim()) return `diff:${metaRaw.trim()}`;
  return `diff:${raw.split("\n")[0] ?? ""}`;
}

/** Deterministic key for a `plot` block based on title/meta or series names. */
export function plotStateKey(
  metaRaw: string | undefined,
  title: string | undefined,
  seriesKeys: readonly string[],
): string {
  if (title) return `plot:${title}`;
  if (metaRaw?.trim()) return `plot:${metaRaw.trim()}`;
  return `plot:${seriesKeys.join(",")}`;
}

// ---------------------------------------------------------------------------
// Selection / plain-text formatting
// ---------------------------------------------------------------------------

/** Formats custom Markdown UI blocks (`plot`, `diff`, `metrics`/`cards`) as readable plain text. */
export function formatCustomBlockPlainText(
  node: TextViewCustomNode,
): string | undefined {
  const meta = node.attributes?.meta;
  const text = node.text ?? "";

  if (
    node.name === ETA_BLOCK_NAMES.metrics ||
    node.name === ETA_BLOCK_NAMES.cards
  ) {
    const parsed = parseCardsSpec(meta, text);
    if (parsed.status !== "ready") return undefined;
    const lines: string[] = [];
    if (parsed.spec.title) lines.push(parsed.spec.title);
    for (const item of parsed.spec.items) {
      const head = `${item.label}: ${item.value}${item.delta ? ` (${item.delta})` : ""}`;
      lines.push(item.detail ? `${head} — ${item.detail}` : head);
    }
    return lines.join("\n");
  }

  if (node.name === ETA_BLOCK_NAMES.plot) {
    const parsed = parsePlotSpec(meta, text);
    if (parsed.status !== "ready") return text || undefined;
    const lines: string[] = [];
    if (parsed.spec.title) lines.push(parsed.spec.title);
    if (parsed.spec.subtitle) lines.push(parsed.spec.subtitle);
    lines.push(["Label", ...parsed.spec.series.map((s) => s.label)].join("\t"));
    for (const row of parsed.spec.rows) {
      lines.push(
        [
          row.label,
          ...parsed.spec.series.map((s) => {
            const v = row.values[s.key];
            return v === null || v === undefined
              ? ""
              : formatPlotValue(v, parsed.spec.unit);
          }),
        ].join("\t"),
      );
    }
    return lines.join("\n");
  }

  if (node.name === ETA_BLOCK_NAMES.diff) {
    const parsed = parseDiffSpec(meta, text);
    const lines: string[] = [];
    const path = parsed.status === "ready" ? parsed.spec.path : parsed.path;
    if (path) lines.push(path);
    lines.push(parsed.status === "ready" ? parsed.spec.raw : parsed.raw);
    return lines.filter(Boolean).join("\n");
  }

  return undefined;
}
