import type { Pane } from "./pane";
import { performance as nodePerformance } from "node:perf_hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pane, reply, rows } from "./pane";

const PAGE_UP = "\u001B[5~";
const CTRL_END = "\u001B[1;5F";
const BOTTOM_ROW = { x: 1, y: 22 };

let clock = 0;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  clock = 1_000_000;
  for (const each of new Set([performance, nodePerformance]))
    vi.spyOn(each, "now").mockImplementation(() => clock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function elapse(ms: number): Promise<void> {
  for (let i = 0; i < ms; i += 1) {
    clock += 1;
    await vi.advanceTimersByTimeAsync(1);
  }
}

async function opened(): Promise<Pane> {
  const p = await pane({ messages: rows(1, 200), ops: ["conversations.send"] });
  await elapse(500);
  return p;
}

function position(p: Pane): number {
  const lines = p.lines();
  const at = lines.findIndex((line) => /^› line \d+$/.test(line));
  const seq = Number(/\d+/.exec(lines[at] ?? "")?.[0]);
  return 2 * seq - at;
}

function wheel(p: Pane, notches: number, at = { x: 1, y: 1 }): void {
  const button = notches < 0 ? 64 : 65;
  for (let i = 0; i < Math.abs(notches); i += 1)
    p.input(`\u001B[<${button};${at.x + 1};${at.y + 1}M`);
}

interface Frame {
  at: number;
  position: number;
}

async function watch(p: Pane, ms: number): Promise<Frame[]> {
  const seen: Frame[] = [];
  let last = position(p);
  for (let at = 1; at <= ms; at += 1) {
    await elapse(1);
    const now = position(p);
    if (now === last) continue;
    last = now;
    seen.push({ at, position: now });
  }
  return seen;
}

describe("a wheel notch glides", () => {
  it("shows the first row at once, not at the next 30 fps beat", async () => {
    const p = await opened();
    const start = position(p);
    wheel(p, -1);
    const frames = await watch(p, 100);
    expect(frames[0]!.at).toBeLessThanOrEqual(2);
    expect(frames[0]!.position).toBe(start - 1);
  });

  it("moves its three rows one at a time, closer than 30 fps allows", async () => {
    const p = await opened();
    const start = position(p);
    wheel(p, -1);
    const frames = await watch(p, 100);
    expect(frames.map((frame) => start - frame.position)).toEqual([1, 2, 3]);
    expect(frames[2]!.at - frames[1]!.at).toBeLessThanOrEqual(18);
    expect(frames[2]!.at).toBeLessThanOrEqual(36);
  });

  it("takes a third of what is left each frame and ends exactly there", async () => {
    const p = await opened();
    const start = position(p);
    wheel(p, -8);
    const frames = await watch(p, 300);
    const moved = frames.map((frame) => start - frame.position);
    expect(moved[0]).toBe(8);
    expect(moved[1]).toBe(14);
    expect(moved.at(-1)).toBe(24);
    expect(frames.at(-1)!.at).toBeLessThanOrEqual(150);
  });

  it("drops what is left when the wheel turns back", async () => {
    const p = await opened();
    const start = position(p);
    wheel(p, -10);
    await elapse(2);
    const reached = position(p);
    expect(start - reached).toBe(10);
    wheel(p, 1);
    await elapse(300);
    expect(position(p)).toBe(reached + 3);
  });

  it("follows again when it reaches the end", async () => {
    const p = await opened();
    const end = position(p);
    wheel(p, -4);
    await elapse(300);
    wheel(p, 6);
    await elapse(300);
    expect(position(p)).toBe(end);
    expect(p.text()).not.toContain("bottom");
    p.push([...rows(1, 200), reply(201, "a1", { text: "newest words" })]);
    await elapse(100);
    expect(p.text()).toContain("newest words");
  });

  it("glides also from over the input box", async () => {
    const p = await opened();
    const start = position(p);
    wheel(p, -1, BOTTOM_ROW);
    const frames = await watch(p, 100);
    expect(frames.map((frame) => start - frame.position)).toEqual([1, 2, 3]);
  });
});

describe("what stops a glide where it is", () => {
  async function midway(): Promise<{ p: Pane; reached: number }> {
    const p = await opened();
    const start = position(p);
    wheel(p, -10);
    await elapse(2);
    const reached = position(p);
    expect(start - reached).toBe(10);
    return { p, reached };
  }

  it("pageUp, which lands at once from there", async () => {
    const { p, reached } = await midway();
    p.input(PAGE_UP);
    await elapse(17);
    const landed = position(p);
    expect(landed).toBeLessThan(reached - 10);
    await elapse(300);
    expect(position(p)).toBe(landed);
  });

  it("the key back to the bottom", async () => {
    const p = await opened();
    const end = position(p);
    wheel(p, -20);
    await elapse(2);
    p.input(CTRL_END);
    await elapse(300);
    expect(position(p)).toBe(end);
  });

  it.each([
    ["Enter", "\r"],
    ["a typed letter", "x"],
    ["a click", "\u001B[<0;3;3M"],
  ])("%s", async (_name, data) => {
    const { p, reached } = await midway();
    p.input(data);
    await elapse(300);
    expect(position(p)).toBe(reached);
  });

  it("leaving the tab", async () => {
    const { p, reached } = await midway();
    p.view.setVisible?.(false);
    await elapse(300);
    p.view.setVisible?.(true);
    await elapse(50);
    expect(position(p)).toBe(reached);
  });

  it("but not the mouse merely moving", async () => {
    const { p, reached } = await midway();
    p.input("\u001B[<35;5;5M");
    await elapse(300);
    expect(position(p)).toBeLessThan(reached);
  });
});

describe("output streaming in", () => {
  it("is still drawn at most 30 times a second", async () => {
    const p = await opened();
    const before = p.frames();
    for (let i = 0; i < 40; i += 1) {
      p.push([
        ...rows(1, 200),
        reply(201, "a1", { text: "word ".repeat(i + 1), revision: i + 1 }),
      ]);
      await elapse(5);
    }
    expect(p.frames() - before).toBeLessThanOrEqual(7);
  });

  it("does not hold a wheel glide to 30 frames a second", async () => {
    const p = await opened();
    const streamed = (i: number) =>
      p.push([
        ...rows(1, 200),
        reply(201, "a1", { text: "word ".repeat(i), revision: i }),
      ]);
    streamed(1);
    await elapse(100);
    const before = position(p);
    wheel(p, -6);
    const drawn: number[] = [];
    let last = before;
    for (let i = 0; i < 60; i += 1) {
      if (i % 5 === 0) streamed(i + 2);
      await elapse(1);
      if (position(p) !== last) drawn.push(i);
      last = position(p);
    }
    expect(drawn.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < 3; i += 1)
      expect(drawn[i]! - drawn[i - 1]!).toBeLessThanOrEqual(20);
  });
});

describe("what the mouse does while output streams", () => {
  it("is drawn within a 60 fps frame, not at the next 30 fps beat", async () => {
    const thought = reply(2, "a1", {
      thinking: "weighing the options",
      text: "done",
    });
    const messages = [...rows(1, 1), thought];
    const p = await pane({ messages, ops: ["conversations.send"] });
    await elapse(500);
    const at = p.lines().findIndex((line) => line.includes("Thinking"));
    expect(at).toBeGreaterThan(-1);
    expect(p.text()).not.toContain("weighing the options");
    p.push([...messages, reply(3, "a1", { text: "one", revision: 2 })]);
    await elapse(36);
    p.push([...messages, reply(3, "a1", { text: "one two", revision: 3 })]);
    await elapse(2);
    p.input(`\u001B[<0;3;${at + 1}M`);
    p.input(`\u001B[<0;3;${at + 1}m`);
    await elapse(17);
    expect(p.text()).toContain("weighing the options");
  });
});
