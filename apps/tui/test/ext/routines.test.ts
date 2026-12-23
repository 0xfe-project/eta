import { describe, expect, it } from "vitest";
import routines from "../../src/ext/routines";
import { decisionGuard } from "../../src/ui/decision-guard";
import { layerHarness, refused } from "../ext-support/layer-ctx";
import { realDelay } from "../ui-support/render";

const READ_MS = 1_100;

const ENTER = "\r";
const ESC = "\u001B";
const DOWN = "\u001B[B";

const command = routines.commands![0]!;

const NEXT = new Date(2026, 11, 23, 9, 0).getTime();
const RAN = new Date(2026, 11, 22, 9, 5).getTime();

const run = (id: string, status: string, over: object = {}) => ({
  id,
  routineId: "r",
  startedBy: "schedule",
  status,
  startedAt: RAN,
  finishedAt: status === "running" ? null : RAN,
  title: null,
  sessionId: null,
  ...over,
});

const routine = (id: string, name: string, over: object = {}) => ({
  id,
  name,
  conversationId: null,
  schedule: { kind: "daily", time: "09:00" },
  trigger: null,
  timezone: "Asia/Shanghai",
  enabled: true,
  nextRunAt: NEXT,
  revising: false,
  unseenReports: 0,
  unseenFailures: 0,
  createdAt: 0,
  updatedAt: 0,
  runs: [],
  ...over,
});

const fine = routine("fine", "Morning digest", {
  runs: [run("f1", "sent", { title: "Three things" })],
});
const broken = routine("broken", "Price watch", {
  conversationId: "group",
  unseenFailures: 1,
  runs: [run("b2", "running"), run("b1", "failed")],
});

const failedRuns = [
  { ...run("b2", "running"), error: null },
  { ...run("b1", "failed"), error: "quota exhausted for the model" },
];

async function world(
  options: {
    list?: object[];
    status?: object;
    columns?: number;
    rows?: number;
    locale?: "en" | "zh";
    ops?: string[];
  } = {},
) {
  const h = layerHarness({
    ...options,
    state: { ops: options.ops ?? ["routines.seen", "captain.direct"] },
  });
  const tabs: unknown[] = [];
  Object.assign(h.ctx, { openTab: (tab: unknown) => tabs.push(tab) });
  await h.open(command);
  await h.push({
    routines: {
      list: options.list ?? [fine, broken],
      status: options.status ?? { captainOn: true, reason: null },
    },
  });
  await h.push({ "routines.broken": { runs: failedRuns } });
  const ops = () => h.calls.map((call) => call.op);
  return { ...h, tabs, ops };
}

const lineOf = (text: string, part: string) =>
  text.split("\n").findIndex((line) => line.includes(part));

