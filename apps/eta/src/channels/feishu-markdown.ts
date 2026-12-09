/**
 * Linear-time Markdown splitter for Feishu interactive cards.
 *
 * Enforces all Feishu card limits in a single O(n) pass without per-line UTF-8 re-encoding or
 * full-chunk table re-scanning:
 * - at most `max` UTF-16 code units (including `lead`)
 * - at most `maxBytes` UTF-8 bytes (default 24 KB, leaving headroom under Feishu's 30 KB card cap)
 * - at most 4 Markdown tables per card (keeping table headers paired with their separator row)
 * - balanced fenced code blocks (closed before a split and reopened on the next card)
 * - valid UTF-16 (never splits a surrogate pair)
 */
import { Buffer } from "node:buffer";

/** Feishu rejects interactive cards above 30 KB; leave headroom for JSON escaping and card wrapper. */
const MAX_CARD_UTF8_BYTES = 24_000;
/** Feishu rejects cards containing more than 4 Markdown tables. */
const MAX_TABLES_PER_CARD = 4;

const TABLE_SEPARATOR_LINE = /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/;
const FENCE_OPEN = /^(`{3,}|~{3,})/;

function startsWithFence(line: string): boolean {
  return line.startsWith("```") || line.startsWith("~~~");
}

/** Split an oversized single line by exact UTF-16 char and UTF-8 byte budgets without breaking surrogate pairs. */
function splitLongLine(
  line: string,
  maxChars: number,
  maxBytes: number,
): string[] {
  const parts: string[] = [];
  let start = 0;
  let chars = 0;
  let bytes = 0;

  for (let i = 0; i < line.length; ) {
    const code = line.charCodeAt(i);
    let stepChars = 1;
    let stepBytes: number;
    if (code <= 0x7f) {
      stepBytes = 1;
    } else if (code <= 0x7ff) {
      stepBytes = 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < line.length) {
      const low = line.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        stepChars = 2;
        stepBytes = 4;
      } else {
        stepBytes = 3;
      }
    } else {
      stepBytes = 3;
    }

    if (
      chars > 0 &&
      (chars + stepChars > maxChars || bytes + stepBytes > maxBytes)
    ) {
      parts.push(line.slice(start, i));
      start = i;
      chars = 0;
      bytes = 0;
    }
    chars += stepChars;
    bytes += stepBytes;
    i += stepChars;
  }
  if (start < line.length) parts.push(line.slice(start));
  return parts;
}

