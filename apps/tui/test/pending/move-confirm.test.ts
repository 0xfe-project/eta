/**
 * A task opened from `/tasks` moves to another status, asking what the move does to its runs only
 * when the host says it is not plain (`tasks.moveAnswer`), and says under the comment line whom a
 * comment wakes (`tasks.commentRoute`); a note wakes nobody (#790).
 */
import { describe, expect, it } from "vitest";
import { until } from "../support/temp";
import { KEYS, plain, realDelay } from "../ui-support/render";
import { askedFor, PENDING_KEYS, screenShows, tabBar, twoRooms } from "./world";

async function openPlanned(
  before: (
    wire: Awaited<ReturnType<typeof twoRooms>>["wire"],
  ) => void = () => {},
) {
  const w = await twoRooms();
  const task = await w.reviewTask(
    "Ada",
    w.ada.group.id,
    "Plan it",
    "Plan the work",
    "Here is the plan.",
  );
  await w.moveTask(task.id, "backlog");
  before(w.wire);
  const r = await w.show();
  await r.type("/tasks");
  await r.press(KEYS.enter);
  await screenShows(r, "#1 Plan it");
  await r.press(KEYS.enter);
  await screenShows(r, "#1 Plan it · backlog");
  return { w, r, task };
}

describe("a task's status moved from the TUI", () => {
  it("asks whether to start the executor's run, and sends what was picked", async () => {
    const { w, r, task } = await openPlanned();
    expect(plain(r)).toContain("Move to…");
    await r.press(KEYS.down);
    await r.press(KEYS.down);
    await r.press(KEYS.enter);
    await screenShows(r, "Move #1 to:");
    // backlog is where it is: the list starts at to do.
    await r.press(KEYS.enter);
    await screenShows(r, "Move #1 to to do?");
    expect(plain(r)).toContain("Ada hasn't started on this task yet.");
    expect(plain(r)).toContain("Start Ada's run");
    expect(plain(r)).toContain("Only change the status");
    expect(askedFor(w.wire, "tasks.update")).toEqual([]);
    await r.press(KEYS.down);
    await r.press(KEYS.enter);
    await screenShows(r, (s) => !s.includes("Move #1 to to do?"));
    await until(() => w.taskView(task.id)?.status === "todo");
    expect(askedFor(w.wire, "tasks.update")).toEqual([
      { taskId: task.id, status: "todo" },
    ]);
  });

  it("leaves the question on Esc without moving the task", async () => {
    const { w, r } = await openPlanned();
    await r.press(KEYS.down);
    await r.press(KEYS.down);
    await r.press(KEYS.enter);
    await r.press(KEYS.enter);
    await screenShows(r, "Move #1 to to do?");
    await r.press(KEYS.escape);
    await screenShows(r, "Move to…");
    expect(askedFor(w.wire, "tasks.update")).toEqual([]);
  });

  it("moves at once where nothing is to choose", async () => {
    const { w, r, task } = await openPlanned();
    await r.press(KEYS.down);
    await r.press(KEYS.down);
    await r.press(KEYS.enter);
    await screenShows(r, "Move #1 to:");
    // to do, in progress, in review: a move to review with nothing going asks nothing.
    await r.press(KEYS.down);
    await r.press(KEYS.down);
    await r.press(KEYS.enter);
    await until(() => w.taskView(task.id)?.status === "in_review");
    expect(plain(r)).not.toContain("Move #1 to in review?");
    expect(askedFor(w.wire, "tasks.update")).toEqual([
      { taskId: task.id, status: "in_review" },
    ]);
  });
});

