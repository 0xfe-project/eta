import type { Signal } from "nsh";
import type {
  MarkdownExtension,
  TextViewBlock,
  TextViewCustomNode,
} from "nsh/base";
import { csvParseRows, tsvParseRows } from "d3-dsv";
import { signal } from "nsh";
import { Allow, parseJSON, PartialJSON } from "partial-json";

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
    if (ch === "\\") {
      // Drop a lone trailing backslash while a streaming quoted value is unfinished.
      if (i + 1 >= raw.length) break;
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

function isWrappedInOuterBraces(src: string): boolean {
  if (!src.startsWith("{") || !src.endsWith("}")) return false;
  let depth = 0;
  let inQuote: string | undefined;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (inQuote) {
      if (ch === "\\" && i + 1 < src.length) {
        i++;
        continue;
      }
      if (ch === inQuote) inQuote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) return i === src.length - 1;
    }
  }
  return false;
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
  if (isWrappedInOuterBraces(src)) {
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
    while (i < len && !/\s/.test(src[i]!) && src[i] !== "}") i++;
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

// ---------------------------------------------------------------------------
// Streaming JSON parser (backed by `partial-json`)
// ---------------------------------------------------------------------------

export type StreamingJsonResult =
  | { status: "empty" }
  | { status: "complete"; value: unknown }
  | { status: "partial"; value: unknown }
  | { status: "incomplete" }
  | { status: "error" };

const STRINGS_RE = /"(?:\\[\s\S]|[^"\\])*"|"(?:\\[\s\S]|[^"\\])*$/g;
const NUMBERS_RE = /-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d*)?/gi;
const IDENT_RE = /[A-Z_$][\w$]*/gi;

function hasInvalidJsonIdentifier(trimmed: string): boolean {
  const withoutStrings = trimmed.replace(STRINGS_RE, '""');
  const skeleton = withoutStrings.replace(NUMBERS_RE, "0").trimEnd();
  for (const match of skeleton.matchAll(IDENT_RE)) {
    const word = match[0];
    const atEnd = (match.index ?? 0) + word.length === skeleton.length;
    const validFull = word === "true" || word === "false" || word === "null";
    const validPrefix =
      atEnd &&
      ("true".startsWith(word) ||
        "false".startsWith(word) ||
        "null".startsWith(word) ||
        word === "e" ||
        word === "E");
    if (!validFull && !validPrefix) return true;
  }
  return false;
}

/**
 * Parses complete or mid-stream truncated JSON using `partial-json`, while rejecting
 * trailing garbage, trailing commas, unquoted keys, and non-JSON literals like `undefined`.
 */
export function parseStreamingJson(
  raw: string,
  options?: { completeObjectsInArray?: boolean },
): StreamingJsonResult {
  const trimmed = raw.trim();
  if (!trimmed) return { status: "empty" };
  try {
    return { status: "complete", value: JSON.parse(trimmed) };
  } catch {
    // Fall through to `partial-json` classification and repair.
  }
  if (!trimmed.startsWith("[") && !trimmed.startsWith("{")) {
    return { status: "error" };
  }
  // If `partial-json` succeeds with no partial allowances while `JSON.parse` failed,
  // the input contained trailing tokens, a trailing comma, or non-standard literals (`NaN`, `Infinity`).
  try {
    parseJSON(trimmed, 0);
    return { status: "error" };
  } catch (err) {
    if (!(err instanceof PartialJSON)) return { status: "error" };
  }
  if (hasInvalidJsonIdentifier(trimmed)) return { status: "error" };

  const mask =
    options?.completeObjectsInArray && trimmed.startsWith("[")
      ? Allow.ARR
      : Allow.COLLECTION | Allow.ATOM;
  try {
    const value = parseJSON(trimmed, mask) as unknown;
    if (Array.isArray(value)) {
      return value.length > 0
        ? { status: "partial", value }
        : { status: "incomplete" };
    }
    if (value && typeof value === "object") {
      return Object.keys(value as Record<string, unknown>).length > 0
        ? { status: "partial", value }
        : { status: "incomplete" };
    }
    return { status: "incomplete" };
  } catch (err) {
    return err instanceof PartialJSON
      ? { status: "incomplete" }
      : { status: "error" };
  }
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
          : Array.isArray(obj.x)
            ? obj.x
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

function hasUnclosedQuote(line: string): boolean {
  let count = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') count++;
  }
  return count % 2 === 1;
}

/** Parses CSV or TSV plot data using `d3-dsv` (`csvParseRows` / `tsvParseRows`). */
function parsePlotDelimited(raw: string, meta: PlotMeta): PlotParseResult {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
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

  let hadPartialTrailing = false;
  const usableLines = [...lines];
  if (
    usableLines.length > 1 &&
    hasUnclosedQuote(usableLines[usableLines.length - 1]!)
  ) {
    usableLines.pop();
    hadPartialTrailing = true;
  }

  const parsedRows = (delimiter === "\t" ? tsvParseRows : csvParseRows)(
    usableLines.join("\n"),
  );
  const headers = (parsedRows[0] ?? []).map((cell) => cell.trim());
  if (headers.length < 2) {
    return {
      status: "error",
      message: "Expected at least a label column and one numeric column.",
      raw,
      meta,
    };
  }
  const dataRows = parsedRows.slice(1);
  if (dataRows.length === 0) {
    return { status: "streaming", meta };
  }

  const xIndex = meta.xField ? Math.max(0, headers.indexOf(meta.xField)) : 0;
  const seriesCols = headers
    .map((label, col) => ({ label: label || `Series ${col}`, col }))
    .filter((entry) => entry.col !== xIndex);

  const rows: PlotRow[] = [];
  for (let r = 0; r < dataRows.length; r++) {
    const isLast = r === dataRows.length - 1;
    const cells = dataRows[r]!;
    if (isLast && cells.length < headers.length) {
      hadPartialTrailing = true;
      break;
    }
    const label = (cells[xIndex] ?? String(r + 1)).trim();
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
    const json = parseStreamingJson(trimmed, {
      completeObjectsInArray: trimmed.startsWith("["),
    });
    if (json.status === "complete") {
      const outcome = parsePlotJsonValue(json.value, meta);
      return "spec" in outcome
        ? { status: "ready", spec: outcome.spec }
        : { status: "error", message: outcome.error, raw: text, meta };
    }
    if (json.status === "partial") {
      const outcome = parsePlotJsonValue(json.value, meta);
      if ("spec" in outcome) {
        return {
          status: "ready",
          spec: { ...outcome.spec, incomplete: true },
        };
      }
      return { status: "streaming", meta };
    }
    if (json.status === "incomplete") {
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

function niceTickStep(rawStep: number): number {
  if (rawStep <= 0 || !Number.isFinite(rawStep)) return 1;
  const exp = Math.floor(Math.log10(rawStep));
  const base = 10 ** exp;
  const frac = rawStep / base;
  const mult =
    frac <= 1
      ? 1
      : frac <= 2
        ? 2
        : frac <= 2.5
          ? 2.5
          : frac <= 4
            ? 4
            : frac <= 5
              ? 5
              : 10;
  return mult * base;
}

/**
 * Computes a nice rounded Y-axis domain with at least ~22% top headroom so bars and lines
 * never slam into the top edge and 4-tick gridlines land on clean round numbers.
 */
export function computeNicePlotDomain(
  minVal: number,
  maxVal: number,
): [number, number] {
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) return [0, 1];
  if (maxVal <= 0 && minVal >= 0) return [0, 1];
  if (minVal >= 0) {
    const rawMax = maxVal * 1.22;
    const step = niceTickStep(rawMax / 4);
    return [0, Number((step * 4).toPrecision(12))];
  }
  const span = Math.max(1, maxVal - minVal);
  const rawMin = Math.min(0, minVal - span * 0.18);
  const rawMax = Math.max(0, maxVal + span * 0.2);
  const step = niceTickStep((rawMax - rawMin) / 4);
  const lo = Number((Math.floor(rawMin / step) * step).toPrecision(12));
  const hi = Number((Math.ceil(rawMax / step) * step).toPrecision(12));
  return [lo, hi === lo ? lo + step * 4 : hi];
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
// Diff patch normalizer (for native NSH `DiffView`)
// ---------------------------------------------------------------------------

type DiffBlockLayout = "unified" | "split";

interface PreparedDiffFile {
  path?: string;
  added: number;
  deleted: number;
  /** Populated when the file has 1 hunk starting at line 1 (`oldStart === 1 && newStart === 1`) with no trailing `@@` function context — renders via `<DiffView oldValue newValue expandAll />` with zero separator rows. */
  oldValue?: string;
  newValue?: string;
  /** Single-file unified diff patch (preserves `oldStart > 1` line numbers, multi-hunk gaps, and `@@` function headers). */
  patch: string;
  /** True when `oldValue` is not used and hunk 0 has no trailing `@@` function header, so row 0 is an empty separator row that should be clipped by `lineHeight`. */
  clipLeadingEmptySeparator: boolean;
}

export interface PreparedDiffPatch {
  path?: string;
  collapsed: boolean;
  layout: DiffBlockLayout;
  hasFileHeaders: boolean;
  fileCount: number;
  /** Normalized unified diff patch for NSH `<DiffView patch={...} />`, or `undefined` when incomplete/non-diff. */
  patch?: string;
  /** Per-file normalized diff descriptors enabling flush single-file and multi-file `<DiffView>` rendering. */
  files: PreparedDiffFile[];
  raw: string;
}

interface DraftHunk {
  oldStart: number;
  newStart: number;
  oldCount: number;
  newCount: number;
  suffix: string;
  bodyLines: string[];
  added: number;
  deleted: number;
}

interface DraftDiffFile {
  headerLines: string[];
  hasFileHeaders: boolean;
  oldPath?: string;
  newPath?: string;
  hunks: DraftHunk[];
}

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;
const GIT_DIFF_HEADER = /^diff --git a\/(\S+) b\/(\S+)$/;
const EXTENDED_HEADER_PREFIXES = [
  "index ",
  "old mode ",
  "new mode ",
  "new file mode ",
  "deleted file mode ",
  "similarity index ",
  "rename from ",
  "rename to ",
  "copy from ",
  "copy to ",
];

function stripDiffPrefix(raw: string): string | undefined {
  const trimmed = raw.trim().split("\t")[0]?.trim() ?? "";
  if (!trimmed || trimmed === "/dev/null") return undefined;
  return trimmed.replace(/^[ab]\//, "");
}

function isFileHeaderLine(line: string): boolean {
  return (
    line.startsWith("diff --git ") ||
    line.startsWith("--- ") ||
    line.startsWith("+++ ") ||
    EXTENDED_HEADER_PREFIXES.some((prefix) => line.startsWith(prefix))
  );
}

function reconstructDiffTexts(bodyLines: readonly string[]): {
  oldValue: string;
  newValue: string;
} {
  const buildSide = (side: "old" | "new"): string => {
    const lines: string[] = [];
    const noNewline: boolean[] = [];
    for (let idx = 0; idx < bodyLines.length; idx++) {
      const line = bodyLines[idx]!;
      if (line.startsWith("\\ ")) continue;
      const followedByNoNewline =
        bodyLines[idx + 1]?.startsWith("\\ ") ?? false;
      if (line.startsWith("+")) {
        if (side === "new") {
          lines.push(line.slice(1));
          noNewline.push(followedByNoNewline);
        }
      } else if (line.startsWith("-")) {
        if (side === "old") {
          lines.push(line.slice(1));
          noNewline.push(followedByNoNewline);
        }
      } else {
        lines.push(line.startsWith(" ") ? line.slice(1) : line);
        noNewline.push(followedByNoNewline);
      }
    }
    if (lines.length === 0) return "";
    return `${lines.join("\n")}${noNewline[noNewline.length - 1] ? "" : "\n"}`;
  };
  return { oldValue: buildSide("old"), newValue: buildSide("new") };
}

function finalizeDiffFile(
  draft: DraftDiffFile,
  path: string | undefined,
): PreparedDiffFile {
  const added = draft.hunks.reduce((sum, h) => sum + h.added, 0);
  const deleted = draft.hunks.reduce((sum, h) => sum + h.deleted, 0);
  const h0 = draft.hunks[0]!;
  const canUseValues =
    draft.hunks.length === 1 &&
    h0.oldStart === 1 &&
    h0.newStart === 1 &&
    h0.suffix.trim() === "";
  const headerLines =
    draft.headerLines.length > 0
      ? draft.headerLines
      : path
        ? [`--- a/${path}`, `+++ b/${path}`]
        : [];
  const patchLines = [...headerLines];
  for (let hIdx = 0; hIdx < draft.hunks.length; hIdx++) {
    const hunk = draft.hunks[hIdx]!;
    const range = `@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`;
    const header =
      hIdx > 0 && hunk.suffix.trim() === ""
        ? `${range} ${range}`
        : `${range}${hunk.suffix}`;
    patchLines.push(header, ...hunk.bodyLines);
  }
  const patch = patchLines.join("\n");
  if (canUseValues) {
    const { oldValue, newValue } = reconstructDiffTexts(h0.bodyLines);
    return {
      path,
      added,
      deleted,
      oldValue,
      newValue,
      patch,
      clipLeadingEmptySeparator: false,
    };
  }
  return {
    path,
    added,
    deleted,
    patch,
    clipLeadingEmptySeparator: h0.suffix.trim() === "",
  };
}

/**
 * Prepares a unified diff fence for NSH's native `<DiffView>`.
 * Normalizes streaming hunk header counts (which `nsh-base`'s `parse_patch` requires to match
 * the body lines present), wraps hunkless `+`/`-` snippets in a synthetic `@@` hunk, and splits
 * files into `PreparedDiffFile` entries so line-1 single-hunk diffs avoid the empty leading
 * separator row emitted by `patch` mode.
 */
export function prepareDiffPatch(
  metaRaw: string | undefined,
  text: string,
): PreparedDiffPatch {
  const attrs = parseFenceMeta(metaRaw);
  const explicitPath = metaString(attrs, "path", "file", "title");
  const collapsed = metaBoolean(attrs, "collapsed");
  const layout: DiffBlockLayout =
    metaString(attrs, "layout") === "split" ? "split" : "unified";
  const raw = text.replace(/\r\n/g, "\n").replace(/\n$/, "");
  if (!raw.trim()) {
    return {
      path: explicitPath,
      collapsed,
      layout,
      hasFileHeaders: false,
      fileCount: 0,
      files: [],
      raw,
    };
  }

  const inputLines = raw.split("\n");
  const outLines: string[] = [];
  const draftFiles: DraftDiffFile[] = [];
  let currentFile: DraftDiffFile | undefined;
  let hasFileHeaders = false;
  let sawAnyHunk = false;
  let emittedHunks = 0;
  let fileCount = 0;
  let inGitFile = false;
  let oldPath: string | undefined;
  let newPath: string | undefined;

  const ensureFile = (fileHasHeaders: boolean): DraftDiffFile => {
    if (!currentFile) {
      currentFile = {
        headerLines: [],
        hasFileHeaders: fileHasHeaders,
        hunks: [],
      };
      draftFiles.push(currentFile);
    }
    return currentFile;
  };

  let i = 0;
  while (i < inputLines.length) {
    const line = inputLines[i]!;
    if (line.startsWith("diff --git ")) {
      hasFileHeaders = true;
      inGitFile = true;
      fileCount++;
      const gitMatch = GIT_DIFF_HEADER.exec(line);
      currentFile = {
        headerLines: [line],
        hasFileHeaders: true,
        oldPath: gitMatch?.[1],
        newPath: gitMatch?.[2],
        hunks: [],
      };
      draftFiles.push(currentFile);
      outLines.push(line);
      i++;
      continue;
    }
    if (
      line.startsWith("--- ") &&
      (inputLines[i + 1]?.startsWith("+++ ") ?? false)
    ) {
      hasFileHeaders = true;
      const startNew =
        !inGitFile || !currentFile || currentFile.hunks.length > 0;
      if (!inGitFile) fileCount++;
      inGitFile = false;
      const oldCandidate = stripDiffPrefix(line.slice(4));
      const newCandidate = stripDiffPrefix(inputLines[i + 1]!.slice(4));
      if (!oldPath) oldPath = oldCandidate;
      if (!newPath) newPath = newCandidate;
      if (startNew) {
        currentFile = {
          headerLines: [],
          hasFileHeaders: true,
          hunks: [],
        };
        draftFiles.push(currentFile);
      }
      const target = ensureFile(true);
      target.hasFileHeaders = true;
      if (oldCandidate) target.oldPath = oldCandidate;
      if (newCandidate) target.newPath = newCandidate;
      target.headerLines.push(line, inputLines[i + 1]!);
      outLines.push(line, inputLines[i + 1]!);
      i += 2;
      continue;
    }
    if (
      EXTENDED_HEADER_PREFIXES.some((prefix) => line.startsWith(prefix)) ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ")
    ) {
      hasFileHeaders = true;
      const target = ensureFile(true);
      target.hasFileHeaders = true;
      target.headerLines.push(line);
      outLines.push(line);
      i++;
      continue;
    }
    const hunkMatch = HUNK_HEADER.exec(line);
    if (hunkMatch) {
      sawAnyHunk = true;
      inGitFile = false;
      const oldStart = Number.parseInt(hunkMatch[1]!, 10);
      const newStart = Number.parseInt(hunkMatch[2]!, 10);
      const suffix = hunkMatch[3] ?? "";
      const bodyLines: string[] = [];
      let oldCount = 0;
      let newCount = 0;
      let added = 0;
      let deleted = 0;
      i++;
      while (i < inputLines.length) {
        const next = inputLines[i]!;
        if (next.startsWith("@@ ") || isFileHeaderLine(next)) break;
        if (next.startsWith("+")) {
          newCount++;
          added++;
          bodyLines.push(next);
        } else if (next.startsWith("-")) {
          oldCount++;
          deleted++;
          bodyLines.push(next);
        } else if (next.startsWith(" ") || next === "") {
          oldCount++;
          newCount++;
          bodyLines.push(next);
        } else if (next.startsWith("\\ ")) {
          bodyLines.push(next);
        } else {
          // Non-diff line inside a hunk falls back to plain code view.
          return {
            path: explicitPath ?? newPath ?? oldPath,
            collapsed,
            layout,
            hasFileHeaders,
            fileCount,
            files: [],
            raw,
          };
        }
        i++;
      }
      if (bodyLines.length > 0) {
        const target = ensureFile(false);
        target.hunks.push({
          oldStart,
          newStart,
          oldCount,
          newCount,
          suffix,
          bodyLines,
          added,
          deleted,
        });
        outLines.push(
          `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@${suffix}`,
          ...bodyLines,
        );
        emittedHunks++;
      }
      continue;
    }
    i++;
  }

  const resolvedPath = explicitPath ?? newPath ?? oldPath;
  if (emittedHunks > 0) {
    const activeDrafts = draftFiles.filter((file) => file.hunks.length > 0);
    const files = activeDrafts.map((file) => {
      const filePath =
        activeDrafts.length === 1
          ? (explicitPath ?? file.newPath ?? file.oldPath)
          : (file.newPath ?? file.oldPath);
      return finalizeDiffFile(file, filePath);
    });
    const needsSyntheticHeader = !hasFileHeaders && Boolean(explicitPath);
    const patch = needsSyntheticHeader
      ? [`--- a/${explicitPath}`, `+++ b/${explicitPath}`, ...outLines].join(
          "\n",
        )
      : outLines.join("\n");
    return {
      path: resolvedPath,
      collapsed,
      layout,
      hasFileHeaders,
      fileCount: Math.max(1, fileCount),
      patch,
      files,
      raw,
    };
  }

  if (hasFileHeaders || sawAnyHunk) {
    return {
      path: resolvedPath,
      collapsed,
      layout,
      hasFileHeaders,
      fileCount,
      files: [],
      raw,
    };
  }

  // Hunkless `+`/`-`/context snippet: wrap in a synthetic unified diff hunk.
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
    let oldCount = 0;
    let newCount = 0;
    let added = 0;
    let deleted = 0;
    for (const line of inputLines) {
      if (line.startsWith("+")) {
        newCount++;
        added++;
      } else if (line.startsWith("-")) {
        oldCount++;
        deleted++;
      } else if (line.startsWith("\\ ")) continue;
      else {
        oldCount++;
        newCount++;
      }
    }
    const header = explicitPath
      ? [`--- a/${explicitPath}`, `+++ b/${explicitPath}`]
      : [];
    const file = finalizeDiffFile(
      {
        headerLines: header,
        hasFileHeaders: false,
        oldPath: explicitPath,
        newPath: explicitPath,
        hunks: [
          {
            oldStart: 1,
            newStart: 1,
            oldCount,
            newCount,
            suffix: "",
            bodyLines: inputLines,
            added,
            deleted,
          },
        ],
      },
      resolvedPath,
    );
    return {
      path: resolvedPath,
      collapsed,
      layout,
      hasFileHeaders: false,
      fileCount: 1,
      patch: file.patch,
      files: [file],
      raw,
    };
  }

  return {
    path: resolvedPath,
    collapsed,
    layout,
    hasFileHeaders: false,
    fileCount: 0,
    files: [],
    raw,
  };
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

  const json = parseStreamingJson(trimmed, {
    completeObjectsInArray: trimmed.startsWith("["),
  });
  if (json.status === "incomplete") return { status: "streaming", meta };
  if (json.status === "partial") {
    const rawList = Array.isArray(json.value)
      ? json.value
      : json.value && typeof json.value === "object"
        ? ((json.value as Record<string, unknown>).items ??
          (json.value as Record<string, unknown>).cards ??
          (json.value as Record<string, unknown>).metrics)
        : undefined;
    if (Array.isArray(rawList)) {
      const partial = rawList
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
  if (json.status !== "complete") {
    return {
      status: "error",
      message: "Invalid metrics/cards JSON syntax.",
      raw: text,
      meta,
    };
  }

  const parsed = json.value;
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
  diffLayout: (
    key: string,
    initial: DiffBlockLayout,
  ) => Signal<DiffBlockLayout>;
  hiddenSeries: (key: string) => Signal<ReadonlySet<string>>;
}

/** Creates a reactive signal store keyed by block identity so state survives streaming updates. */
export function createMarkdownBlockStateStore(): MarkdownBlockStateStore {
  const tabs = new Map<string, Signal<number>>();
  const diffs = new Map<string, Signal<boolean>>();
  const diffLayouts = new Map<string, Signal<DiffBlockLayout>>();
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
    diffLayout(key, initial) {
      let entry = diffLayouts.get(key);
      if (!entry) {
        entry = signal(initial);
        diffLayouts.set(key, entry);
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
    const prepared = prepareDiffPatch(meta, text);
    const lines: string[] = [];
    if (prepared.path) lines.push(prepared.path);
    lines.push(prepared.raw);
    return lines.filter(Boolean).join("\n");
  }

  return undefined;
}
