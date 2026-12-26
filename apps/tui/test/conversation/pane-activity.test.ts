/** The activity line in the conversation view: what it shows, and how often it redraws. */
import type { AgentView, MemberView } from "@eta/client-contracts";
import { describe, expect, it, vi } from "vitest";
import { realDelay } from "../ui-support/render";
import { pane, reply, rows } from "./pane";

const agents = [{ id: "a1", name: "Ada" }] as AgentView[];

const member = (patch: Partial<MemberView> = {}): MemberView => ({
  agentId: "a1",
  sessionId: "s1",
  lastSeq: 0,
  status: "working",
  ...patch,
});

const busy = () => ({
  messages: [
    ...rows(1, 1),
    reply(2, "a1", { status: "working", createdAt: Date.now() - 72_000 }),
  ],
  members: [member()],
  agents,
});

const watch = {
  id: "w1",
  agentId: "a1",
  mode: "timer" as const,
  summary: "the deploy",
  phaseLabel: null,
  createdAt: Date.now() - 200_000,
  deadlineAt: Date.now() + 1_000_000,
  lastCheckedAt: null,
  nextCheckAt: Date.now() + 10_000,
  turnMessageId: null,
};

const background = {
  background: 1,
  tasks: [
    {
      id: "t1",
      name: "sleep 60",
      startedAt: Date.now(),
      status: "running" as const,
    },
  ],
};

async function redrawsWithin(p: Awaited<ReturnType<typeof pane>>, ms: number) {
  await p.settle(100);
  const spy = vi.spyOn(p.ctx.tui, "requestRender");
  const started = performance.now();
  await realDelay(ms);
  const count = spy.mock.calls.length;
  const secondsPassed = (performance.now() - started) / 1000;
  spy.mockRestore();
  return { count, onceASecond: Math.floor(secondsPassed) + 1 };
}

const redraws = async (p: Awaited<ReturnType<typeof pane>>, ms: number) =>
  (await redrawsWithin(p, ms)).count;

const replyingFor = (text: string) => {
  const [, minutes, seconds] = /Ada is replying (\d+)m (\d+)s/.exec(text)!;
  return Number(minutes) * 60 + Number(seconds);
};

describe("the activity line in the view", () => {
  it("shows waits and background tasks of a member that takes messages", async () => {
    const p = await pane({
      messages: rows(1, 2),
      members: [member({ status: "idle", pending: background })],
      agents,
      watches: [watch],
    });
    expect(p.text()).toContain("Ada waits for the deploy 3m");
    expect(p.text()).toContain("1 background task · /jobs");
  });

  it("is gone once everything is idle", async () => {
    const p = await pane({ messages: rows(1, 2), agents, watches: [watch] });
    expect(p.text()).toContain("waits for");
    p.change({ watches: [] });
    await p.settle();
    expect(p.text()).not.toContain("waits for");
    expect(p.text()).not.toContain("/jobs");
  });

  it("counts seconds, redrawing about once a second", async () => {
    const p = await pane(busy());
    const before = replyingFor(p.text());
    expect(before).toBeGreaterThanOrEqual(72);
    const { count, onceASecond } = await redrawsWithin(p, 2_300);
    p.draw();
    expect(replyingFor(p.text())).toBeGreaterThan(before);
    expect(count).toBeGreaterThanOrEqual(1);
    expect(count).toBeLessThanOrEqual(onceASecond);
  });

  it("does not redraw while idle, or for minutes that have not turned", async () => {
    const idle = await pane({ messages: rows(1, 2) });
    expect(await redraws(idle, 2_200)).toBe(0);
    const waiting = await pane({
      messages: rows(1, 2),
      agents,
      watches: [{ ...watch, createdAt: Date.now() - 185_000 }],
    });
    expect(await redraws(waiting, 2_200)).toBe(0);
  });

  it("keeps one clock however often the state changes", async () => {
    const data = busy();
    const p = await pane(data);
    for (let i = 0; i < 8; i += 1) {
      p.push(data.messages);
      p.change({ watches: i % 2 === 0 ? [watch] : [] });
      await p.settle(5);
    }
    const { count, onceASecond } = await redrawsWithin(p, 2_300);
    expect(count).toBeLessThanOrEqual(onceASecond);
  });

  it("stops the clock when the view is hidden or disposed", async () => {
    const hidden = await pane(busy());
    hidden.view.setVisible!(false);
    expect(await redraws(hidden, 2_200)).toBe(0);
    const gone = await pane(busy());
    gone.view.dispose();
    expect(await redraws(gone, 2_200)).toBe(0);
  });

  it("says nothing and stops counting while disconnected", async () => {
    const p = await pane(busy());
    p.status("reconnecting");
    await p.settle();
    expect(p.text()).not.toContain("is replying");
    expect(await redraws(p, 2_200)).toBe(0);
  });

  it("stays in sight while keys select and while search is open", async () => {
    const p = await pane(busy());
    await p.press("\u001Bv");
    await p.settle();
    expect(p.text()).toContain("Esc done");
    expect(p.text()).toContain("Ada is replying");
    await p.press("\u001B");
    await p.press("\u0006");
    await p.settle();
    expect(p.text()).toContain("Search covers what is shown");
    expect(p.text()).toContain("Ada is replying");
  });
});
