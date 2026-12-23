import type { Item, ItemKind } from "../../src/ext/pending/kinds/types";
import { describe, expect, it } from "vitest";
import { proposalKind } from "../../src/ext/pending/kinds/proposal";
import { questionKind } from "../../src/ext/pending/kinds/question";
import { routineDraftKind } from "../../src/ext/pending/kinds/routine-draft";
import { routineFailureKind } from "../../src/ext/pending/kinds/routine-failure";
import { taskKind } from "../../src/ext/pending/kinds/task";
import { taskDraftKind } from "../../src/ext/pending/kinds/task-draft";
import { pendingCount, pendingQueue } from "../../src/ext/pending/queue";
import { env, NOTHING, sections } from "./kinds-env";

const agents = { list: [{ id: "a1", name: "Ada" }] };
const conversations = {
  list: [{ id: "c1", name: "Launch room", participants: [] }],
};

const draftRow = (id: string, data: object = {}, at = 10) => ({
  id,
  conversationId: "c1",
  agentId: "a1",
  kind: "task_draft",
  author: "agent",
  createdAt: at,
  updatedAt: 9_999,
  data: {
    title: "Fix login",
    description: "Make sign in work.\nAccept: a user can sign in.",
    workspace: "worktree",
    ...data,
  },
});

const routineRow = (id: string, data: object = {}, at = 20) => ({
  id,
  conversationId: "c1",
  agentId: "a1",
  kind: "routine_draft",
  createdAt: at,
  updatedAt: 9_999,
  data: {
    name: "Morning digest",
    brief: "Summarise the news.",
    scheduleText: "every day at 09:30",
    timezone: "UTC",
    ...data,
  },
});

const operation = (id: string, extra: object = {}, at = 30) => ({
  id,
  kind: "create_group",
  actorAgentId: "a1",
  requiresApproval: true,
  status: "pending",
  payload: {
    originConversationId: "c1",
    name: "Launch",
    memberIds: ["a1"],
    stewardId: "a1",
    projectName: "eta",
    path: "/srv/eta",
  },
  result: null,
  error: null,
  createdAt: at,
  updatedAt: 9_999,
  ...extra,
});

const routine = (id: string, unseenFailures: number, finishedAt = 40) => ({
  id,
  name: "Nightly check",
  unseenFailures,
  unseenReports: 3,
  updatedAt: 9_999,
  runs: [{ id: "r1", status: "failed", startedAt: 35, finishedAt }],
});

const full = () =>
  sections({
    agents,
    conversations,
    inbox: {
      list: [
        { id: "q1", status: "pending", createdAt: 25, updatedAt: 1 },
        { id: "q2", status: "answered", createdAt: 1, updatedAt: 1 },
      ],
    },
    tasks: {
      list: [
        {
          id: "t1",
          number: 1,
          title: "Review me",
          status: "in_review",
          updatedAt: 15,
        },
        {
          id: "t2",
          number: 2,
          title: "Going",
          status: "in_progress",
          updatedAt: 1,
        },
        {
          id: "t3",
          number: 3,
          title: "Put away",
          status: "blocked",
          updatedAt: 1,
          archivedAt: 2,
        },
      ],
      drafts: [draftRow("d1"), draftRow("d2", { discarded: true })],
    },
    captain: {
      operations: [
        operation("p1"),
        operation("p2", { status: "applied" }),
        operation("p3", { requiresApproval: false }),
      ],
    },
    routines: {
      list: [routine("f1", 1), routine("f2", 0)],
      drafts: [routineRow("rd1"), routineRow("rd2", { discarded: true })],
    },
  });

describe("the one queue", () => {
  it("lists every kind of waiting thing, oldest waiting first", () => {
    expect(pendingQueue(full()).map((entry) => entry.key)).toEqual([
      "task-draft:d1",
      "task:t1",
      "routine-draft:rd1",
      "question:q1",
      "proposal:p1",
      "routine-failure:f1",
    ]);
  });

  it("counts exactly what it lists", () => {
    expect(pendingCount(full())).toBe(6);
  });

  it("is empty before anything came, and on a host without the newer sections", () => {
    expect(pendingQueue(sections({}))).toEqual([]);
    expect(
      pendingQueue(sections({ tasks: { list: [] }, routines: { list: [] } })),
    ).toEqual([]);
  });
});

function open(kind: ItemKind, id: string, lacking: string[] = []) {
  const world = env(full(), { lacking });
  return { ...world, item: kind.open(id, world.env, "pending") };
}

