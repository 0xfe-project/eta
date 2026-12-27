import type { RunBlock } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  memberFaceState,
  replyFaceState,
  taskFaceState,
} from "../src/shared/avatar-state";

const text: RunBlock = { type: "text", id: "t", text: "Reading the limiter." };
const thinking: RunBlock = { type: "thinking", id: "k", text: "Which file?" };
const tool: RunBlock = {
  type: "tool",
  id: "c",
  name: "read",
  input: "a.ts",
  status: "running",
};
const steer = { type: "steer", id: "s", text: "Hurry" } as RunBlock;

test("a member's face acts out its status, and thinks while its context is compacted", () => {
  expect(memberFaceState("idle")).toBe("idle");
  expect(memberFaceState("queued")).toBe("queued");
  expect(memberFaceState("working")).toBe("working");
  expect(memberFaceState("waiting_for_input")).toBe("waiting");
  expect(memberFaceState("stopping")).toBe("stopping");
  expect(memberFaceState("idle", true)).toBe("thinking");
});

test("a working reply's face follows its newest step", () => {
  expect(replyFaceState("working", [])).toBe("thinking");
  expect(replyFaceState("working", [thinking])).toBe("thinking");
  expect(replyFaceState("working", [thinking, tool])).toBe("working");
  expect(replyFaceState("working", [tool, text])).toBe("streaming");
  expect(replyFaceState("working", [tool, steer])).toBe("working");
});

test("a reply held up shows why, whatever its steps", () => {
  expect(replyFaceState("queued", [tool])).toBe("queued");
  expect(replyFaceState("waiting_for_input", [tool])).toBe("waiting");
  expect(replyFaceState("stopping", [text])).toBe("stopping");
  expect(replyFaceState("done", [text])).toBe("idle");
});

test("a task's executor is stuck while the task is, and rests once it moves on or is archived", () => {
  expect(taskFaceState({ status: "blocked" })).toBe("blocked");
  expect(taskFaceState({ status: "in_progress" })).toBe("idle");
  expect(taskFaceState({ status: "in_review" })).toBe("idle");
  expect(taskFaceState({ status: "blocked", archivedAt: 1 })).toBe("idle");
});