describe("/routines", () => {
  it("needs the ops that run and switch an automation", () => {
    expect(command.name).toBe("routines");
    expect(command.requiredOps).toEqual(["routines.run", "routines.update"]);
  });

  it("puts a failed automation first, with its reason on screen", async () => {
    const h = await world();
    const text = h.text();
    expect(lineOf(text, "Price watch")).toBeLessThan(
      lineOf(text, "Morning digest"),
    );
    expect(text).toContain("quota exhausted for the model");
    expect(text).toContain("failed");
  });

  it("shows when the chosen one runs, next and last", async () => {
    const h = await world();
    await h.press(DOWN);
    const text = h.text();
    expect(text).toContain("Daily 09:00 (Asia/Shanghai)");
    expect(text).toContain("2026-12-23 09:00");
    expect(text).toContain("2026-12-22 09:05");
    expect(text).toContain("Three things");
  });

  it.each([
    [{ kind: "weekly", days: [1, 5], time: "08:30" }, "Mon, Fri 08:30"],
    [{ kind: "hourly", every: 4 }, "Every 4 hours"],
    [{ kind: "cron", cron: "*/5 * * * *" }, "Cron */5 * * * *"],
  ])("writes the schedule %o", async (schedule, text) => {
    const h = await world({ list: [routine("x", "X", { schedule })] });
    expect(h.text()).toContain(text);
  });

  it("names the event of an automation with no clock", async () => {
    const h = await world({
      list: [
        routine("x", "X", {
          schedule: null,
          nextRunAt: null,
          trigger: {
            provider: "composio",
            source: "github",
            trigger: "GITHUB_COMMIT_EVENT",
            status: "error",
            lastError: "the account was disconnected",
          },
        }),
      ],
    });
    expect(h.text()).toContain("GITHUB_COMMIT_EVENT");
    expect(h.text()).toContain("the account was disconnected");
  });

  it("marks a failure whose reason it showed as seen, once", async () => {
    const h = await world();
    expect(h.calls).toMatchObject([
      { op: "routines.seen", args: { routineId: "broken" } },
    ]);
    await h.push({ "routines.broken": { runs: failedRuns } });
    await h.press(DOWN, DOWN);
    expect(h.ops()).toEqual(["routines.seen"]);
  });

  it("marks a failure as seen only once its reason has arrived", async () => {
    const h = await world({
      list: [
        routine("late", "Late reason", {
          unseenFailures: 1,
          runs: [run("l1", "failed")],
        }),
      ],
    });
    expect(h.calls).toEqual([]);
    await h.push({
      "routines.late": {
        runs: [{ ...run("l1", "failed"), error: "out of disk" }],
      },
    });
    expect(h.text()).toContain("out of disk");
    expect(h.ops()).toEqual(["routines.seen"]);
  });

  it("follows the runs of the chosen automation only, and of none once closed", async () => {
    const h = layerHarness({ state: { ops: [] } });
    const followed: string[] = [];
    h.ctx.wire.subscribe = (target) => {
      followed.push(target);
      return () => {
        followed.splice(followed.indexOf(target), 1);
      };
    };
    await h.open(command);
    await h.push({
      routines: {
        list: [fine, broken],
        status: { captainOn: true, reason: null },
      },
    });
    const details = () =>
      followed.filter((target) => target.startsWith("routines."));
    expect(details()).toEqual(["routines.broken"]);
    await h.press(DOWN);
    expect(details()).toEqual(["routines.fine"]);
    await h.closeFromOutside();
    expect(followed).toEqual([]);
  });

  it("does not call an op the host lacks to mark it", async () => {
    const h = await world({ ops: [] });
    expect(h.calls).toEqual([]);
  });

  it("runs the chosen one now", async () => {
    const h = await world();
    await realDelay(READ_MS);
    await h.press(DOWN, "r");
    expect(h.calls.at(-1)).toMatchObject({
      op: "routines.run",
      args: { routineId: "fine" },
    });
    await h.calls.at(-1)!.answer({});
    expect(h.notes.join()).toContain("Morning digest");
    expect(h.closed()).toBe(0);
  });

  it("switches one off and on", async () => {
    const h = await world({
      list: [routine("x", "X", { enabled: false, nextRunAt: null })],
    });
    expect(h.text()).toContain("off");
    await h.press("e");
    expect(h.calls.at(-1)).toMatchObject({
      op: "routines.update",
      args: { routineId: "x", enabled: true },
    });
  });

  it("says that r was not taken while another change is still running", async () => {
    const h = await world({ list: [fine] });
    const said: string[] = [];
    decisionGuard(h.ctx.tui).onHeld((why) => {
      said.push(why);
      return () => false;
    });
    await realDelay(READ_MS);
    await h.press("e", "r");
    expect(h.ops()).not.toContain("routines.run");
    expect(said).toEqual(["wait"]);
  });

  it("shows the host's refusal, and tells it if it arrives after Esc", async () => {
    const h = await world({ list: [fine] });
    await realDelay(READ_MS);
    await h.press("r");
    await h.calls.at(-1)!.fail(refused("Captain is off"));
    expect(h.text()).toContain("Captain is off");
    await realDelay(READ_MS);
    await h.press("r");
    await h.press(ESC);
    await h.calls.at(-1)!.fail(refused("already running"));
    expect(h.errors.join()).toContain("Morning digest");
    expect(h.errors.join()).toContain("already running");
  });

  it("opens the conversation the automation reports to", async () => {
    const h = await world();
    await h.press("o");
    expect(h.tabs).toEqual([{ kind: "conversation", id: "group" }]);
    expect(h.closed()).toBe(1);
  });

  it("opens Captain's conversation for one that reports there", async () => {
    const h = await world({ list: [fine] });
    await h.press(ENTER);
    expect(h.calls.at(-1)?.op).toBe("captain.direct");
    await h.calls.at(-1)!.answer({ conversationId: "cap" });
    expect(h.tabs).toEqual([{ kind: "conversation", id: "cap" }]);
    expect(h.closed()).toBe(1);
  });

  it("does not jump to a conversation after the user left", async () => {
    const h = await world({ list: [fine] });
    await h.press("o", ESC);
    await h.calls.at(-1)!.answer({ conversationId: "cap" });
    expect(h.tabs).toEqual([]);
  });

  it.each([
    ["no_model", "/model"],
    ["supervisor_off", "turned off"],
    ["no_captain", "no Captain"],
  ])("says why nothing runs: %s", async (reason, text) => {
    const h = await world({ status: { captainOn: false, reason } });
    expect(h.text()).toContain(text);
  });

  it("says how to make one when there is none", async () => {
    const h = await world({ list: [] });
    expect(h.text()).toContain("No automations yet");
    expect(h.text()).toContain("/web automations");
    await h.press("r", "e", "o", ENTER);
    expect(h.calls).toEqual([]);
  });

  it("fits 40 by 10 in Chinese, the failure first", async () => {
    const h = await world({ columns: 40, rows: 10, locale: "zh" });
    expect(h.text()).toContain("Price watch");
    expect(h.text()).toContain("失败");
    expect(h.screen.lines().every((line) => line.length <= 40)).toBe(true);
    await h.press(ESC);
    expect(h.closed()).toBe(1);
  });

  it("keeps a name written over two lines on one row", async () => {
    const h = await world({
      list: [routine("broken", "two\nlines", { runs: broken.runs })],
    });
    expect(h.text()).toContain("two lines");
  });

  it("names the automation whose call failed, not one refused meanwhile", async () => {
    const h = await world();
    await realDelay(READ_MS);
    await h.press("r", DOWN, "r", ESC);
    expect(h.ops().filter((op) => op === "routines.run")).toHaveLength(1);
    await h.calls.at(-1)!.fail(refused("no model"));
    expect(h.errors.join()).toContain("Price watch");
    expect(h.errors.join()).not.toContain("Morning digest");
  });

  it("marks a later failure seen while the layer stays open", async () => {
    const h = await world();
    await h.calls[0]!.answer({});
    await h.push({
      routines: {
        list: [
          routine("broken", "Price watch", {
            unseenFailures: 1,
            runs: [run("b3", "failed"), run("b1", "failed")],
          }),
        ],
        status: { captainOn: true, reason: null },
      },
    });
    await h.push({
      "routines.broken": {
        runs: [{ ...run("b3", "failed"), error: "quota again" }],
      },
    });
    expect(h.ops()).toEqual(["routines.seen", "routines.seen"]);
  });

  it("tries to mark it again after marking failed", async () => {
    const h = await world();
    await h.calls[0]!.fail(refused("busy"));
    await h.press(DOWN, "\u001B[A");
    expect(h.ops()).toEqual(["routines.seen", "routines.seen"]);
  });

  it("shows a status, a pause reason and a schedule it does not know as written", async () => {
    const h = await world({
      list: [
        routine("x", "Newer", {
          schedule: { kind: "lunar" },
          runs: [run("x1", "parked")],
        }),
      ],
      status: { captainOn: false, reason: "quota_spent" },
    });
    for (const text of ["parked", "quota_spent", "lunar"])
      expect(h.text()).toContain(text);
  });
});