const card = (item: Item) => item.card()!;
const said = (item: Item) =>
  card(item)
    .blocks.map((block) => block.text)
    .join("\n");
const keys = (item: Item) => card(item).rows.map((row) => row.key);
const run = (item: Item, key: string) =>
  card(item)
    .rows.find((row) => row.key === key)!
    .run(NOTHING);

describe.each([
  {
    name: "a task draft",
    kind: taskDraftKind,
    id: "d1",
    shows: [
      "Ada",
      "Launch room",
      "Make sign in work.",
      "Accept: a user can sign in.",
    ],
    title: "Fix login",
    confirm: ["tasks.confirmDraft", { conversationId: "c1", messageId: "d1" }],
    discard: ["tasks.discardDraft", { conversationId: "c1", messageId: "d1" }],
    ops: ["tasks.confirmDraft", "tasks.discardDraft"],
  },
  {
    name: "an automation draft",
    kind: routineDraftKind,
    id: "rd1",
    shows: [
      "Ada",
      "Launch room",
      "Summarise the news.",
      "every day at 09:30",
      "UTC",
    ],
    title: "Morning digest",
    confirm: [
      "routines.confirmDraft",
      { conversationId: "c1", messageId: "rd1" },
    ],
    discard: [
      "routines.discardDraft",
      { conversationId: "c1", messageId: "rd1" },
    ],
    ops: ["routines.confirmDraft", "routines.discardDraft"],
  },
  {
    name: "a Captain proposal",
    kind: proposalKind,
    id: "p1",
    shows: ["Ada", "Launch room", "/srv/eta"],
    title: "Launch",
    confirm: [
      "captain.decideOperation",
      { operationId: "p1", decision: "approve" },
    ],
    discard: [
      "captain.decideOperation",
      { operationId: "p1", decision: "reject" },
    ],
    ops: ["captain.decideOperation"],
  },
])("$name", ({ kind, id, shows, title, confirm, discard, ops }) => {
  it("says who proposed it, where, and what it would make", () => {
    const { item } = open(kind, id);
    expect(card(item).title.name).toContain(title);
    for (const text of shows) expect(said(item)).toContain(text);
    expect(card(item).conversationId).toBe("c1");
  });

  it("is confirmed with y as it stands", () => {
    const { item, sent } = open(kind, id);
    const row = card(item).rows.find((one) => one.hotkey?.key === "y")!;
    row.run(NOTHING);
    expect(sent.map((call) => [call.op, call.args])).toEqual([confirm]);
    expect(sent[0]!.options.leaves).toBe(true);
  });

  it("is discarded only after a second yes, since the host cannot give it back", () => {
    const { item, sent } = open(kind, id);
    card(item)
      .rows.find((one) => one.hotkey?.key === "n")!
      .run(NOTHING);
    expect(sent).toEqual([]);
    expect(said(item)).toContain("cannot be undone");
    expect(card(item).step).not.toBe("");
    card(item)
      .rows.find((one) => one.hotkey?.key === "y")!
      .run(NOTHING);
    expect(sent.map((call) => [call.op, call.args])).toEqual([discard]);
    expect(sent[0]!.options.leaves).toBe(true);
  });

  it("goes back from the second question without sending", () => {
    const { item, sent } = open(kind, id);
    run(item, "discard");
    expect(item.back()).toBe(true);
    expect(card(item).step).toBe("");
    expect(item.back()).toBe(false);
    expect(sent).toEqual([]);
  });

  it.each(ops)(
    "offers no action on a host without %s, and says to upgrade",
    (op) => {
      const { item } = open(kind, id, [op]);
      expect(card(item).rows).toEqual([]);
      expect(said(item)).toContain(op);
      expect(said(item)).toMatch(/upgrade/i);
    },
  );
});

