/* eslint-disable no-control-regex -- these match terminal control characters on purpose */
const FORBIDDEN =
  /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/;
const SHOWN =
  /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const REMOVED =
  /(?:\u001B\[|\u009B)[\u0030-\u003F]*[\u0020-\u002F]*[\u0040-\u007E]|\r(?=(?:(?:\u001B\[|\u009B)[\u0030-\u003F]*[\u0020-\u002F]*[\u0040-\u007E])*\n)/g;
const SEQUENCE_PARTS = /[\u2407\u241B\n]/g;
const ESCAPE_REST = /[\u0020-\u002F]*[\u0030-\u007E]?/y;
const PICTURES = /[\u2400-\u241F\u2421]/g;
/* eslint-enable no-control-regex */

const NESTED_JSON_KEYS = new Set(["input", "changes"]);
const REPLACEMENT = "\uFFFD";
const DELETE_PICTURE = "\u2421";
const PICTURE_BASE = 0x2400;

function symbolFor(control: string): string {
  const code = control.charCodeAt(0);
  if (code < 0x20) return String.fromCharCode(PICTURE_BASE + code);
  return code === 0x7f ? DELETE_PICTURE : REPLACEMENT;
}

export function cleanText(text: string): string {
  if (!FORBIDDEN.test(text)) return text;
  return text.replace(REMOVED, "").replace(SHOWN, symbolFor);
}

const STRING_OPENERS = new Set(["]", "P", "X", "^", "_"]);
const BELL = "\u2407";

function withoutSequences(text: string): string {
  const kept: string[] = [];
  const openStrings: number[] = [];
  let from = 0;
  const endString = () => {
    const mark = openStrings.pop();
    if (mark !== undefined) kept.length = mark;
  };
  SEQUENCE_PARTS.lastIndex = 0;
  for (
    let match = SEQUENCE_PARTS.exec(text);
    match;
    match = SEQUENCE_PARTS.exec(text)
  ) {
    const at = match.index;
    const part = match[0];
    kept.push(text.slice(from, at));
    let next = at + 1;
    if (part === "\n") {
      openStrings.length = 0;
      kept.push(part);
    } else if (part === BELL) endString();
    else {
      const introducer = text[at + 1] ?? "";
      if (STRING_OPENERS.has(introducer)) {
        openStrings.push(kept.length);
        next = at + 2;
      } else if (introducer === "\\") {
        endString();
        next = at + 2;
      } else {
        ESCAPE_REST.lastIndex = at + 1;
        ESCAPE_REST.exec(text);
        next = ESCAPE_REST.lastIndex;
      }
    }
    from = next;
    SEQUENCE_PARTS.lastIndex = next;
  }
  kept.push(text.slice(from));
  return kept.join("");
}

const CARRIAGE_RETURN = "\u240D";

function lastWrite(line: string): string {
  const writes = line.split(CARRIAGE_RETURN).filter((write) => write !== "");
  return writes.at(-1) ?? "";
}

export function terminalOutput(text: string): string {
  return withoutSequences(text)
    .split("\n")
    .map(lastWrite)
    .join("\n")
    .replace(PICTURES, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanCarriedJson(text: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const cleaned = cleanValue(parsed, "");
  return cleaned === parsed && !FORBIDDEN.test(text)
    ? text
    : JSON.stringify(cleaned);
}

function cleanString(value: string, key: string): string {
  const cleaned = cleanText(value);
  if (!NESTED_JSON_KEYS.has(key)) return cleaned;
  return cleanCarriedJson(value) ?? cleanCarriedJson(cleaned) ?? cleaned;
}

function offsetsAfterCleaning(text: string): (offset: number) => number {
  const starts: number[] = [];
  const removedBefore: number[] = [0];
  const ends: number[] = [];
  for (const match of text.matchAll(REMOVED)) {
    starts.push(match.index);
    ends.push(match.index + match[0].length);
    removedBefore.push(removedBefore.at(-1)! + match[0].length);
  }
  return (offset) => {
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (ends[middle]! <= offset) low = middle + 1;
      else high = middle;
    }
    const inside = Math.max(0, offset - (starts[low] ?? offset));
    return offset - removedBefore[low]! - inside;
  };
}

function movedPasteRanges(text: string, ranges: unknown[]): unknown[] {
  const moved = offsetsAfterCleaning(text);
  return ranges.map((range) =>
    Array.isArray(range)
      ? range.map((offset: unknown) =>
          typeof offset === "number" ? moved(offset) : offset,
        )
      : range,
  );
}

function distinctKeys(
  keys: readonly string[],
  cleaned: readonly string[],
): string[] {
  const taken = new Set(keys.filter((key, i) => key === cleaned[i]));
  return keys.map((key, i) => {
    let name = cleaned[i]!;
    if (name === key) return name;
    while (taken.has(name)) name += REPLACEMENT;
    taken.add(name);
    return name;
  });
}

function cleanRecord(record: Record<string, unknown>): Record<string, unknown> {
  const keys = Object.keys(record);
  const cleanedKeys = keys.map(cleanText);
  const values = keys.map((key, i) => cleanValue(record[key], cleanedKeys[i]!));
  if (
    keys.every((key, i) => key === cleanedKeys[i] && record[key] === values[i])
  )
    return record;
  const names = distinctKeys(keys, cleanedKeys);
  const cleaned: Record<string, unknown> = Object.fromEntries(
    names.map((name, i) => [name, values[i]]),
  );
  const { text } = record;
  const data = cleaned.data;
  if (
    typeof text === "string" &&
    cleaned.text !== text &&
    isRecord(data) &&
    Array.isArray(data.blocks)
  )
    cleaned.data = { ...data, blocks: movedPasteRanges(text, data.blocks) };
  return cleaned;
}

function cleanValue(value: unknown, key: string): unknown {
  if (typeof value === "string") return cleanString(value, key);
  if (Array.isArray(value)) {
    const cleaned = value.map((item) => cleanValue(item, ""));
    return cleaned.some((item, index) => item !== value[index])
      ? cleaned
      : value;
  }
  return isRecord(value) ? cleanRecord(value) : value;
}

export function cleanFrame(json: string): string {
  try {
    const parsed: unknown = JSON.parse(json);
    const cleaned = cleanValue(parsed, "");
    return cleaned === parsed ? json : JSON.stringify(cleaned);
  } catch {
    return "";
  }
}
