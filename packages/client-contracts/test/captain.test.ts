import type { MessageView } from "../src/index";
import { describe, expect, it } from "vitest";
import {
  captainOutcomeOperationId,
  captainProposalOf,
  isAgentNotice,
  isCaptainOutcome,
  isCaptainReview,
  isHiddenFromQueue,
  isWatchWake,
} from "../src/index";

const OPERATION = "6f1c2a3b-0d4e-4f5a-8b6c-7d8e9f0a1b2c";

const message = (fields: Partial<MessageView>): MessageView => ({
  id: "m1",
  conversationId: "c1",
  seq: 1,
  kind: "message",
  author: "system",
  agentId: null,
  text: "",
  thinking: "",
  status: "done",
  revision: 1,
  mentions: [],
  rootMessageId: null,
  replyToId: null,
  data: {},
  createdAt: 0,
  updatedAt: 0,
  ...fields,
});

describe("the message that tells Captain how a proposal ended", () => {
  it.each(["captainOutcome", "captainGroupOutcome", "captainAgentOutcome"])(
    "is known by its mark, %s included",
    (key) => {
      const marked = message({
        text: "anything",
        data: { [key]: { operationId: OPERATION, status: "applied" } },
      });
      expect(isCaptainOutcome(marked)).toBe(true);
      expect(isCaptainOutcome({ ...marked, author: "user" })).toBe(false);
      expect(isCaptainOutcome({ ...marked, kind: "system" })).toBe(false);
    },
  );

  it.each([
    `Your proposed group "Launch" (operation ${OPERATION}) was confirmed by the user and created.\nconversationId: c2`,
    `Your proposed group "a "quoted" name" (operation ${OPERATION}) was rejected by the user. Nothing was created.`,
    `Your proposed group "Launch" (operation ${OPERATION}) was confirmed by the user, but creating it failed: boom. Nothing was created.`,
  ])("is known by its opening when written before the mark: %s", (text) => {
    expect(isCaptainOutcome(message({ text }))).toBe(true);
  });

  it("is only ever a system message", () => {
    const text = `Your proposed group "Launch" (operation ${OPERATION}) was rejected by the user.`;
    expect(isCaptainOutcome(message({ author: "user", text }))).toBe(false);
    expect(
      isCaptainOutcome(message({ author: "agent", agentId: "a1", text })),
    ).toBe(false);
    expect(isCaptainOutcome(message({ kind: "system", text }))).toBe(false);
    expect(isCaptainOutcome(message({ text: `Quoting it: ${text}` }))).toBe(
      false,
    );
    expect(
      isCaptainOutcome(
        message({ text: "<captain-review>\n</captain-review>" }),
      ),
    ).toBe(false);
    expect(isCaptainOutcome(message({ text: "hi" }))).toBe(false);
  });

  it.each(["captainOutcome", "captainGroupOutcome", "captainAgentOutcome"])(
    "reads operationId from %s",
    (key) => {
      expect(
        captainOutcomeOperationId(
          message({
            data: { [key]: { operationId: OPERATION, status: "applied" } },
          }),
        ),
      ).toBe(OPERATION);
      expect(
        captainOutcomeOperationId(
          message({ data: { [key]: { status: "applied" } } }),
        ),
      ).toBeUndefined();
    },
  );

  it("reads operationId from legacy opening text and ignores non-system or non-message rows", () => {
    const text = `Your proposed group "Launch" (operation ${OPERATION}) was confirmed by the user and created.`;
    expect(captainOutcomeOperationId(message({ text }))).toBe(OPERATION);
    expect(
      captainOutcomeOperationId(message({ author: "user", text })),
    ).toBeUndefined();
    expect(
      captainOutcomeOperationId(message({ kind: "system", text })),
    ).toBeUndefined();
    expect(
      captainOutcomeOperationId(message({ text: "hello" })),
    ).toBeUndefined();
  });
});

