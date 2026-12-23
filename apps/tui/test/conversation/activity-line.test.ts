/** What the activity line says, and what it gives up as the screen narrows. */
import type { Activity } from "../../src/ext/conversation/model/activity";
import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { activityLine } from "../../src/ext/conversation/activity-line";

const NOW = 10_000_000;
const ago = (seconds: number) => NOW - seconds * 1000;

const ada = {
  rowId: "m2",
  agentId: "a1",
  name: "Ada",
  since: ago(72),
  state: "replying" as const,
  doing: "$ bun test test/conversation",
};
const ben = {
  ...ada,
  rowId: "m3",
  agentId: "a2",
  name: "Ben",
  since: ago(12),
  doing: "writing",
};
const wait = {
  id: "w1",
  agentId: "a3",
  name: "Cy",
  since: ago(200),
  summary: "staging deploy status",
};
const task = (id: string) => ({
  agentId: "a1",
  name: "Ada",
  sessionId: "s1",
  task: {
    id,
    name: "sleep 60",
    startedAt: ago(30),
    status: "running" as const,
  },
});

const none: Activity = { running: [], waits: [], background: [] };

const line = (activity: Activity, width = 200, locale: "en" | "zh" = "en") =>
  activityLine(activity, {
    now: NOW,
    width,
    locale,
    stopKey: "Esc",
    steerKey: "Tab",
  });

const all: Activity = {
  running: [ada],
  waits: [wait],
  background: [task("t1"), task("t2")],
};

describe("the activity line", () => {
  it("is absent when nothing runs, waits or works in the background", () => {
    expect(line(none)).toBeUndefined();
  });

  it("names who runs, for how long, doing what, then waits, background and keys", () => {
    expect(line(all)).toBe(
      "Ada is replying 1m 12s · $ bun test test/conversation · Cy waits for staging deploy status 3m · 2 background tasks · Esc stop · Tab steer",
    );
  });

  it("gives each of several repliers its own time and doing", () => {
    expect(line({ ...none, running: [ada, ben] })).toBe(
      "Ada 1m 12s ($ bun test test/conversation), Ben 12s (writing) · Esc stop · Tab steer",
    );
  });

  it("says a reply waits for the user, or is stopping", () => {
    expect(
      line({
        ...none,
        running: [{ ...ada, state: "waiting", doing: undefined }],
      }),
    ).toBe("Ada waits for your answer 1m 12s · Esc stop · Tab steer");
    expect(
      line({
        ...none,
        running: [{ ...ada, state: "stopping", doing: undefined }],
      }),
    ).toBe("Ada is stopping 1m 12s · Tab steer");
  });

  it.each([
    ["replying", ben],
    ["waiting for an answer", { ...ben, state: "waiting" as const }],
  ])("keeps the stop key while another reply is %s", (_name, other) => {
    const leaving = { ...ada, state: "stopping" as const, doing: undefined };
    expect(line({ ...none, running: [leaving, other] })).toContain("Esc stop");
  });

  it("offers no stop key when every running reply is already stopping", () => {
    const leaving = [ada, ben].map((reply) => ({
      ...reply,
      state: "stopping" as const,
      doing: undefined,
    }));
    for (const width of [200, 60, 40])
      expect(line({ ...none, running: leaving }, width)).not.toContain("Esc");
  });

  it("points to /jobs when nothing is replying, with no stop or steer key", () => {
    expect(line({ ...none, waits: [wait] })).toBe(
      "Cy waits for staging deploy status 3m · /jobs",
    );
    expect(line({ ...none, background: [task("t1")] })).toBe(
      "1 background task · /jobs",
    );
  });

  it("never exceeds the width, and keeps who is replying", () => {
    for (let width = 8; width <= 150; width += 1) {
      const shown = line({ ...all, running: [ada, ben] }, width)!;
      expect(
        visibleWidth(shown),
        `width ${width}: ${shown}`,
      ).toBeLessThanOrEqual(width);
      expect(shown.startsWith("Ada"), `width ${width}: ${shown}`).toBe(true);
    }
  });

  it("drops background first, then waits, then the doing, then the time", () => {
    const full = line(all)!;
    const at = (width: number) => line(all, width)!;
    const first = at(visibleWidth(full) - 1);
    expect(first).not.toContain("background");
    expect(first).toContain("Cy waits for");
    const noWaits = at(95);
    expect(noWaits).not.toContain("Cy");
    expect(noWaits).toContain("$ bun test");
    expect(noWaits).toContain("Esc stop · Tab steer");
    const cut = at(66);
    expect(cut).toContain("…");
    expect(cut).toContain("1m 12s");
    expect(at(44)).toBe("Ada is replying · Esc stop · Tab steer");
    expect(at(36)).toBe("Ada is replying · Esc stop");
    expect(at(20)).toBe("Ada is replying");
  });

  it("speaks Chinese", () => {
    expect(line({ ...none, running: [ada] }, 200, "zh")).toBe(
      "Ada 正在回复 1分12秒 · $ bun test test/conversation · Esc 停止 · Tab 插话",
    );
  });

  it("never counts below zero when the host's clock is ahead", () => {
    expect(
      line({ ...none, running: [{ ...ada, since: NOW + 5000 }] }),
    ).toContain("replying 0s");
  });
});

describe("a wait summary with line breaks", () => {
  const listed: Activity = {
    ...none,
    waits: [{ ...wait, summary: "CI on PR 12\n- lint\r\n- tests" }],
  };

  it("is one line, cut to the width as one", () => {
    expect(line(listed)).toBe(
      "Cy waits for CI on PR 12 - lint - tests 3m · /jobs",
    );
    const narrow = line(listed, 24) ?? "";
    expect(narrow).not.toMatch(/[\r\n]/);
    expect(visibleWidth(narrow)).toBeLessThanOrEqual(24);
  });
});
