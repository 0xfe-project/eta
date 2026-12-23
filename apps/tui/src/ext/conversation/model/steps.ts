import type { StepItem, ToolItem, TranscriptItem } from "../contract";
import { visibleWidth } from "@earendil-works/pi-tui";
import { isAnswerRecord, isWaitingLine } from "./answers";

const BLOCK_START =
  /^(?:#{1,6}\s|[-*+]\s|>|\d+[.)]\s|\||```|~~~|\$\$|(?:[-*_]\s*){3,}$)/;
const LINK = /\[([^\]]*)\]\([^)]*\)/g;
const EMPHASIS = /\*\*|__|~~|`/g;

export function inlinePlain(text: string): string {
  return text.trim().replace(LINK, "$1").replace(EMPHASIS, "");
}

function isSentence(text: string, room: number): boolean {
  const trimmed = text.trim();
  return (
    !trimmed.includes("\n") &&
    !BLOCK_START.test(trimmed) &&
    visibleWidth(inlinePlain(trimmed)) <= room
  );
}

export interface Folding {
  key: string;
  replying: boolean;
  open: (key: string) => boolean;
  room: number;
  approval?: { tool: string; text: string } | undefined;
  silent?: string | undefined;
}

function isBlank(item: TranscriptItem): boolean {
  return (
    (item.kind === "text" || item.kind === "thinking") &&
    item.text.trim() === ""
  );
}

function stepsAmong(
  items: readonly TranscriptItem[],
  room: number,
): Set<TranscriptItem> {
  const steps = new Set<TranscriptItem>();
  let toolAhead = false;
  for (const item of [...items].reverse()) {
    if (item.kind === "tool") toolAhead = true;
    else if (item.kind === "text") toolAhead &&= isSentence(item.text, room);
    else if (item.kind !== "thinking") toolAhead = false;
    if (
      item.kind === "tool" ||
      item.kind === "thinking" ||
      (item.kind === "text" && toolAhead)
    )
      steps.add(item);
  }
  return steps;
}

function runsOf(
  items: readonly TranscriptItem[],
  room: number,
): (TranscriptItem | StepItem[])[] {
  const steps = stepsAmong(items, room);
  const runs: (TranscriptItem | StepItem[])[] = [];
  for (const item of items) {
    const run = runs.at(-1);
    if (!steps.has(item)) runs.push(item);
    else if (Array.isArray(run)) run.push(item as StepItem);
    else runs.push([item as StepItem]);
  }
  return runs;
}

type Run = TranscriptItem | StepItem[];

const isShortSentence = (run: Run | undefined, room: number) =>
  run !== undefined &&
  !Array.isArray(run) &&
  run.kind === "text" &&
  isSentence(run.text, room);

const isText = (run: Run) => !Array.isArray(run) && run.kind === "text";

const isRecord = (run: Run) => !Array.isArray(run) && isAnswerRecord(run);

const isWaiting = (run: Run) => !Array.isArray(run) && isWaitingLine(run);

const hasTool = (run: Run) =>
  Array.isArray(run) && run.some((item) => item.kind === "tool");

function replacedSentences(runs: readonly Run[], room: number): Set<Run> {
  const replaced = new Set<Run>();
  let earlier: Run | undefined;
  for (const run of runs) {
    if (Array.isArray(run) && !hasTool(run)) continue;
    const sentence = isShortSentence(run, room);
    if (sentence && earlier !== undefined) replaced.add(earlier);
    earlier = sentence ? run : undefined;
  }
  return replaced;
}

function repeats(after: TranscriptItem, run: readonly StepItem[]): boolean {
  if (after.kind !== "text" || after.streaming) return false;
  const first = run[0];
  return (
    first?.kind === "text" &&
    inlinePlain(first.text) === inlinePlain(after.text)
  );
}

export function foldSteps(
  items: readonly TranscriptItem[],
  folding: Folding,
): TranscriptItem[] {
  const { key, replying, open, room, approval, silent } = folding;
  const present = items.filter((item) => !isBlank(item));
  if (!replying && !present.some((item) => item.kind === "tool"))
    return [...items];
  const runs = runsOf(present, room);
  const replaced = replying ? replacedSentences(runs, room) : new Set<Run>();
  const out: TranscriptItem[] = [];
  let lines = 0;
  for (const [at, run] of runs.entries()) {
    if (!Array.isArray(run)) {
      if (replaced.has(run)) continue;
      out.push(run);
      continue;
    }
    const tools = run.filter((item): item is ToolItem => item.kind === "tool");
    if (tools.length === 0) {
      if (!replying) out.push(...run);
      else if (!isShortSentence(runs[at - 1], room)) out.push(run.at(-1)!);
      continue;
    }
    const own = lines === 0 ? key : `${key}:${lines}`;
    lines += 1;
    const after = runs.slice(at + 1);
    const next = after.find((other) => isText(other) || isRecord(other));
    const current = !after.some((other) => isRecord(other) || hasTool(other));
    const echo = next !== undefined && isText(next) ? next : undefined;
    out.push({
      kind: "steps",
      key: own,
      steps: run,
      replying: replying && current,
      keepsSentence: echo === undefined,
      ...(current && after.some(isWaiting) ? { asking: true } : {}),
      ...(echo !== undefined && repeats(echo as TranscriptItem, run)
        ? { echoed: true }
        : {}),
      ...(approval !== undefined && tools.some((t) => t.key === approval.tool)
        ? { approval: approval.text }
        : {}),
      ...(silent !== undefined && tools.some((t) => t.key === silent)
        ? { silent }
        : {}),
    });
    if (open(own)) out.push(...run);
  }
  return out.map((item, at) =>
    isTight(out[at - 1], item, replying, room)
      ? { ...item, tight: true }
      : item,
  );
}

function isTight(
  above: TranscriptItem | undefined,
  item: TranscriptItem,
  replying: boolean,
  room: number,
): boolean {
  if (above === undefined) return false;
  const folded = above.kind === "steps" || above.kind === "thinking";
  if (item.kind === "text")
    return (
      folded ||
      (replying && above.kind === "text" && isSentence(item.text, room))
    );
  return (
    (item.kind === "steps" || item.kind === "thinking") &&
    (folded || above.kind === "text")
  );
}
