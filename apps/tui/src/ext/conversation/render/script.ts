import type { ToolBlock } from "@eta/client-contracts";

export type ScriptAction =
  | { kind: "unseen"; mark: "±" | "✎"; path: string }
  | { kind: "call"; line: string };

export interface ScriptRun {
  actions: ScriptAction[];
  settled: boolean;
  omitted: number;
}

interface Effect {
  name: string;
  detail: string;
  status: string;
}

const PLATFORM = "eta.platform.";
const TOUCHES_NOTHING = /^(?:(?:path|url|crypto)\.|(?:set|clear)Timeout$)/;
const WRITES = /^fs\.(?:write|append)File(?:Sync)?$/;

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function effectOf(value: unknown): Effect[] {
  const entry = record(value);
  const name = text(entry?.name);
  if (entry === undefined || name === undefined) return [];
  return [
    {
      name,
      detail: text(entry.detail) ?? "",
      status: text(entry.status) ?? "ok",
    },
  ];
}

const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

function actionOf({ name, detail, status }: Effect): ScriptAction {
  const about = oneLine(detail);
  const shown = name.startsWith(PLATFORM) ? name.slice(PLATFORM.length) : name;
  if (status !== "ok")
    return { kind: "call", line: `[${status}] ${shown} ${about}`.trim() };
  if (name === "edit") return { kind: "unseen", mark: "±", path: about };
  if (WRITES.test(name))
    return { kind: "unseen", mark: "✎", path: about.split(", ")[0]! };
  return { kind: "call", line: `${shown} ${about}`.trim() };
}

function merged(actions: readonly ScriptAction[]): ScriptAction[] {
  const kept = new Map(
    actions.map((action) => [
      action.kind === "call" ? action.line : `${action.mark} ${action.path}`,
      action,
    ]),
  );
  return [...kept.values()];
}

export function scriptRunOf(tool: ToolBlock): ScriptRun | undefined {
  const details = record(tool.details);
  if (
    typeof record(tool.input)?.script !== "string" ||
    !Array.isArray(details?.effects)
  )
    return undefined;
  const effects = details.effects.flatMap(effectOf);
  const omitted = Object.values(record(details.omitted) ?? {}).reduce<number>(
    (total, count) => total + (typeof count === "number" ? count : 0),
    0,
  );
  return {
    actions: merged(
      effects
        .filter((effect) => !TOUCHES_NOTHING.test(effect.name))
        .map(actionOf),
    ),
    settled:
      tool.status === "completed" &&
      effects.every((effect) => effect.status === "ok") &&
      omitted === 0,
    omitted,
  };
}

export function scriptSaid(output: string): string {
  let said = output === "undefined" ? "" : output;
  if (said.startsWith("undefined\n\n"))
    said = said.slice("undefined\n\n".length);
  const section = said.startsWith("effects:\n")
    ? 0
    : said.lastIndexOf("\n\neffects:\n");
  if (section < 0) return said;
  const after = said.indexOf("\n\nimages: ", section + 2);
  return said.slice(0, section) + (after < 0 ? "" : said.slice(after));
}