describe("an answer about a move that comes late", () => {
  it("leaves the task where it is, and says why, when the question fails", async () => {
    const { w, r } = await openPlanned((wire) =>
      wire.holding.add("tasks.moveAnswer"),
    );
    await r.press(KEYS.down);
    await r.press(KEYS.down);
    await r.press(KEYS.enter);
    await screenShows(r, "Move #1 to:");
    await r.press(KEYS.enter);
    await until(() => w.wire.held.length === 1);
    w.wire.held[0]?.fail("the host is busy");
    await screenShows(r, "the host is busy");
    expect(askedFor(w.wire, "tasks.update")).toEqual([]);
  });

  it("is not decided by keys still being typed when the choices appear", async () => {
    const { w, r } = await openPlanned((wire) =>
      wire.holding.add("tasks.moveAnswer"),
    );
    await r.press(KEYS.down);
    await r.press(KEYS.down);
    await r.press(KEYS.enter);
    await screenShows(r, "Move #1 to:");
    await r.press(KEYS.enter);
    await until(() => w.wire.held.length === 1);
    await r.type("wait");
    w.wire.held[0]?.release();
    await screenShows(r, "Move #1 to to do?");
    await realDelay(700);
    await r.hasty(KEYS.enter);
    await realDelay(200);
    expect(askedFor(w.wire, "tasks.update")).toEqual([]);
    expect(plain(r)).toContain("Move #1 to to do?");
  });

  it("does not move the task when the question fails after the item was closed", async () => {
    const { w, r } = await openPlanned();
    w.wire.holding.add("tasks.moveAnswer");
    await r.press(KEYS.down);
    await r.press(KEYS.down);
    await r.press(KEYS.enter);
    await screenShows(r, "Move #1 to:");
    await r.press(KEYS.enter);
    await until(() => w.wire.held.length === 1);
    await r.press(KEYS.escape);
    await r.press(KEYS.escape);
    await screenShows(r, (s) => !s.includes("#1 Plan it · backlog"));
    w.wire.held[0]!.fail("the host broke");
    await screenShows(r, "#1 was not moved");
    expect(askedFor(w.wire, "tasks.update")).toEqual([]);
  });
});

describe("accepting while the host is asked about the move first", () => {
  async function accepting() {
    const w = await twoRooms();
    const task = await w.reviewTask(
      "Ada",
      w.ada.group.id,
      "Ship it",
      "Make the release",
    );
    w.wire.holding.add("tasks.moveAnswer");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "#1 Ship it · in review");
    await r.press(KEYS.enter);
    await until(() => w.wire.held.length === 1);
    return { w, r, task };
  }

  it("shows it is waiting, holds Tab, and does not ask twice", async () => {
    const { w, r, task } = await accepting();
    await screenShows(r, "Sending…");
    await r.press(KEYS.tab);
    await r.press(KEYS.enter);
    expect(plain(r)).toContain("#1 Ship it · in review");
    expect(w.wire.held).toHaveLength(1);
    w.wire.held[0]!.release();
    await until(() => w.taskView(task.id)?.status === "done");
  });

  it("still sends the move when the user left with Esc meanwhile", async () => {
    const { w, r, task } = await accepting();
    await r.press(KEYS.escape);
    await screenShows(r, (s) => !s.includes("Review ·"));
    w.wire.held[0]!.release();
    await until(() => w.taskView(task.id)?.status === "done");
    expect(askedFor(w.wire, "tasks.update")).toEqual([
      { taskId: task.id, status: "done" },
    ]);
  });

  it("says the task was not moved when the answer needs the user and they left", async () => {
    const { w, r } = await openPlanned();
    w.wire.holding.add("tasks.moveAnswer");
    await r.press(KEYS.down);
    await r.press(KEYS.down);
    await r.press(KEYS.enter);
    await screenShows(r, "Move #1 to:");
    await r.press(KEYS.enter);
    await until(() => w.wire.held.length === 1);
    await r.press(KEYS.escape);
    await screenShows(r, (s) => !s.includes("#1 Plan it · backlog"));
    w.wire.held[0]!.release();
    await screenShows(r, "#1 was not moved");
    expect(askedFor(w.wire, "tasks.update")).toEqual([]);
  });
});

describe("the comment line", () => {
  it("keeps what the line in front wakes when an older answer comes after", async () => {
    const { w, r } = await openPlanned((wire) =>
      wire.holding.add("tasks.commentRoute"),
    );
    await until(() => w.wire.held.length === 1);
    await r.press(KEYS.down);
    await until(() => w.wire.held.length === 2);
    w.wire.held[1]!.release();
    await screenShows(r, "Note: wakes nobody");
    w.wire.held[0]!.release();
    await realDelay(200);
    expect(plain(r)).toContain("Note: wakes nobody");
  });

  it("says whom a comment wakes, and sends a note that wakes nobody", async () => {
    const { w, r, task } = await openPlanned();
    // A backlog task is not worked on: its executor is not woken.
    await screenShows(r, "Wakes nobody: the task isn't being worked on");
    await r.press(KEYS.down);
    await screenShows(r, "Note: wakes nobody");
    await r.type("for the record");
    await r.press(KEYS.enter);
    await until(() => askedFor(w.wire, "tasks.comment").length === 1);
    expect(askedFor(w.wire, "tasks.comment")).toEqual([
      { taskId: task.id, body: "for the record", wake: false },
    ]);
  });

  it("names the executor a comment wakes on a task it works", async () => {
    const { w, r, task } = await openPlanned();
    await w.moveTask(task.id, "todo");
    await screenShows(r, "Wakes Ada (executor) when sent");
  });
});
