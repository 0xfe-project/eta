import type {
  CaptainOperationView,
  MessageView,
  RoutineSummary,
  TimelineSection,
} from "@eta/client-contracts";
import type { PendingWorld } from "./world";
import { describe, expect, it } from "vitest";
import { call, say } from "../../../eta/test/support/models";
import { until } from "../support/temp";
import { testConfig } from "../ui-support/config";
import { KEYS, plain, realDelay } from "../ui-support/render";
import {
  askedFor,
  PENDING_KEYS,
  pendingWorld,
  screenShows,
  tabBar,
} from "./world";

const LONG = Array.from({ length: 20 }, (_, i) => `Step ${i + 1}`).join("\n");
const SIZES = [
  { columns: 80, rows: 24 },
  { columns: 40, rows: 10 },
];

async function decisionWorld() {
  const w = await pendingWorld({
    captain: true,
    routines: { timer: false },
  });
  const captain = w.host.product.captain;
  await captain.setModel("fake:fake-model");
  for (const target of ["captain", "routines"]) w.raw.subscribe(target);
  const { agent, group } = await w.room("Ada", "Ada room");
  w.raw.subscribe(`conversations.${group.id}`);
  const rows = () =>
    (
      w.raw.store.getState().targets[`conversations.${group.id}`]?.sections
        .timeline as TimelineSection | undefined
    )?.messages ?? [];
  const listOf = <T,>(target: string, section = "list") =>
    (w.raw.store.getState().targets[target]?.sections[section] as
      | T[]
      | undefined) ?? [];
  const drafts = () => listOf<MessageView>("tasks", "drafts");
  const routineDrafts = () => listOf<MessageView>("routines", "drafts");
  const operations = () =>
    listOf<CaptainOperationView>("captain", "operations");
  const routines = () => listOf<RoutineSummary>("routines");

  const propose = async (
    agentName: string,
    conversationId: string,
    tool: ReturnType<typeof call>,
    arrived: () => boolean,
  ) => {
    w.behaviours.set(agentName, (request) =>
      request.lastRole === "toolResult" ? say("Proposed.") : tool,
    );
    await w.send(conversationId, "propose it");
    await until(arrived, 20_000, "the proposal");
    w.behaviours.set(agentName, () => say("ok"));
  };

  const taskDraft = async (title: string, goal = "Make it work") => {
    await propose(
      "Ada",
      group.id,
      call("draft_task", { title, goal, acceptance: "It works" }),
      () => drafts().some((row) => row.data.title === title),
    );
    return drafts().find((row) => row.data.title === title)!;
  };

  const routineDraft = async (name: string) => {
    await propose(
      "Ada",
      group.id,
      call("draft_routine", {
        name,
        brief: "Summarise the news.",
        schedule: { kind: "daily", time: "09:30" },
        timezone: "UTC",
      }),
      () => routineDrafts().some((row) => row.data.name === name),
    );
    return routineDrafts().find((row) => row.data.name === name)!;
  };

  const groupProposal = async (name: string) => {
    const { conversationId } = await captain.direct();
    const project = await w.project();
    await propose(
      "Captain",
      conversationId,
      call("propose_group", {
        name,
        projectId: project.id,
        memberIds: [agent.id],
        stewardId: agent.id,
      }),
      () => operations().some((op) => op.payload.name === name),
    );
    return operations().find((op) => op.payload.name === name)!;
  };

  const failedRoutine = async (name: string) => {
    const { routine } = await w.ask<{ routine: RoutineSummary }>(
      "routines",
      "create",
      {
        name,
        brief: "Check.",
        schedule: { kind: "daily", time: "09:30" },
        timezone: "UTC",
      },
    );
    await w.ask("routines", "run", { routineId: routine.id });
    await until(
      () =>
        (routines().find((one) => one.id === routine.id)?.unseenFailures ?? 0) >
        0,
      30_000,
      "the failed run",
    );
    return routine;
  };

  const review = async (
    size?: { columns: number; rows: number },
    locale: "en" | "zh" = "en",
  ) => {
    const r = await w.show(undefined, {
      ...size,
      config: testConfig({ locale }),
    });
    await screenShows(r, () => /(?:Pending|待处理) [1-9]/.test(tabBar(r)));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, (screen) => /Review ·|批阅 ·/.test(screen));
    return r;
  };

  return {
    ...w,
    ada: agent,
    group,
    rows,
    drafts,
    routineDrafts,
    operations,
    routines,
    taskDraft,
    routineDraft,
    groupProposal,
    failedRoutine,
    review,
  };
}

