import type { RunBlock } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { createdTaskRefs } from "../src/shared/chat-helpers";

test("createdTaskRefs extracts structured id and number from completed create_task tool calls", () => {
  const steps: RunBlock[] = [
    {
      type: "tool",
      id: "t1",
      name: "create_task",
      input: { title: "First task" },
      output: 'Created task #101 "First task".',
      details: { id: "task-101", number: 101 },
      status: "completed",
    },
  ];

  expect(createdTaskRefs(steps)).toEqual([{ id: "task-101", number: 101 }]);
});

test("createdTaskRefs handles MCP-prefixed create_task tool names", () => {
  const steps: RunBlock[] = [
    {
      type: "tool",
      id: "t1",
      name: "mcp__eta__create_task",
      input: {},
      details: { id: "task-1", number: 1 },
      status: "completed",
    },
    {
      type: "tool",
      id: "t2",
      name: "eta__create_task",
      input: {},
      details: { id: "task-2", number: 2 },
      status: "completed",
    },
    {
      type: "tool",
      id: "t3",
      name: "eta___create_task",
      input: {},
      details: { id: "task-3", number: 3 },
      status: "completed",
    },
  ];

  expect(createdTaskRefs(steps)).toEqual([
    { id: "task-1", number: 1 },
    { id: "task-2", number: 2 },
    { id: "task-3", number: 3 },
  ]);
});

test("createdTaskRefs falls back to parsing Created task #N from tool output text", () => {
  const steps: RunBlock[] = [
    {
      type: "tool",
      id: "t1",
      name: "mcp__eta__create_task",
      input: {},
      output: 'Created task #42 "External runtime task", executed by Neon.',
      status: "completed",
    },
  ];

  expect(createdTaskRefs(steps)).toEqual([{ number: 42 }]);
});

test("createdTaskRefs ignores failed, running, and unrelated tool calls", () => {
  const steps: RunBlock[] = [
    {
      type: "tool",
      id: "t1",
      name: "create_task",
      input: {},
      output: 'Created task #10 "Should be ignored"',
      details: { id: "task-10", number: 10 },
      status: "failed",
    },
    {
      type: "tool",
      id: "t2",
      name: "create_task",
      input: {},
      details: { id: "task-11", number: 11 },
      status: "running",
    },
    {
      type: "tool",
      id: "t3",
      name: "update_task",
      input: {},
      details: { id: "task-12", number: 12 },
      status: "completed",
    },
    {
      type: "tool",
      id: "t4",
      name: "create_task",
      input: {},
      output: 'Created task #13 "Kept"',
      details: { id: "task-13", number: 13 },
      status: "completed",
    },
  ];

  expect(createdTaskRefs(steps)).toEqual([{ id: "task-13", number: 13 }]);
});

test("createdTaskRefs deduplicates task references in order by id and number", () => {
  const steps: RunBlock[] = [
    {
      type: "tool",
      id: "t1",
      name: "create_task",
      input: {},
      details: { id: "task-1", number: 1 },
      status: "completed",
    },
    {
      type: "tool",
      id: "t2",
      name: "mcp__eta__create_task",
      input: {},
      details: { id: "task-1", number: 1 },
      status: "completed",
    },
    {
      type: "tool",
      id: "t3",
      name: "create_task",
      input: {},
      output: 'Created task #1 "Duplicate by number"',
      status: "completed",
    },
    {
      type: "tool",
      id: "t4",
      name: "create_task",
      input: {},
      details: { id: "task-2", number: 2 },
      status: "completed",
    },
  ];

  expect(createdTaskRefs(steps)).toEqual([
    { id: "task-1", number: 1 },
    { id: "task-2", number: 2 },
  ]);
});
