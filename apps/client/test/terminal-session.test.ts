import { expect, test } from "nsh/test";
import {
  isTerminalEventData,
  isTerminalReplayAnswer,
  REPLAY_ANSWERS_MS,
  selectOpenTerminalId,
  sliceTerminalData,
  terminalSizeParams,
} from "../src/shared/terminal-session";

test("selectOpenTerminalId skips exited terminals and prefers open preferredId", () => {
  expect(
    selectOpenTerminalId([
      { terminalId: "term-closed", open: false },
      { terminalId: "term-open-1", open: true },
      { terminalId: "term-open-2", open: true },
    ]),
  ).toBe("term-open-1");

  expect(
    selectOpenTerminalId(
      [
        { terminalId: "term-closed", open: false },
        { terminalId: "term-open-1", open: true },
        { terminalId: "term-open-2", open: true },
      ],
      "term-open-2",
    ),
  ).toBe("term-open-2");

  // Exited preferred terminal is ignored in favor of another open terminal
  expect(
    selectOpenTerminalId(
      [
        { terminalId: "term-closed", open: false },
        { terminalId: "term-open-1", open: true },
      ],
      "term-closed",
    ),
  ).toBe("term-open-1");

  // Returns undefined when all terminals have exited
  expect(
    selectOpenTerminalId([
      { terminalId: "term-1", open: false },
      { terminalId: "term-2", open: false },
    ]),
  ).toBeUndefined();
});

test("isTerminalReplayAnswer suppresses auto-replies only within replay window", () => {
  const replayedAt = 1000;
  expect(isTerminalReplayAnswer("\u001B[?62;22c", replayedAt, 1100)).toBe(true);
  expect(
    isTerminalReplayAnswer(
      "\u001B[?62;22c",
      replayedAt,
      1000 + REPLAY_ANSWERS_MS,
    ),
  ).toBe(false);
  expect(isTerminalReplayAnswer("ls\r", replayedAt, 1100)).toBe(false);
});

test("sliceTerminalData drops already-shown bytes and slices partial overlap", () => {
  expect(sliceTerminalData({ text: "hello", end: 5 }, 5)).toBeUndefined();
  expect(sliceTerminalData({ text: "hello", end: 5 }, 6)).toBeUndefined();
  expect(sliceTerminalData({ text: "hello world", end: 11 }, 5)).toEqual({
    text: " world",
    nextShown: 11,
  });
});

test("terminalSizeParams and isTerminalEventData validate inputs", () => {
  expect(terminalSizeParams(0, 24)).toEqual({});
  expect(terminalSizeParams(80, 0)).toEqual({});
  expect(terminalSizeParams(80, 24)).toEqual({ cols: 80, rows: 24 });

  expect(isTerminalEventData({ text: "ok", end: 2 })).toBe(true);
  expect(isTerminalEventData({ text: "ok" })).toBe(false);
  expect(isTerminalEventData(null)).toBe(false);
});