type World = Awaited<ReturnType<typeof decisionWorld>>;
const titles = (w: PendingWorld) => w.tasks().map((task) => task.title);

describe("a task draft in review", () => {
  it("is made by the host when confirmed with y", async () => {
    const w = await decisionWorld();
    await w.taskDraft("Fix login", "Let people sign in");
    const r = await w.review();
    for (const text of [
      "Task draft: Fix login",
      "Ada · Ada room",
      "Let people sign in",
      "Assigned to Ada",
      "y confirm",
      "n discard",
    ])
      await screenShows(r, text);
    await r.press("y");
    await until(() => titles(w).includes("Fix login"), 20_000, "the task");
    await screenShows(r, "All caught up");
    expect(askedFor(w.wire, "tasks.confirmDraft")).toHaveLength(1);
  });

  it("is not made when discarded, which asks first", async () => {
    const w = await decisionWorld();
    const draft = await w.taskDraft("Drop me");
    const r = await w.review();
    await screenShows(r, "Drop me");
    await screenShows(r, "y confirm · n discard");
    await r.press("n");
    await screenShows(r, "cannot be undone");
    expect(plain(r)).toContain("y discard · n keep");
    expect(plain(r)).not.toContain("y confirm");
    expect(askedFor(w.wire, "tasks.discardDraft")).toEqual([]);
    await r.press(KEYS.enter);
    await screenShows(r, (screen) => !screen.includes("cannot be undone"));
    expect(askedFor(w.wire, "tasks.discardDraft")).toEqual([]);
    await r.press("n");
    await r.press("y");
    await until(
      () =>
        w.rows().find((row) => row.id === draft.id)?.data.discarded === true,
      20_000,
      "the discard",
    );
    await screenShows(r, "All caught up");
    expect(titles(w)).not.toContain("Drop me");
  });

  it("asks the second time with Keep selected, wherever the cursor was", async () => {
    const w = await decisionWorld();
    await w.taskDraft("Keep me");
    const r = await w.review();
    await screenShows(r, "Keep me");
    await r.press(KEYS.down);
    await r.press(KEYS.enter);
    await screenShows(r, "cannot be undone");
    await r.press(KEYS.enter);
    await screenShows(r, (screen) => !screen.includes("cannot be undone"));
    expect(askedFor(w.wire, "tasks.discardDraft")).toEqual([]);
    expect(plain(r)).toContain("Keep me");
  });

  it("closes saying so when it is confirmed elsewhere, and sends nothing", async () => {
    const w = await decisionWorld();
    const draft = await w.taskDraft("Elsewhere");
    const r = await w.review();
    await screenShows(r, "Elsewhere");
    await w.ask("tasks", "confirmDraft", {
      conversationId: w.group.id,
      messageId: draft.id,
    });
    await screenShows(r, "Confirmed elsewhere");
    await r.press(KEYS.enter);
    await screenShows(r, "Confirmed elsewhere · All caught up");
    expect(askedFor(w.wire, "tasks.confirmDraft")).toEqual([]);
  });

  it("stays with the host's refusal on screen", async () => {
    const w = await decisionWorld();
    await w.taskDraft("Refused");
    w.wire.holding.add("tasks.confirmDraft");
    const r = await w.review();
    await screenShows(r, "Refused");
    await r.press("y");
    await screenShows(r, "Sending…");
    for (const hint of ["y confirm", "n discard", "Enter choose", "Tab skip"])
      expect(plain(r)).not.toContain(hint);
    expect(plain(r)).toContain("Esc leave review");
    await r.press("y");
    expect(askedFor(w.wire, "tasks.confirmDraft")).toHaveLength(1);
    w.wire.held[0]!.fail("the host said no");
    await screenShows(r, "the host said no");
    expect(plain(r)).toContain("Refused");
  });

  it("takes Enter right after n as the n, not as Enter on the row", async () => {
    const w = await decisionWorld();
    await w.taskDraft("Say no");
    const r = await w.review();
    await screenShows(r, "Say no");
    await realDelay(700);
    await r.hasty("n");
    await r.hasty(KEYS.enter);
    await screenShows(r, "cannot be undone");
    await realDelay(400);
    expect(askedFor(w.wire, "tasks.confirmDraft")).toEqual([]);
    expect(askedFor(w.wire, "tasks.discardDraft")).toEqual([]);
  });

  it("is neither confirmed nor discarded by the word no and Enter", async () => {
    const w = await decisionWorld();
    await w.taskDraft("A word");
    const r = await w.review();
    await screenShows(r, "A word");
    await realDelay(700);
    await r.hasty("n");
    await r.hasty("o");
    await r.hasty(KEYS.enter);
    await realDelay(400);
    expect(askedFor(w.wire, "tasks.confirmDraft")).toEqual([]);
    expect(askedFor(w.wire, "tasks.discardDraft")).toEqual([]);
    expect(plain(r)).toContain("pause a moment");
  });

  it("is not confirmed by a y that starts a word", async () => {
    const w = await decisionWorld();
    await w.taskDraft("Only a word");
    const r = await w.review();
    await screenShows(r, "Only a word");
    await r.press("y");
    expect(plain(r)).toContain("y received");
    await r.hasty("e");
    await r.hasty("s");
    await realDelay(400);
    expect(askedFor(w.wire, "tasks.confirmDraft")).toEqual([]);
    expect(plain(r)).not.toContain("y received");
  });

  it("tells the refusal in the status line when its layer closed first", async () => {
    const w = await decisionWorld();
    await w.taskDraft("Closed first");
    w.wire.holding.add("tasks.confirmDraft");
    const r = await w.review();
    await screenShows(r, "Closed first");
    await r.press("y");
    await screenShows(r, "Sending…");
    await r.press(KEYS.escape);
    await screenShows(r, (screen) => !screen.includes("Review ·"));
    w.wire.held[0]!.fail("the link dropped");
    await screenShows(r, "the link dropped");
  });

  it.each(SIZES)(
    "keeps its actions on screen at $columns×$rows under a long description",
    async (size) => {
      const w = await decisionWorld();
      await w.taskDraft("Long one", LONG);
      const r = await w.review(size);
      await screenShows(r, "Discard");
      expect(plain(r)).toContain("Confirm");
      expect(plain(r)).toContain("y confirm");
      expect(plain(r)).not.toContain("Step 20");
      for (let page = 0; page < 60 && !plain(r).includes("Step 20"); page += 1)
        await r.press(PENDING_KEYS.pageDown);
      expect(plain(r)).toContain("Step 20");
      expect(plain(r)).toContain("Confirm");
      expect(plain(r)).toContain("Discard");
    },
    120_000,
  );

  it("reads in Chinese", async () => {
    const w = await decisionWorld();
    await w.taskDraft("登录");
    const r = await w.review(undefined, "zh");
    for (const text of [
      "任务草稿：登录",
      "指派给 Ada",
      "确认后立即开始",
      "丢弃",
      "y 确认",
    ])
      await screenShows(r, text);
  });

  it("offers nothing on a host without the op, and says to upgrade", async () => {
    const w = await decisionWorld();
    await w.taskDraft("Old host");
    w.wire.lacking.add("tasks.confirmDraft");
    const r = await w.review();
    await screenShows(r, "Upgrade the host");
    expect(plain(r)).not.toContain("y confirm");
    await r.press("y");
    expect(askedFor(w.wire, "tasks.confirmDraft")).toEqual([]);
  });
});