describe("a task draft's own headings", () => {
  const composed = [
    "## Goal",
    "Sign in by text message",
    "## Decided",
    "## Goal of the author",
    "## Acceptance criteria",
    "Four tests pass",
    "Source: conversation “Launch room”, message 3.",
  ].join("\n\n");

  const shown = (description: string, locale: "en" | "zh") => {
    const state = sections({
      agents,
      conversations,
      tasks: { drafts: [draftRow("d1", { description })] },
    });
    const item = taskDraftKind.open(
      "d1",
      env(state, { locale }).env,
      "pending",
    );
    return card(item)
      .blocks.flatMap((block) => [block.heading, block.text])
      .filter((part) => part !== undefined && part !== "")
      .join("\n");
  };

  it("are read in the interface language, the author's left as written", () => {
    const zh = shown(composed, "zh");
    expect(zh).toContain("目标\nSign in by text message");
    expect(zh).toContain("已定\n## Goal of the author");
    expect(zh).toContain("验收标准\nFour tests pass\n\nSource:");
    expect(zh).not.toContain("## Decided");
    expect(zh).not.toContain("## Acceptance");
    const en = shown(composed, "en");
    expect(en).toContain("Goal\nSign in by text message");
    expect(en).toContain("Acceptance criteria\nFour tests pass");
  });

  it("keeps a heading over a section nobody filled", () => {
    const empty =
      "## Goal\n\ng\n\n## Decided\n\n\n\n## Acceptance criteria\n\nok";
    expect(shown(empty, "zh")).toContain("已定\n验收标准");
  });

  it.each([
    "## Goal\n\nmy own notes",
    "Intro\n\n## Goal\n\na\n\n## Decided\n\nb\n\n## Acceptance criteria\n\nc",
  ])("leaves a description written by hand as it is", (description) => {
    expect(shown(description, "zh")).toContain(description);
  });
});

describe("a task draft in detail", () => {
  it("says who will work on it and whether it starts at once", () => {
    const now = open(taskDraftKind, "d1");
    expect(said(now.item)).toContain("Assigned to Ada");
    expect(said(now.item)).toContain("starts at once");
    expect(said(now.item)).toContain("http://host.example");
    now.set(
      sections({
        agents: { list: [...agents.list, { id: "a2", name: "Bola" }] },
        conversations,
        tasks: {
          drafts: [draftRow("d1", { status: "backlog", assignee: "a2" })],
        },
      }),
    );
    expect(said(now.item)).toContain("Assigned to Bola");
    expect(said(now.item)).toContain("backlog");
  });

  it.each([
    [
      { kind: "task_card" },
      {
        event: "task_draft_decided",
        draftId: "d1",
        outcome: "created",
        decidedBy: "user",
      },
      "Confirmed elsewhere",
    ],
    [
      { kind: "task_card" },
      {
        event: "task_draft_decided",
        draftId: "d1",
        outcome: "created",
        decidedBy: "timeout",
      },
      "waited too long",
    ],
    [
      { kind: "task_draft", data: { discarded: true } },
      undefined,
      "Discarded elsewhere",
    ],
    [
      { kind: "task_draft", data: { discarded: true, autoHandled: "timeout" } },
      undefined,
      "waited too long",
    ],
  ])(
    "says what became of it when it leaves the queue (%#)",
    (row, decided, expected) => {
      const world = open(taskDraftKind, "d1");
      world.item.card();
      world.set(
        sections({
          tasks: { drafts: [] },
          "conversations.c1": {
            timeline: {
              messages: [
                { id: "d1", data: {}, ...row },
                ...(decided === undefined
                  ? []
                  : [{ id: "s1", kind: "system", data: decided }]),
              ],
              held: [],
            },
          },
        }),
      );
      expect(world.item.waiting()).toBe(false);
      expect(world.item.gone()).toContain(expected);
      expect(card(world.item).title.name).toContain("Fix login");
    },
  );

  it("does not guess before the conversation says", () => {
    const world = open(taskDraftKind, "d1");
    world.item.card();
    world.set(sections({ tasks: { drafts: [] } }));
    expect(world.item.gone()).toBeUndefined();
  });
});

describe("a proposal in detail", () => {
  it("names Captain's own conversation, which the panel does not list", () => {
    const world = env(
      sections({
        agents: { list: [{ id: "a1", name: "Ada", systemRole: "captain" }] },
        conversations: {
          list: [
            {
              id: "c1",
              name: "Captain room",
              kind: "dm",
              participants: [{ agentId: "a1" }],
            },
          ],
        },
        captain: { operations: [operation("p1")] },
      }),
    );
    const item = proposalKind.open("p1", world.env, "pending");
    expect(said(item)).toContain("Ada · Captain room");
  });

  it("reports a confirmed proposal the host could not carry out", () => {
    const { item, sent, noticed } = open(proposalKind, "p1");
    run(item, "confirm");
    sent[0]!.options.onLanded!({
      operation: { status: "failed", error: "a group of that name exists" },
    });
    expect(noticed).toEqual([
      {
        text: expect.stringContaining("a group of that name exists"),
        tone: "error",
      },
    ]);
  });

  it.each([
    ["applied", "Confirmed elsewhere"],
    ["rejected", "Discarded elsewhere"],
  ])("says it was settled elsewhere (%s)", (status, expected) => {
    const world = open(proposalKind, "p1");
    world.item.card();
    world.set(
      sections({ captain: { operations: [operation("p1", { status })] } }),
    );
    expect(world.item.waiting()).toBe(false);
    expect(world.item.gone()).toContain(expected);
  });
});

