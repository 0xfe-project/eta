import { expect, test } from "nsh/test";
import {
  reviewItemsOf,
  reviewKindMeta,
  reviewToneColor,
} from "../src/shared/captain-review";
import { toggleStickyRecipient } from "../src/shared/composer-recipients";

test("reviewItemsOf parses structured data.captainReview.reviews on system rows", () => {
  const items = reviewItemsOf({
    author: "system",
    text: "ignored fallback",
    data: {
      captainReview: {
        reviews: [
          {
            id: "rev-1",
            kind: "assignment_settled",
            body: "Release notes are ready.",
            data: { taskNumber: 7, agentId: "neon" },
          },
          {
            id: "rev-2",
            kind: "task_run_offline",
            body: "Runner went offline.",
            data: { taskNumber: 12 },
            detail: "Machine mac-studio disconnected.",
          },
        ],
      },
    },
  });

  expect(items).toEqual([
    {
      id: "rev-1",
      kind: "assignment_settled",
      body: "Release notes are ready.",
      data: { taskNumber: 7, agentId: "neon" },
      detail: '{\n  "taskNumber": 7,\n  "agentId": "neon"\n}',
    },
    {
      id: "rev-2",
      kind: "task_run_offline",
      body: "Runner went offline.",
      data: { taskNumber: 12 },
      detail: "Machine mac-studio disconnected.",
    },
  ]);
});

test("reviewItemsOf parses legacy <captain-review> text format and ignores non-system rows", () => {
  expect(
    reviewItemsOf({
      author: "agent",
      text: "<captain-review>\n1. [assignment_settled] Done\n</captain-review>",
      data: {},
    }),
  ).toEqual([]);

  const items = reviewItemsOf({
    author: "system",
    text: '<captain-review>\n1. [inbox_relay_waiting] Waiting for user choice.\n{"taskNumber":11,"interactionId":"int-9"}\n2. [task_stalled] Stalled on build.\n{truncated\n</captain-review>',
    data: {},
  });

  expect(items).toEqual([
    {
      id: "1:inbox_relay_waiting",
      kind: "inbox_relay_waiting",
      body: "Waiting for user choice.",
      data: { taskNumber: 11, interactionId: "int-9" },
      detail: '{"taskNumber":11,"interactionId":"int-9"}',
    },
    {
      id: "2:task_stalled",
      kind: "task_stalled",
      body: "Stalled on build.",
      data: {},
      detail: "{truncated",
    },
  ]);
});

test("reviewKindMeta and reviewToneColor resolve tones and fallback", () => {
  expect(reviewKindMeta("assignment_settled")).toEqual({
    label: "reviewSettled",
    tone: "neutral",
  });
  expect(reviewToneColor("neutral")).toBe("faint");

  expect(reviewKindMeta("inbox_relay_waiting")).toEqual({
    label: "reviewWaiting",
    tone: "attention",
  });
  expect(reviewToneColor("attention")).toBe("warning");

  expect(reviewKindMeta("task_run_offline")).toEqual({
    label: "reviewOffline",
    tone: "danger",
  });
  expect(reviewToneColor("danger")).toBe("red");

  expect(reviewKindMeta("task_in_review")).toEqual({
    label: "reviewTaskInReview",
    tone: "neutral",
  });
  expect(reviewKindMeta("unknown_kind")).toEqual({
    label: "reviewOther",
    tone: "neutral",
  });
});

test("toggleStickyRecipient toggles members and clears back to undefined", () => {
  expect(toggleStickyRecipient([], "neon")).toEqual(["neon"]);
  expect(toggleStickyRecipient(["neon"], "gold")).toEqual(["neon", "gold"]);
  expect(toggleStickyRecipient(["neon", "gold"], "neon")).toEqual(["gold"]);
  expect(toggleStickyRecipient(["gold"], "gold")).toBeUndefined();
});
