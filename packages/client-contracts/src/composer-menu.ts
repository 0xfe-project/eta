/**
 * What the composer's one menu offers, and why.
 *
 * There is a single menu because there is a single thing to be completed — "who or what am I
 * referring to". Three keys open it: `#` for tasks (`#10` reads as a task number, so `#` offers
 * nothing but the board's tasks), `@` for references (members, skills, and project files), and
 * `/` for session skills at the start of text or inline after whitespace/punctuation (excluding
 * URLs like `https://...` and file paths like `./foo`, `../bar`, `a/b`, or `/home/user`).
 *
 * - members of this group, first, because in a group "who" is the question the message answers.
 *   eta-old had only files here; a group needs people, and putting them below a file list would
 *   bury the more likely answer.
 * - project files, scored by the same fuzzy rule eta-old used: a run of matching characters
 *   counts more than scattered ones, and a match at a word boundary counts more than one in the
 *   middle.
 *
 * Pure functions, all of it: the menu is the part of the composer that has rules, so it is the
 * part that can be tested without a browser.
 */

import { startsMention } from "./composer-mentions";
export { mentionPrefixes, menuPrefixes } from "./composer-mentions";

export interface MenuMember {
  id: string;
  name: string;
  /** Answering right now; the row says so instead of pretending it is free. */
  busy: boolean;
}

export interface MenuSkill {
  name: string;
  description: string;
  source?: "project" | "plugin" | "user";
}

export type MenuItem =
  | {
      kind: "member";
      value: string;
      label: string;
      hint: string;
      memberId: string;
    }
  | {
      kind: "skill";
      value: string;
      label: string;
      description: string;
      source?: "project" | "plugin" | "user";
    }
  | { kind: "file"; value: string; label: string }
  | {
      kind: "task";
      value: string;
      /** The title: the row shows the number, then this, then the status. */
      label: string;
      number: number;
      /** One of the board's statuses, kept a plain string so this file stays wire-free. */
      status: string;
    };

/** A task the `#` menu can complete to: what a row needs, and nothing else of the board's. */
export interface MenuTask {
  number: number;
  title: string;
  status: string;
  /** The group it is discussed in, which decides whether the row sorts first. */
  conversationId: string | null;
  updatedAt: number;
}

export interface MenuState {
  kind: "at" | "hash" | "slash";
  query: string;
  /** Where the query starts in the draft, so a pick can replace exactly that. */
  start: number;
  items: MenuItem[];
}

/** How many rows each source may contribute: enough to choose from, short enough to read. */
const MAX_MEMBERS = 8;
const MAX_SKILLS = 8;
const MAX_FILES = 8;
const MAX_TASKS = 8;

/**
 * eta-old's scoring, kept as it was: consecutive hits and word boundaries are what make one
 * candidate obviously right, and a candidate that misses any character scores -1.
 */
export function fuzzyScore(query: string, target: string): number {
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  let qi = 0;
  let score = 0;
  let streak = 0;
  for (let i = 0; i < t.length && qi < q.length; i += 1) {
    if (t[i] === q[qi]) {
      streak += 1;
      qi += 1;
      const boundary = i === 0 || /[/.\-_\\]/.test(t[i - 1] ?? "/");
      score += 1 + streak * 2 + (boundary ? 3 : 0);
    } else {
      streak = 0;
    }
  }
  return qi === q.length ? score : -1;
}

/**
 * The `@` being typed, if the caret is in one.
 *
 * `\s` or a CJK punctuation mark before the `@` — Chinese has no spaces, so `，@` is a mention too,
 * and a rule that only knows about spaces would make the feature English-only.
 */
export function mentionAt(
  text: string,
): { query: string; start: number } | null {
  const start = text.lastIndexOf("@");
  if (start < 0 || !startsMention(text, start)) return null;
  const query = text.slice(start + 1);
  return /\s/.test(query) ? null : { query, start };
}

/**
 * The `#` being typed, if the caret is in one.
 *
 * After whitespace or punctuation: `C#`, `F#` and a `#` that follows a word are
 * prose. The query runs to the next space or `#`, so typing a second hash starts a fresh query
 * instead of joining the first (`##` is nobody's task number, so it opens nothing).
 */
export function hashAt(text: string): { query: string; start: number } | null {
  const match = /(?:^|[\s，。！？、；：,.!?;:])#([^\s#]*)$/.exec(text);
  if (match === null) return null;
  const query = match[1] ?? "";
  return { query, start: text.length - query.length - 1 };
}

/**
 * The `/` skill command being typed, if the caret is in one.
 *
 * Matches at the start of text or after whitespace, CJK punctuation, or `,!?;`.
 * Excludes `:` and `.` (and `/` inside the query) so URLs (`https://...`),
 * relative paths (`./foo`, `../bar`), and multi-segment paths (`/home/user`, `a/b`)
 * never open the skill menu.
 */
export function slashAt(text: string): { query: string; start: number } | null {
  const match = /(?:^|[\s，。！？、；：,!?;])\/([^\s/]*)$/.exec(text);
  if (match === null) return null;
  const query = match[1] ?? "";
  return { query, start: text.length - query.length - 1 };
}

