/** The line kept above the input box: activity on the left, where the screen is on the right. */
import type { AgentView, MemberView } from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import { pane, reply, row, rows } from "./pane";

const PAGE_UP = "\u001B[5~";
const UP_ONE = "\u001B[1;2A";
const agents = [{ id: "a1", name: "Ada" }] as AgentView[];
const member = (status: MemberView["status"]): MemberView => ({
  agentId: "a1",
  sessionId: "s1",
  lastSeq: 0,
  status,
});

const answer = (status: "working" | "done", revision = 1) => [
  ...rows(1, 30),
  reply(31, "a1", {
    text: "words",
    status,
    revision,
    createdAt: Date.now() - 3_000,
  }),
];

function split(lines: string[]): { line: string; transcript: string[] } {
  const rule = lines.findIndex((line) => /^─+$/.test(line));
  return { line: lines[rule - 1]!, transcript: lines.slice(0, rule - 1) };
}

describe("the line above the input box", () => {
  it("is there and empty while nothing happens", async () => {
    const p = await pane({ messages: answer("done"), agents });
    expect(split(p.lines()).line).toBe("");
  });

  it("takes the activity without moving the transcript", async () => {
    const p = await pane({
      messages: answer("done"),
      agents,
      members: [member("idle")],
    });
    const before = split(p.lines()).transcript;
    p.push(answer("working", 2));
    p.change({ members: [member("working")] });
    await p.settle();
    const during = split(p.lines());
    expect(during.line).toContain("Ada is replying");
    expect(during.transcript.length).toBe(before.length);
    p.push(answer("done", 3));
    p.change({ members: [member("idle")] });
    await p.settle();
    expect(split(p.lines())).toEqual({ line: "", transcript: before });
  });

  it("takes the way back without moving the transcript by more than asked", async () => {
    const p = await pane({ messages: rows(1, 40), agents });
    const before = split(p.lines()).transcript;
    await p.press(UP_ONE);
    await p.settle();
    const after = split(p.lines());
    expect(after.line).toMatch(/^ +↓ Ctrl\+End bottom$/);
    expect(after.transcript.slice(1)).toEqual(before.slice(0, -1));
  });

  it("holds both, activity first, the way back at the right edge", async () => {
    const p = await pane({
      messages: answer("working"),
      agents,
      members: [member("working")],
    });
    await p.press(PAGE_UP);
    await p.settle();
    const { line } = split(p.lines());
    expect(line.startsWith("Ada is replying ")).toBe(true);
    expect(line.endsWith("  ↓ Ctrl+End bottom")).toBe(true);
    expect(line.length).toBe(80);
  });

  it("cuts the activity, not the way back, when both do not fit", async () => {
    const p = await pane({
      messages: answer("working"),
      agents,
      members: [member("working")],
      columns: 40,
    });
    await p.press(PAGE_UP);
    await p.settle();
    const { line } = split(p.lines());
    expect(line).toMatch(/^Ada .+ ↓ Ctrl\+End bottom$/);
    expect(line.length).toBeLessThanOrEqual(40);
  });

  it("stays under the waiting messages", async () => {
    const p = await pane({
      messages: rows(1, 3),
      held: [row(4, { status: "queued", text: "and then this" })],
      agents,
    });
    const { line, transcript } = split(p.lines());
    expect(line).toBe("");
    expect(transcript.join("\n")).toContain("and then this");
    expect(transcript.at(-1)).toContain("and then this");
  });

  it("is given up on a short screen while it has nothing to say", async () => {
    const p = await pane({ messages: rows(1, 30), agents, rows: 10 });
    expect(split(p.lines()).line).toContain("line 30");
    await p.press(PAGE_UP);
    await p.settle();
    expect(split(p.lines()).line).toContain("bottom");
  });
});
