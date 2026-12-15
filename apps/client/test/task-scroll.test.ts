import { expect, test } from "nsh/test";
import {
  createScrollRestore,
  createTaskScrollMemory,
} from "../src/pages/tasks/task-scroll";

// #1399: the task detail remembers where each task was being read, so going to
// another task and back lands where the reader left off. A task never read
// starts at the top, and a position the content no longer reaches settles at
// the content's end.

test("a task with nothing remembered has no restore target", () => {
  const memory = createTaskScrollMemory();
  const restore = createScrollRestore(memory, "t1");
  expect(restore.target()).toBeUndefined();
});

test("the last offset a task was scrolled to is what it restores to", () => {
  const memory = createTaskScrollMemory();
  const restore = createScrollRestore(memory, "t1");
  restore.onScroll(420);
  restore.onScroll(760);
  expect(createScrollRestore(memory, "t1").target()).toBe(760);
});

test("each task remembers its own position", () => {
  const memory = createTaskScrollMemory();
  createScrollRestore(memory, "a").onScroll(100);
  createScrollRestore(memory, "b").onScroll(900);
  expect(createScrollRestore(memory, "a").target()).toBe(100);
  expect(createScrollRestore(memory, "b").target()).toBe(900);
});

test("only a bounded number of tasks keep their position, the oldest first out", () => {
  const memory = createTaskScrollMemory({ limit: 3 });
  for (const id of ["a", "b", "c", "d"])
    createScrollRestore(memory, id).onScroll(1);
  expect(createScrollRestore(memory, "a").target()).toBeUndefined();
  expect(createScrollRestore(memory, "b").target()).toBe(1);
  // Re-reading a task keeps it: it is remembered again, not forgotten as old.
  createScrollRestore(memory, "b").onScroll(2);
  createScrollRestore(memory, "e").onScroll(1);
  expect(createScrollRestore(memory, "b").target()).toBe(2);
  expect(createScrollRestore(memory, "c").target()).toBeUndefined();
});

test("a remembered position is scrolled to when the content lays out", () => {
  const memory = createTaskScrollMemory();
  createScrollRestore(memory, "t1").onScroll(500);
  const restore = createScrollRestore(memory, "t1");
  const scrolledTo: number[] = [];
  restore.onLayout((offset) => scrolledTo.push(offset));
  expect(scrolledTo).toEqual([500]);
});

test("a task with nothing remembered scrolls nowhere on layout", () => {
  const memory = createTaskScrollMemory();
  const restore = createScrollRestore(memory, "t1");
  const scrolledTo: number[] = [];
  restore.onLayout((offset) => scrolledTo.push(offset));
  expect(scrolledTo).toEqual([]);
});

test("a scroll that reaches the remembered position ends the restore", () => {
  const memory = createTaskScrollMemory();
  createScrollRestore(memory, "t1").onScroll(500);
  const restore = createScrollRestore(memory, "t1");
  restore.onLayout(() => {});
  restore.onScroll(500);
  // The restore is over: reading on from there is remembered again.
  restore.onScroll(640);
  expect(createScrollRestore(memory, "t1").target()).toBe(640);
});

test("while restoring, the clamped bottom of still-short content is not taken for the reader's position", () => {
  const memory = createTaskScrollMemory();
  createScrollRestore(memory, "t1").onScroll(2000);
  const restore = createScrollRestore(memory, "t1");
  restore.onLayout(() => {});
  // The timeline has not arrived yet: the area stands at what it can reach.
  restore.onScroll(120);
  expect(createScrollRestore(memory, "t1").target()).toBe(2000);
});

test("a restore whose content settles short of the position gives up and reads on from there", () => {
  const memory = createTaskScrollMemory();
  createScrollRestore(memory, "t1").onScroll(2000);
  const restore = createScrollRestore(memory, "t1");
  restore.onLayout(() => {});
  restore.onScroll(120);
  restore.onScroll(120);
  restore.onScroll(80);
  // The reader takes over from where the content allows; what they read is kept.
  expect(createScrollRestore(memory, "t1").target()).toBe(80);
});

test("a restore keeps aiming while the content is still growing toward it", () => {
  const memory = createTaskScrollMemory();
  createScrollRestore(memory, "t1").onScroll(2000);
  const restore = createScrollRestore(memory, "t1");
  restore.onLayout(() => {});
  restore.onScroll(120);
  // The content grew; the area is aiming again.
  restore.onLayout(() => {});
  restore.onScroll(1500);
  expect(createScrollRestore(memory, "t1").target()).toBe(2000);
  restore.onLayout(() => {});
  restore.onScroll(2000);
  restore.onScroll(2200);
  expect(createScrollRestore(memory, "t1").target()).toBe(2200);
});