describe("a Captain review prompt row", () => {
  it("matches structured data.captainReview or <captain-review> tags on system messages only", () => {
    expect(
      isCaptainReview(
        message({ data: { captainReview: { reviewIds: ["r1"] } } }),
      ),
    ).toBe(true);
    expect(
      isCaptainReview(
        message({
          text: "<captain-review>\n1. [task_stalled] stalled\n</captain-review>",
        }),
      ),
    ).toBe(true);
    expect(
      isCaptainReview(
        message({
          author: "user",
          data: { captainReview: { reviewIds: ["r1"] } },
        }),
      ),
    ).toBe(false);
    expect(
      isCaptainReview(
        message({
          kind: "system",
          text: "<captain-review>\n1. [task_stalled] stalled\n</captain-review>",
        }),
      ),
    ).toBe(false);
    expect(
      isCaptainReview(message({ text: "unclosed <captain-review>" })),
    ).toBe(false);
    expect(isCaptainReview(message({ text: "plain system message" }))).toBe(
      false,
    );
  });
});

describe("a held message that is a notice for an agent", () => {
  it("is a proposal outcome or a review prompt, never a channel's message or a person's", () => {
    expect(
      isAgentNotice(
        message({
          data: {
            captainOutcome: {
              operationId: OPERATION,
              kind: "create_group",
              status: "rejected",
            },
          },
        }),
      ),
    ).toBe(true);
    expect(
      isAgentNotice(
        message({ data: { captainReview: { reviewIds: ["r1"] } } }),
      ),
    ).toBe(true);
    expect(
      isAgentNotice(
        message({
          text: "[Telegram] Lin: hi",
          data: { channel: { channelId: "c1", platform: "telegram" } },
        }),
      ),
    ).toBe(false);
    expect(isAgentNotice(message({ author: "user", text: "hi" }))).toBe(false);
  });
});

describe("a held message the queue above the composer leaves out", () => {
  it("is one Captain wrote or a notice for an agent, never a person's, a channel's or another agent's", () => {
    expect(
      isHiddenFromQueue(
        message({
          author: "captain",
          agentId: "captain",
          text: "@Ada please review the docs",
        }),
      ),
    ).toBe(true);
    expect(
      isHiddenFromQueue(
        message({ data: { captainReview: { reviewIds: ["r1"] } } }),
      ),
    ).toBe(true);
    expect(isHiddenFromQueue(message({ author: "user", text: "hi" }))).toBe(
      false,
    );
    expect(
      isHiddenFromQueue(
        message({
          text: "[Telegram] Lin: hi",
          data: { channel: { channelId: "c1", platform: "telegram" } },
        }),
      ),
    ).toBe(false);
    expect(
      isHiddenFromQueue(
        message({
          text: "Your non-blocking external wait is over.",
          data: { event: "watch_wake" },
        }),
      ),
    ).toBe(true);
    expect(
      isWatchWake(
        message({
          text: "Your non-blocking external wait is over.",
          data: { event: "watch_wake" },
        }),
      ),
    ).toBe(true);
    expect(
      isWatchWake(
        message({
          author: "user",
          data: { event: "watch_wake" },
        }),
      ),
    ).toBe(false);
    expect(
      isHiddenFromQueue(
        message({ author: "agent", agentId: "bo", text: "@Ada over to you" }),
      ),
    ).toBe(false);
  });
});

describe("a proposal card's row", () => {
  const proposal = { name: "Launch" };

  it("is read for any kind", () => {
    expect(
      captainProposalOf(
        message({
          kind: "system",
          data: {
            event: "captain_proposal",
            kind: "create_thing",
            operationId: OPERATION,
            proposal,
          },
        }),
      ),
    ).toEqual({ kind: "create_thing", operationId: OPERATION, proposal });
  });

  it.each([
    ["captain_group_proposal", "create_group"],
    ["captain_agent_proposal", "create_agent"],
  ])("is read from the older event %s as %s", (event, kind) => {
    expect(
      captainProposalOf(
        message({
          kind: "system",
          data: { event, operationId: OPERATION, proposal },
        }),
      ),
    ).toEqual({ kind, operationId: OPERATION, proposal });
  });

  it("is nothing for another row, or one missing what a card needs", () => {
    for (const data of [
      {},
      { event: "steward", to: "a1" },
      { event: "captain_proposal", operationId: OPERATION, proposal },
      { event: "captain_proposal", kind: "create_group", proposal },
      { event: "captain_group_proposal", operationId: OPERATION },
    ])
      expect(
        captainProposalOf(message({ kind: "system", data })),
        JSON.stringify(data),
      ).toBeUndefined();
  });
});
