import type { ConversationWatchView } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  formatWatchDuration,
  groupWatchesByTurnMessageId,
  replyWatchesTriggerText,
  watchHasTimingDetails,
  watchRowInlineStatus,
  watchTimingDetails,
} from "../src/shared/active-watches";

const baseWatch: ConversationWatchView = {
  id: "w-1",
  agentId: "a-1",
  turnMessageId: null,
  mode: "timer",
  summary: "Check staging",
  phaseLabel: "wake at 12:00",
  createdAt: 1_000_000,
  deadlineAt: 1_000_000 + 6_480_000,
  lastCheckedAt: null,
  nextCheckAt: 1_000_000 + 6_480_000,
};

test("formats durations cleanly across seconds, minutes, hours, and due-now", () => {
  expect(formatWatchDuration(0)).toBeNull();
  expect(formatWatchDuration(-5_000)).toBeNull();
  expect(formatWatchDuration(12_000)).toBe("12s");
  expect(formatWatchDuration(60_000)).toBe("1m");
  expect(formatWatchDuration(252_000)).toBe("4m");
  expect(formatWatchDuration(252_000, { showSecondsUnder10m: true })).toBe(
    "4m 12s",
  );
  expect(formatWatchDuration(605_000, { showSecondsUnder10m: true })).toBe(
    "10m",
  );
  expect(formatWatchDuration(3_600_000)).toBe("1h");
  expect(formatWatchDuration(6_480_000)).toBe("1h 48m");
});

test("shows inline countdown only for timer mode and progressive status for polling/event watches", () => {
  expect(watchHasTimingDetails(baseWatch)).toBe(false);
  expect(watchRowInlineStatus(baseWatch, 1_000_000)).toEqual({
    text: "1h 48m left",
    tone: "muted",
    mono: true,
  });
  expect(
    watchRowInlineStatus(
      { ...baseWatch, nextCheckAt: 1_000_000 + 252_000 },
      1_000_000,
    ),
  ).toEqual({
    text: "4m 12s left",
    tone: "muted",
    mono: true,
  });
  expect(watchRowInlineStatus(baseWatch, 1_000_000 + 6_500_000)).toEqual({
    text: "due now",
    tone: "muted",
    mono: true,
  });
  expect(watchTimingDetails(baseWatch, 1_000_000)).toEqual([]);

  const pollingWatch: ConversationWatchView = {
    ...baseWatch,
    mode: "declarative",
    currentState: "ci",
    phaseLabel: "CI running",
    intervalMs: 60_000,
    consecutiveFailures: 0,
    lastError: null,
    nextCheckAt: 1_000_000 + 45_000,
    deadlineAt: 1_000_000 + 6_480_000,
  };
  expect(watchHasTimingDetails(pollingWatch)).toBe(true);
  expect(watchRowInlineStatus(pollingWatch, 1_000_000)).toEqual({
    text: "CI running",
    tone: "muted",
    mono: false,
  });
  expect(watchTimingDetails(pollingWatch, 1_000_000)).toEqual([
    {
      text: "Every 1m · Next check in 45s",
      tone: "muted",
      mono: true,
    },
    {
      text: "Expires in 1h 48m",
      tone: "muted",
      mono: true,
    },
  ]);

  const eventWatch: ConversationWatchView = {
    ...baseWatch,
    mode: "event",
    currentState: "waiting",
    phaseLabel: null,
    intervalMs: null,
  };
  expect(watchRowInlineStatus(eventWatch, 1_000_000)).toEqual({
    text: "waiting",
    tone: "muted",
    mono: false,
  });
  expect(
    watchRowInlineStatus({ ...eventWatch, currentState: undefined }, 1_000_000),
  ).toEqual({
    text: "Waiting",
    tone: "muted",
    mono: false,
  });
  expect(watchTimingDetails(eventWatch, 1_000_000)).toEqual([
    {
      text: "Wakes on event · Expires in 1h 48m",
      tone: "muted",
      mono: true,
    },
  ]);

  const failingWatch: ConversationWatchView = {
    ...pollingWatch,
    phaseLabel: "Health probe",
    intervalMs: 30_000,
    consecutiveFailures: 2,
    lastError: "HTTP 502 Bad Gateway",
    nextCheckAt: 1_000_000 + 120_000,
    deadlineAt: 1_000_000 + 3_600_000,
  };
  expect(watchRowInlineStatus(failingWatch, 1_000_000)).toEqual({
    text: "Backing off",
    tone: "warningInk",
    mono: false,
  });
  expect(watchTimingDetails(failingWatch, 1_000_000)).toEqual([
    {
      text: "Health probe · 2 failed checks · backing off",
      tone: "red",
      mono: true,
    },
    {
      text: "HTTP 502 Bad Gateway",
      tone: "red",
      mono: true,
      lines: 2,
    },
    {
      text: "Next check in 2m",
      tone: "muted",
      mono: true,
    },
    {
      text: "Expires in 1h",
      tone: "muted",
      mono: true,
    },
  ]);
});

test("formats reply trigger labels and groups watches by turnMessageId newest-first", () => {
  expect(replyWatchesTriggerText(1)).toBe("1 trigger running");
  expect(replyWatchesTriggerText(3)).toBe("3 triggers running");

  const watches: ConversationWatchView[] = [
    { ...baseWatch, id: "w-unattached", turnMessageId: null, createdAt: 500 },
    { ...baseWatch, id: "w-1", turnMessageId: "reply-1", createdAt: 1000 },
    { ...baseWatch, id: "w-2", turnMessageId: "reply-1", createdAt: 2000 },
    { ...baseWatch, id: "w-3", turnMessageId: "reply-1", createdAt: 3000 },
    { ...baseWatch, id: "w-other", turnMessageId: "reply-2", createdAt: 1500 },
  ];

  const grouped = groupWatchesByTurnMessageId(watches);
  expect([...grouped.keys()]).toEqual(["reply-1", "reply-2"]);
  expect(grouped.get("reply-1")?.map((w) => w.id)).toEqual([
    "w-3",
    "w-2",
    "w-1",
  ]);
  expect(grouped.get("reply-2")?.map((w) => w.id)).toEqual(["w-other"]);
});
