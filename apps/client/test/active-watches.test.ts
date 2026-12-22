import type { ConversationWatchView } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  formatWatchDuration,
  groupWatchesByTurnMessageId,
  replyWatchesTriggerText,
  watchRowCountdownText,
  watchSummaryHeaderText,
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

test("formats timer vs polling countdown text", () => {
  expect(watchRowCountdownText(baseWatch, 1_000_000)).toBe("1h 48m left");
  expect(
    watchRowCountdownText(
      { ...baseWatch, nextCheckAt: 1_000_000 + 252_000 },
      1_000_000,
    ),
  ).toBe("4m 12s left");
  expect(
    watchRowCountdownText(
      {
        ...baseWatch,
        mode: "declarative",
        nextCheckAt: 1_000_000 + 30_000,
        deadlineAt: 1_000_000 + 6_480_000,
      },
      1_000_000,
    ),
  ).toBe("1h 48m left");
  expect(watchRowCountdownText(baseWatch, 1_000_000 + 6_500_000)).toBe(
    "due now",
  );
});

test("computes collapsed summary header from soonest watch", () => {
  const watches: ConversationWatchView[] = [
    baseWatch,
    {
      ...baseWatch,
      id: "w-2",
      mode: "declarative",
      nextCheckAt: 1_000_000 + 240_000,
      deadlineAt: 1_000_000 + 3_600_000,
    },
  ];
  expect(watchSummaryHeaderText(watches, 1_000_000)).toBe(
    "2 active waits · next in 4m",
  );
  expect(
    watchSummaryHeaderText(
      [{ ...baseWatch, nextCheckAt: 1_000_000 - 1_000 }, watches[1]!],
      1_000_000,
    ),
  ).toBe("2 active waits · due now");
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
