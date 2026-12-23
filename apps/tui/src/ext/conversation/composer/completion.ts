import type { SessionSkillView } from "@eta/client-contracts";
import type { Locale } from "../../../config/types";
import type { SlashCommand } from "../../../extensions/types";
import { mentionLabel } from "../model/mentions";

export const MENTION_LIMIT = 8;

const EVERYONE_LABELS: Record<Locale, string> = {
  en: "everyone",
  zh: "所有人",
};

export type CompletionQuery =
  | { kind: "slash"; query: string; start: number }
  | { kind: "mention"; query: string; start: number };

export type CompletionItem =
  | { kind: "command"; command: SlashCommand }
  | { kind: "skill"; name: string; description: string; shadowed: boolean }
  | { kind: "member"; id: string; label: string }
  | { kind: "everyone"; label: string }
  | { kind: "file"; path: string };

export interface MentionSources {
  members: readonly { id: string; name: string }[];
  locale: Locale;
  files: readonly string[] | undefined;
}

const WORD_BEFORE_CURSOR = /(?:^|\s)(@\S*)$/;

export function completionQuery(before: string): CompletionQuery | undefined {
  if (before.startsWith("/") && !/\s/.test(before))
    return { kind: "slash", query: before.slice(1), start: 0 };
  const mention = WORD_BEFORE_CURSOR.exec(before)?.[1];
  if (mention === undefined) return undefined;
  return {
    kind: "mention",
    query: mention.slice(1),
    start: before.length - mention.length,
  };
}

export function mentionItems(
  query: string,
  { members, locale, files }: MentionSources,
): CompletionItem[] {
  const wanted = query.toLowerCase();
  const holds = (text: string) => text.toLowerCase().includes(wanted);
  const labelled = members
    .map((member) => ({ id: member.id, label: mentionLabel(member, members) }))
    .filter((member) => holds(member.label));
  const startsWithQuery = (label: string) =>
    label.toLowerCase().startsWith(wanted);
  const memberItems: CompletionItem[] = [
    ...labelled.filter((member) => startsWithQuery(member.label)),
    ...labelled.filter((member) => !startsWithQuery(member.label)),
  ].map((member) => ({ kind: "member", ...member }));
  const everyone: CompletionItem[] = Object.values(EVERYONE_LABELS).some(holds)
    ? [{ kind: "everyone", label: EVERYONE_LABELS[locale] }]
    : [];
  const fileItems: CompletionItem[] = (files ?? [])
    .filter(holds)
    .map((path) => ({ kind: "file", path }));
  return [...memberItems, ...everyone, ...fileItems].slice(0, MENTION_LIMIT);
}

export function slashItems(
  query: string,
  commands: readonly SlashCommand[],
  skills: readonly SessionSkillView[],
  isCommand: (name: string) => boolean,
): CompletionItem[] {
  const wanted = query.toLowerCase();
  const startsWithQuery = (name: string) =>
    name.toLowerCase().startsWith(wanted);
  const commandItems: CompletionItem[] = commands.map((command) => ({
    kind: "command",
    command,
  }));
  const skillItems: CompletionItem[] = [
    ...skills.filter((skill) => startsWithQuery(skill.name)),
    ...skills.filter(
      (skill) =>
        !startsWithQuery(skill.name) &&
        skill.name.toLowerCase().includes(wanted),
    ),
  ].map(({ name, description }) => ({
    kind: "skill",
    name,
    description: description.replace(/\s+/g, " ").trim(),
    shadowed: isCommand(name),
  }));
  const exact = (item: CompletionItem) =>
    (item.kind === "command" && item.command.name === query) ||
    (item.kind === "skill" && item.name === query);
  const all = [...commandItems, ...skillItems];
  return [...all.filter(exact), ...all.filter((item) => !exact(item))];
}

export function completionText(item: CompletionItem): string {
  switch (item.kind) {
    case "command":
      return `/${item.command.name} `;
    case "skill":
      return `${item.shadowed ? "//" : "/"}${item.name} `;
    case "member":
    case "everyone":
      return `@${item.label} `;
    case "file":
      return `@${item.path} `;
  }
}