describe("a failed automation", () => {
  it("names it and is marked seen, with nothing to confirm or discard", () => {
    const { item, sent } = open(routineFailureKind, "f1");
    expect(card(item).title.name).toContain("Nightly check");
    expect(keys(item)).toEqual(["seen"]);
    expect(card(item).rows[0]!.hotkey).toBeUndefined();
    run(item, "seen");
    expect(sent.map((call) => [call.op, call.args])).toEqual([
      ["routines.seen", { routineId: "f1" }],
    ]);
  });

  it("says which conversation it belongs to, and can go there", () => {
    const world = open(routineFailureKind, "f1");
    world.set(
      sections({
        conversations,
        routines: {
          list: [{ ...routine("f1", 1), conversationId: "c1" }],
        },
      }),
    );
    expect(said(world.item)).toContain("Launch room");
    expect(card(world.item).conversationId).toBe("c1");
  });

  it("says why the run failed once the host tells", () => {
    const world = open(routineFailureKind, "f1");
    world.set(
      sections({
        routines: { list: [routine("f1", 1)] },
        "routines.f1": {
          runs: [{ id: "r1", error: "The run ended without calling report." }],
        },
      }),
    );
    expect(said(world.item)).toContain("without calling report");
  });

  it("offers no action on a host without routines.seen", () => {
    const { item } = open(routineFailureKind, "f1", ["routines.seen"]);
    expect(card(item).rows).toEqual([]);
    expect(said(item)).toMatch(/upgrade/i);
  });

  it("says it was seen elsewhere", () => {
    const world = open(routineFailureKind, "f1");
    world.item.card();
    world.set(sections({ routines: { list: [routine("f1", 0)] } }));
    expect(world.item.waiting()).toBe(false);
    expect(world.item.gone()).toContain("seen elsewhere");
  });
});

describe("a question", () => {
  const asked = (extra: object = {}) =>
    sections({
      agents,
      conversations,
      inbox: {
        list: [
          {
            id: "q1",
            sessionId: "s",
            questionId: "call-1",
            agentId: "a1",
            conversationId: "c1",
            prompt: "Which colour?",
            context: "Use a CSS name.",
            options: ["red", "blue"],
            multi: false,
            status: "pending",
            createdAt: 1,
            ...extra,
          },
        ],
      },
    });
  const ask = (extra: object = {}, options: { locale?: "en" | "zh" } = {}) => {
    const world = env(asked(extra), options);
    return { ...world, item: questionKind.open("q1", world.env, "pending") };
  };

  it("shows why the agent asked", () => {
    expect(said(ask().item)).toContain("Use a CSS name.");
  });

  it("takes a typed answer beside its options", () => {
    const { item, sent } = ask();
    expect(keys(item)).toEqual([
      "option:0",
      "option:1",
      "text:freeform",
      "decline",
    ]);
    card(item)
      .rows.find((row) => row.input === "freeform")!
      .run({ checked: new Set(), text: "  teal  " });
    expect(sent[0]!.args).toEqual({
      id: "q1",
      response: { kind: "freeform", text: "teal" },
    });
  });

  it("keeps the ticked options of a multiple choice beside what is typed", () => {
    const { item, sent } = ask({ multi: true });
    card(item)
      .rows.find((row) => row.input === "freeform")!
      .run({ checked: new Set([1]), text: "and teal" });
    expect(sent[0]!.args).toEqual({
      id: "q1",
      response: {
        kind: "selection",
        selections: ["blue"],
        comment: "and teal",
      },
    });
  });

  it("takes no typed answer for an approval, which only allows or denies", () => {
    const { item } = ask({
      questionId: "approval:call-1",
      options: ["allow", "deny"],
    });
    expect(keys(item)).toEqual(["option:0", "option:1", "decline"]);
  });

  it.each([
    ["en", 0, "Approved: edit"],
    ["en", 1, "Denied: edit"],
    ["zh", 0, "已批准：edit"],
  ] as const)(
    "says what an approval decided (%s, row %i)",
    (locale, row, receipt) => {
      const { item, sent } = ask(
        {
          questionId: "approval:call-1",
          prompt: "Approve running edit?",
          options: ["allow", "deny"],
        },
        { locale },
      );
      card(item).rows[row]!.run({ checked: new Set(), text: "" });
      expect(sent[0]!.options.receipt?.(undefined)).toBe(receipt);
    },
  );

  it("counts a question declined elsewhere as answered", () => {
    const world = ask();
    world.item.card();
    world.set(asked({ status: "canceled", answer: { kind: "none" } }));
    expect(world.item.gone()).toContain("Already answered elsewhere");
  });

  it.each([
    ["answered", "Already answered elsewhere"],
    ["expired", "expired"],
    ["canceled", "stopped waiting"],
  ])("says what became of it (%s)", (status, expected) => {
    const world = ask();
    world.item.card();
    world.set(asked({ status }));
    expect(world.item.waiting()).toBe(false);
    expect(world.item.gone()).toContain(expected);
  });
});