function scoreSkills(
  skills: readonly MenuSkill[] | undefined,
  query: string,
): MenuItem[] {
  return (skills ?? [])
    .map((skill) => {
      if (!query) return { skill, score: 0 };
      const nameScore = fuzzyScore(query, skill.name);
      const descScore = fuzzyScore(query, skill.description);
      if (nameScore < 0 && descScore < 0) return { skill, score: -1 };
      const score = nameScore >= 0 ? nameScore + 100 : descScore;
      return { skill, score };
    })
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_SKILLS)
    .map((entry) => ({
      kind: "skill" as const,
      value: `/${entry.skill.name} `,
      label: entry.skill.name,
      description: entry.skill.description,
      ...(entry.skill.source === undefined
        ? {}
        : { source: entry.skill.source }),
    }));
}

/**
 * Whether two tasks differ by "is this the group being written in": 0 when they agree, negative or
 * positive when one of them is. A task with no group is `null` on the wire, so it cannot rank first
 * by accident.
 */
function groupFirst(
  a: MenuTask,
  b: MenuTask,
  groupId: string | undefined,
): number {
  const near = (task: MenuTask) =>
    groupId !== undefined && task.conversationId === groupId ? 0 : 1;
  return near(a) - near(b);
}

export function buildMenu(input: {
  text: string;
  members: readonly MenuMember[];
  skills?: readonly MenuSkill[];
  files: readonly string[];
  /** The board, for `#`. */
  tasks: readonly MenuTask[];
  /** The group the composer is writing in: its tasks are the ones in reach, so they come first. */
  groupId?: string;
  dismissed: boolean;
}): MenuState | null {
  if (input.dismissed) return null;

  const candidates: Array<{
    kind: MenuState["kind"];
    query: string;
    start: number;
  }> = [];
  const mention = mentionAt(input.text);
  if (mention !== null) candidates.push({ kind: "at", ...mention });
  const hash = hashAt(input.text);
  if (hash !== null) candidates.push({ kind: "hash", ...hash });
  const slash = slashAt(input.text);
  if (slash !== null) candidates.push({ kind: "slash", ...slash });
  if (candidates.length === 0) return null;

  // In spaceless CJK (e.g. `@Ada，/deploy` or `/deploy，@Ada`), pick the trigger closest to the caret.
  const active = candidates.reduce((best, current) =>
    current.start > best.start ? current : best,
  );

  if (active.kind === "at") {
    const query = active.query.toLowerCase();
    // Members first: in a group, "who am I talking to" is the question the composer answers, and
    // a file list above the people would bury it.
    const members: MenuItem[] = input.members
      .filter((member) => member.name.toLowerCase().includes(query))
      .sort((a, b) => fuzzyScore(query, b.name) - fuzzyScore(query, a.name))
      .slice(0, MAX_MEMBERS)
      .map((member) => ({
        kind: "member" as const,
        value: `@${member.name} `,
        label: member.name,
        hint: member.busy ? "busy" : "",
        memberId: member.id,
      }));
    const skills = scoreSkills(input.skills, query);
    const files: MenuItem[] = input.files
      .map((file) => ({ file, score: fuzzyScore(query, file) }))
      .filter((entry) => entry.score >= 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_FILES)
      .map((entry) => ({
        kind: "file" as const,
        value: `@${entry.file} `,
        label: entry.file,
      }));
    const items = [...members, ...skills, ...files];
    return items.length === 0
      ? null
      : { kind: "at", query: active.query, start: active.start, items };
  }

  if (active.kind === "slash") {
    const query = active.query.toLowerCase();
    const items = scoreSkills(input.skills, query);
    return items.length === 0
      ? null
      : { kind: "slash", query: active.query, start: active.start, items };
  }

  const query = active.query.toLowerCase();
  const byNumber = /^\d+$/.test(query);
  const items: MenuItem[] = input.tasks
    .filter(
      (task) =>
        // `#1` finishes the numbers that begin with it, and any other query the same fuzzy rule
        // that reads file paths applies to the title.
        (byNumber && String(task.number).startsWith(query)) ||
        fuzzyScore(query, task.title) >= 0,
    )
    // This group's tasks, then everything else, each newest first: the number is what a person
    // types when they already know it, and the title is what they type when they do not.
    .sort(
      (a, b) => groupFirst(a, b, input.groupId) || b.updatedAt - a.updatedAt,
    )
    .slice(0, MAX_TASKS)
    .map((task) => ({
      kind: "task" as const,
      // A trailing space, as with `@name `: the pick is a whole reference, not a prefix.
      value: `#${task.number} `,
      label: task.title,
      number: task.number,
      status: task.status,
    }));
  return items.length === 0
    ? null
    : { kind: "hash", query: active.query, start: active.start, items };
}

/** Replace the completed range with the pick. */
export function applyItem(
  text: string,
  menu: MenuState,
  item: MenuItem,
): { text: string } {
  return { text: `${text.slice(0, menu.start)}${item.value}` };
}