describe("an automation draft in review", () => {
  it("is made by the host when confirmed, and not when discarded", async () => {
    const w = await decisionWorld();
    await w.routineDraft("Morning digest");
    await w.routineDraft("Never this");
    const r = await w.review();
    for (const text of [
      "Automation draft: Morning digest",
      "every day at 09:30",
      "Summarise the news.",
    ])
      await screenShows(r, text);
    await r.press(KEYS.enter);
    await until(
      () => w.routines().some((one) => one.name === "Morning digest"),
      20_000,
      "the automation",
    );
    await screenShows(r, "Automation draft: Never this");
    await r.press("n");
    await r.press("y");
    await until(() => w.routineDrafts().length === 0, 20_000, "the discard");
    await screenShows(r, "All caught up");
    expect(w.routines().map((one) => one.name)).toEqual(["Morning digest"]);
  });
});

describe("a Captain proposal in review", () => {
  const made = (w: World) => w.conversations().map((one) => one.name);

  it("is carried out by the host when confirmed, and not when discarded", async () => {
    const w = await decisionWorld();
    const kept = await w.groupProposal("Launch crew");
    const r = await w.review();
    for (const text of ["New group: Launch crew", "Captain", "Members: Ada"])
      await screenShows(r, text);
    await r.press("y");
    await until(() => made(w).includes("Launch crew"), 20_000, "the group");
    await until(
      () =>
        w.operations().find((op) => op.id === kept.id)?.status === "applied",
      20_000,
      "the proposal",
    );
    await screenShows(r, "All caught up");

    const dropped = await w.groupProposal("Not this crew");
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "New group: Not this crew");
    await r.press("n");
    await r.press("y");
    await until(
      () =>
        w.operations().find((op) => op.id === dropped.id)?.status ===
        "rejected",
      20_000,
      "the rejection",
    );
    expect(made(w)).not.toContain("Not this crew");
  }, 120_000);
});

