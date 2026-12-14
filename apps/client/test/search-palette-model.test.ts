import type {
  AgentView,
  ArtifactView,
  BoardTaskView,
  ConversationSummary,
  SearchHit,
} from "@eta/client-contracts";
import type {
  PaletteAction,
  PaletteData,
} from "../src/navigation/search/model";
import { expect, test } from "nsh/test";
import {
  jumpSection,
  matchRank,
  moveSelection,
  paletteSections,
  readPrefix,
  rowsOf,
} from "../src/navigation/search/model";

const group = (
  id: string,
  name: string,
  over: Partial<ConversationSummary> = {},
) =>
  ({
    id,
    name,
    kind: "group",
    archived: false,
    participants: [],
    updatedAt: 1,
    lastMessageAt: 1,
    ...over,
  }) as unknown as ConversationSummary;

const task = (number: number, title: string, updatedAt = number) =>
  ({
    id: `t${number}`,
    number,
    title,
    status: "todo",
    conversationId: null,
    updatedAt,
  }) as unknown as BoardTaskView;

const hit = (id: string): SearchHit => ({
  conversationId: "g1",
  messageId: id,
  seq: 1,
  author: "user",
  createdAt: 1,
  archived: false,
  snippet: { text: id, before: false, after: false },
});

const actions: PaletteAction[] = [
  { id: "new-task", title: "New task", words: "" },
  { id: "new-group", title: "New group", words: "" },
  { id: "switch-host", title: "Switch host…", words: "" },
  { id: "settings", title: "Open Settings", words: "" },
];

const data = (over: Partial<PaletteData> = {}): PaletteData => ({
  groups: [],
  tasks: [],
  archivedTasks: [],
  agents: [],
  artifacts: [],
  actions,
  recent: [],
  hits: [],
  moreHits: false,
  searchingMessages: false,
  ...over,
});

const keys = (sections: ReturnType<typeof paletteSections>) =>
  sections.map((section) => section.key);

test("#, @ and > at the start narrow the palette to tasks, agents and actions", () => {
  expect(readPrefix("#12")).toEqual({ scope: "tasks", query: "12" });
  expect(readPrefix("@ ada")).toEqual({ scope: "agents", query: "ada" });
  expect(readPrefix(">new")).toEqual({ scope: "actions", query: "new" });
  expect(readPrefix("release #12")).toEqual({ query: "release #12" });
});

test("a name the query is ranks over one it starts, a word it starts, and one it is inside", () => {
  expect(matchRank("Release", "release")).toBe(0);
  expect(matchRank("Release notes", "rel")).toBe(1);
  expect(matchRank("Weekly release", "rel")).toBe(2);
  expect(matchRank("Prerelease", "rel")).toBe(3);
  expect(matchRank("Weekly", "rel")).toBe(undefined);
});

test("a task whose number is the query comes first, before the groups", () => {
  const sections = paletteSections(
    data({
      groups: [group("g5", "Room 5")],
      tasks: [task(15, "Fifteen"), task(5, "Rollback")],
    }),
    "all",
    "5",
  );
  expect(keys(sections)).toEqual(["tasks", "groups"]);
  expect(sections[0]!.items.map((item) => item.id)).toEqual([
    "task:t5",
    "task:t15",
  ]);
});

test("each kind shows its first few, with how many there are, and one kind shows them all", () => {
  const groups = Array.from({ length: 5 }, (_, i) =>
    group(`g${i}`, `Release ${i}`),
  );
  const all = paletteSections(data({ groups }), "all", "release");
  expect(all[0]!.items.length).toBe(3);
  expect(all[0]!.count).toBe(5);
  const tasks = Array.from({ length: 6 }, (_, i) => task(i + 1, "Ship it"));
  const scoped = paletteSections(data({ tasks }), "tasks", "ship");
  expect(scoped[0]!.items.length).toBe(6);
});

test("four messages show, then a row that opens all of them", () => {
  const hits = Array.from({ length: 6 }, (_, i) => hit(`m${i}`));
  const [messages] = paletteSections(
    data({ hits, moreHits: true }),
    "all",
    "rollback",
  );
  expect(messages!.key).toBe("messages");
  expect(messages!.items.map((item) => item.kind)).toEqual([
    "message",
    "message",
    "message",
    "message",
    "all-messages",
  ]);
  expect(messages!.count).toBe(6);
  expect(messages!.more).toBe(true);
  const only = paletteSections(data({ hits }), "messages", "rollback");
  expect(only[0]!.items.length).toBe(6);
});

test("the empty input lists the places opened last, then three actions", () => {
  const sections = paletteSections(
    data({
      groups: [group("g1", "One"), group("g2", "Two", { archived: true })],
      tasks: [task(3, "Three")],
      recent: [
        { kind: "group", id: "g1", at: 1 },
        { kind: "task", id: "t3", at: 3 },
        { kind: "group", id: "g2", at: 2 },
      ],
    }),
    "all",
    "",
  );
  expect(keys(sections)).toEqual(["recent", "actions"]);
  expect(sections[0]!.items.map((item) => item.id)).toEqual([
    "task:t3",
    "group:g1",
  ]);
  expect(sections[1]!.items.length).toBe(3);
});

test("a query nothing matches offers a new task named after it, once the messages are in", () => {
  expect(
    keys(paletteSections(data({ searchingMessages: true }), "all", "xyzzy")),
  ).toEqual(["messages"]);
  const sections = paletteSections(data(), "all", "xyzzy");
  expect(keys(sections)).toEqual(["try"]);
  expect(sections[0]!.items[0]).toEqual({
    kind: "create-task",
    id: "create-task",
    title: "xyzzy",
  });
});

test("tasks alone list the archived ones too, in their own section", () => {
  const sections = paletteSections(
    data({ tasks: [task(1, "Weekly")], archivedTasks: [task(9, "Weekly v5")] }),
    "tasks",
    "weekly",
  );
  expect(keys(sections)).toEqual(["tasks", "archived-tasks"]);
});

test("the arrows wrap around the rows, and Tab goes to the next section's first row", () => {
  const sections = paletteSections(
    data({
      groups: [group("g1", "Ship"), group("g2", "Shipping")],
      agents: [{ id: "a1", name: "Shipper" } as AgentView],
      artifacts: [
        { id: "x1", title: "Ship notes", updatedAt: 1 } as ArtifactView,
      ],
    }),
    "all",
    "ship",
  );
  const rows = rowsOf(sections);
  expect(rows.map((item) => item.id)).toEqual([
    "group:g1",
    "group:g2",
    "agent:a1",
    "artifact:x1",
  ]);
  expect(moveSelection(rows, "artifact:x1", 1)).toBe("group:g1");
  expect(moveSelection(rows, "group:g1", -1)).toBe("artifact:x1");
  expect(moveSelection(rows, undefined, 1)).toBe("group:g1");
  expect(jumpSection(sections, "group:g2", 1)).toBe("agent:a1");
  expect(jumpSection(sections, "group:g1", -1)).toBe("artifact:x1");
});
