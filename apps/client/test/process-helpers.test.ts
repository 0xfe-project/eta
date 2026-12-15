import type { MessageView, RunBlock } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { fencedCode } from "../src/shared/file-format";
import {
  formatProcessTally,
  formatRunLength,
  hasToolInput,
  processStepCount,
  savedRunLog,
  shownProcessSteps,
  toolInputLanguage,
  toolInputText,
  toolTally,
  toolTitle,
} from "../src/shared/process-helpers";
import { runDuration } from "../src/shared/run-timing";

test("toolTitle resolves standard tools and esmrun single-effect actions", () => {
  expect(
    toolTitle({
      type: "tool",
      id: "1",
      name: "read",
      input: { path: "src/app.ts" },
      status: "completed",
    }),
  ).toEqual({ name: "read", detail: "src/app.ts" });

  expect(
    toolTitle({
      type: "tool",
      id: "2",
      name: "esmrun",
      input: { script: "view('a')" },
      details: { effects: [{ name: "view", detail: "package.json" }] },
      status: "completed",
    }),
  ).toEqual({ name: "view", detail: "package.json" });
});

test("toolTally sorts by count desc then name asc and formatProcessTally builds summary", () => {
  const steps: RunBlock[] = [
    { type: "thinking", id: "t1", text: "hmm" },
    { type: "tool", id: "b1", name: "bash", input: {}, status: "completed" },
    { type: "tool", id: "r1", name: "read", input: {}, status: "completed" },
    { type: "tool", id: "b2", name: "bash", input: {}, status: "completed" },
    { type: "tool", id: "g1", name: "grep", input: {}, status: "completed" },
    { type: "steer", id: "s1" },
  ];
  const tally = toolTally(steps);
  expect(tally).toEqual([
    { name: "bash", count: 2 },
    { name: "grep", count: 1 },
    { name: "read", count: 1 },
  ]);
  expect(processStepCount(steps)).toBe(5);
  expect(
    formatProcessTally(
      "5 steps",
      tally,
      2,
      (e) => `${e.name} ×${e.count}`,
      (c) => `+${c} more`,
    ),
  ).toBe("5 steps · bash ×2 · grep ×1 · +1 more");
});

test("shownProcessSteps filters to text notes in brief mode", () => {
  const steps: RunBlock[] = [
    { type: "thinking", id: "t1", text: "thought" },
    { type: "text", id: "n1", text: "note" },
    { type: "tool", id: "b1", name: "bash", input: {}, status: "running" },
  ];
  expect(shownProcessSteps(steps, false)).toHaveLength(3);
  expect(shownProcessSteps(steps, true)).toEqual([
    { type: "text", id: "n1", text: "note" },
  ]);
});

test("toolInputLanguage, toolInputText, fencedCode, and hasToolInput handle edge cases", () => {
  expect(toolInputLanguage("bash", "ls -la")).toBe("bash");
  expect(toolInputLanguage("read", { path: "a" })).toBe("json");
  expect(toolInputText({ a: 1 })).toBe('{\n  "a": 1\n}');
  expect(fencedCode("```js\nx\n```", "md")).toBe("````md\n```js\nx\n```\n````");
  expect(hasToolInput({})).toBe(false);
  expect(hasToolInput("")).toBe(false);
  expect(hasToolInput({ command: "ls" })).toBe(true);
});

test("savedRunLog and duration formatters produce expected output", () => {
  const reply = {
    id: "m1",
    conversationId: "c1",
    seq: 1,
    kind: "message",
    author: "agent",
    agentId: "a1",
    text: "Final answer",
    thinking: "Thought",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: 0,
    updatedAt: 0,
  } as MessageView;
  const log = savedRunLog(reply);
  expect(log.at(-1)).toEqual({
    type: "text",
    id: "answer",
    text: "Final answer",
  });
  expect(formatRunLength(65_000, false)).toBe("1m 5s");
  expect(formatRunLength(65_000, true)).toBe("1:05");
  expect(runDuration(450)).toBe("450ms");
  expect(runDuration(2500)).toBe("2.5s");
});