describe("a failed automation in review", () => {
  it("goes once it is marked as seen", async () => {
    const w = await decisionWorld();
    const routine = await w.failedRoutine("Nightly check");
    const r = await w.review();
    await screenShows(r, "Automation failed: Nightly check");
    await screenShows(r, "without calling report");
    await r.press(KEYS.enter);
    await until(
      () =>
        w.routines().find((one) => one.id === routine.id)?.unseenFailures === 0,
      20_000,
      "seen",
    );
    await screenShows(r, "All caught up");
  }, 120_000);
});

describe("the keys a multiple choice names", () => {
  it("offers ticking only while the cursor is on a choice", async () => {
    const w = await decisionWorld();
    await w.askIn("Ada", w.group.id, "Which ones?", {
      choices: ["red", "blue"],
      multi: true,
    });
    const r = await w.review();
    await screenShows(r, "Space check");
    await r.press(KEYS.down);
    await r.press(KEYS.down);
    await screenShows(r, "Type an answer…");
    expect(plain(r)).not.toContain("Space check");
    await r.press(KEYS.up);
    await screenShows(r, "Space check");
  });
});

describe("the queue as a whole", () => {
  it("counts and orders the same in the tab, the panel and review", async () => {
    const w = await decisionWorld();
    const other = await w.room("Ben", "Ben room");
    await w.taskDraft("First in");
    await w.askIn("Ben", other.group.id, "Second in?");
    await w.routineDraft("Third in");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 3"));
    await r.press(KEYS.left);
    await screenShows(r, "Waiting and conversations");
    const screen = plain(r);
    expect(screen.indexOf("First in")).toBeLessThan(
      screen.indexOf("Second in?"),
    );
    expect(screen.indexOf("Second in?")).toBeLessThan(
      screen.indexOf("Third in"),
    );
    await r.press(KEYS.escape);
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Review · 3 left");
    await screenShows(r, "First in");
    await r.press(KEYS.tab);
    await screenShows(r, "Second in?");
    await w.taskDraft("Came later");
    await screenShows(r, "Review · 3 left");
    expect(plain(r)).toContain("Second in?");
    expect(tabBar(r).endsWith("Pending 4")).toBe(true);
    await r.press(KEYS.tab);
    await screenShows(r, "Third in");
    await r.press(KEYS.tab);
    await screenShows(r, "Came later");
    await r.press(KEYS.tab);
    await screenShows(r, "Skipped the rest");
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Review · 4 left");
    await screenShows(r, "First in");
  }, 120_000);
});