describe("a task's run", () => {
  const state = (runStatus: string) =>
    sections({
      agents,
      tasks: {
        list: [
          {
            id: "t1",
            number: 1,
            title: "Build",
            status: "in_review",
            runStatus,
            createdBy: { kind: "agent", agentId: "a1" },
            updatedAt: 1,
          },
        ],
      },
      "tasks.t1": {
        task: {
          description: "",
          runs: [
            { id: "old", agentId: null, status: "completed" },
            { id: "check", agentId: "a2", status: "running" },
            { id: "now", agentId: null, status: runStatus },
          ],
        },
        activity: [],
      },
    });
  const opened = (runStatus: string, lacking: string[] = []) => {
    const world = env(state(runStatus), { lacking });
    return { ...world, item: taskKind.open("t1", world.env, "pending") };
  };

  it("is interrupted as the executor's run, not a reviewer's going before it", () => {
    const { item, sent } = opened("running");
    run(item, "interrupt");
    expect(sent.map((call) => [call.op, call.args])).toEqual([
      ["tasks.interrupt", { taskId: "t1", runId: "now" }],
    ]);
  });

  it("is run again once it ended", () => {
    const { item, sent } = opened("failed");
    run(item, "rerun");
    expect(sent.map((call) => [call.op, call.args])).toEqual([
      ["tasks.rerun", { taskId: "t1" }],
    ]);
    expect(sent[0]!.options.leaves).toBe(true);
  });

  it.each([
    ["running", "interrupt", "tasks.interrupt"],
    ["failed", "rerun", "tasks.rerun"],
  ])(
    "offers no %s action on a host without it, and keeps the others",
    (runStatus, key, op) => {
      const { item } = opened(runStatus, [op]);
      expect(keys(item)).not.toContain(key);
      expect(keys(item)).toContain("accept");
      expect(said(item)).toContain(op);
    },
  );
});

describe("words written beside an option", () => {
  const asked = (multi: boolean) => {
    const made = env(
      sections({
        agents,
        conversations,
        inbox: {
          list: [
            {
              id: "q1",
              sessionId: "s1",
              questionId: "call-1",
              agentId: "a1",
              conversationId: "c1",
              prompt: "Keep the logs?",
              options: ["Yes", "No"],
              multi,
              status: "pending",
              createdAt: 1,
            },
          ],
        },
      }),
    );
    const item = questionKind.open("q1", made.env, "pending");
    return { ...made, rows: item.card()!.rows };
  };
  const responses = (sent: { args: unknown }[]) =>
    sent.map((call) => (call.args as { response: unknown }).response);

  it.each([
    [false, [], ["Yes"]],
    [true, [1], ["No"]],
  ])("go with it (multi %s)", (multi, checked, selections) => {
    const { rows, sent } = asked(multi);
    rows[0]!.run({ checked: new Set(checked), text: " only on staging " });
    expect(responses(sent)).toEqual([
      { kind: "selection", selections, comment: "only on staging" },
    ]);
  });

  it("are the answer when nothing is ticked", () => {
    const { rows, sent } = asked(true);
    rows[0]!.run({ checked: new Set(), text: "neither" });
    expect(responses(sent)).toEqual([{ kind: "freeform", text: "neither" }]);
  });
});