export function splitFeishuMarkdown(
  text: string,
  lead: string,
  max: number,
  maxBytes = MAX_CARD_UTF8_BYTES,
): string[] {
  const trimmed = text.trim();
  if (trimmed === "") return [];

  const leadNeedsNl = lead !== "" && !lead.endsWith("\n");
  const leadChars = lead.length;
  const leadBytes = Buffer.byteLength(lead, "utf8");
  const prefixCharsOf = (firstLine: string): number =>
    lead === ""
      ? 0
      : leadNeedsNl && startsWithFence(firstLine)
        ? leadChars + 1
        : leadChars;
  const prefixBytesOf = (firstLine: string): number =>
    lead === ""
      ? 0
      : leadNeedsNl && startsWithFence(firstLine)
        ? leadBytes + 1
        : leadBytes;
  const prefixOf = (firstLine: string): string =>
    lead === ""
      ? ""
      : leadNeedsNl && startsWithFence(firstLine)
        ? `${lead}\n`
        : lead;

  // Fast path: short text with no Markdown tables fits in a single card without line scanning.
  const firstNl = trimmed.indexOf("\n");
  const firstLine = firstNl === -1 ? trimmed : trimmed.slice(0, firstNl);
  if (
    !trimmed.includes("|") &&
    prefixCharsOf(firstLine) + trimmed.length <= max &&
    prefixBytesOf(firstLine) + Buffer.byteLength(trimmed, "utf8") <= maxBytes
  ) {
    return [`${prefixOf(firstLine)}${trimmed}`];
  }

  const lines = trimmed.split("\n");
  const chunks: string[] = [];

  let currentLines: string[] = [];
  let currentChars = 0;
  let currentBytes = 0;
  let currentTables = 0;
  let inTable = false;
  let prevHasPipe = false;
  let openFence: string | undefined;

  const resetChunk = (): void => {
    currentLines = [];
    currentChars = 0;
    currentBytes = 0;
    currentTables = 0;
    inTable = false;
    prevHasPipe = false;
  };

  const appendLine = (line: string, lineBytes: number): void => {
    if (currentLines.length > 0) {
      currentChars += 1;
      currentBytes += 1;
    }
    currentLines.push(line);
    currentChars += line.length;
    currentBytes += lineBytes;
  };

  const flush = (closingFence: string | undefined): void => {
    if (currentLines.length === 0) return;
    if (closingFence !== undefined) currentLines.push(closingFence);
    const body = currentLines.join("\n");
    if (body.trim() !== "") chunks.push(`${prefixOf(currentLines[0]!)}${body}`);
    resetChunk();
  };

  for (const rawLine of lines) {
    const trimmedStart = rawLine.trimStart();
    const fenceMatch = FENCE_OPEN.exec(trimmedStart);
    const nextFence =
      fenceMatch === null
        ? openFence
        : openFence === undefined
          ? fenceMatch[1]!
          : trimmedStart.startsWith(openFence[0]!.repeat(openFence.length))
            ? undefined
            : openFence;
    const isClosingFence = openFence !== undefined && nextFence === undefined;
    const isTableSep =
      openFence === undefined && TABLE_SEPARATOR_LINE.test(trimmedStart);
    const fenceReserve =
      openFence === undefined ? 0 : 2 * (openFence.length + 1);
    const lineCharLimit = Math.max(16, max - leadChars - 1 - fenceReserve);
    const lineByteLimit = Math.max(32, maxBytes - leadBytes - 1 - fenceReserve);

    const rawBytes = Buffer.byteLength(rawLine, "utf8");
    const lineParts =
      rawLine.length <= lineCharLimit && rawBytes <= lineByteLimit
        ? [rawLine]
        : splitLongLine(rawLine, lineCharLimit, lineByteLimit);

    const closeExtra =
      openFence === undefined || isClosingFence ? 0 : 1 + openFence.length;

    for (const part of lineParts) {
      const partBytes =
        lineParts.length === 1 ? rawBytes : Buffer.byteLength(part, "utf8");
      const join = currentLines.length === 0 ? 0 : 1;
      const head = currentLines.length === 0 ? part : currentLines[0]!;
      const addsTable =
        openFence === undefined && !inTable && prevHasPipe && isTableSep
          ? 1
          : 0;
      const fits =
        prefixCharsOf(head) + currentChars + join + part.length + closeExtra <=
          max &&
        prefixBytesOf(head) + currentBytes + join + partBytes + closeExtra <=
          maxBytes &&
        currentTables + addsTable <= MAX_TABLES_PER_CARD;

      if (!fits && currentLines.length > 0) {
        if (isTableSep && prevHasPipe && currentLines.length > 1) {
          const headerLine = currentLines.pop()!;
          const headerBytes = Buffer.byteLength(headerLine, "utf8");
          flush(undefined);
          appendLine(headerLine, headerBytes);
          appendLine(part, partBytes);
          currentTables = 1;
          inTable = true;
          prevHasPipe = true;
          continue;
        }
        if (isClosingFence) {
          flush(openFence);
          continue;
        }
        flush(openFence);
        if (openFence !== undefined) {
          appendLine(openFence, openFence.length);
        }
        appendLine(part, partBytes);
        prevHasPipe = openFence === undefined && part.includes("|");
        continue;
      }

      appendLine(part, partBytes);
      if (openFence === undefined) {
        if (addsTable === 1) {
          currentTables += 1;
          inTable = true;
        } else if (inTable && !part.includes("|")) {
          inTable = false;
        }
        prevHasPipe = part.includes("|");
      }
    }

    openFence = nextFence;
    if (openFence !== undefined) {
      inTable = false;
      prevHasPipe = false;
    }
  }

  flush(openFence);
  return chunks;
}
