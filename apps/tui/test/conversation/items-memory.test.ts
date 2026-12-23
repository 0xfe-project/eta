/**
 * What the transcript's items are made of is remembered between builds. Each case changes one
 * input while the row objects stay the same, and the items have to follow it.
 */
import type { MemberView, MessageView } from "@eta/client-contracts";
import type { TranscriptItem } from "../../src/ext/conversation/contract";
import type { ItemsInput } from "../../src/ext/conversation/model/items";
import { describe, expect, it } from "vitest";
import { transcriptItems } from "../../src/ext/conversation/model/items";
import { reply, row } from "./pane";

const member = (agentId: string): MemberView => ({
  agentId,
  sessionId: `s-${agentId}`,
  lastSeq: 0,
  status: "idle",
});

const AGENTS = [{ id: "a1", name: "Ada" }];

const input = (patch: Partial<ItemsInput>): ItemsInput => ({
  rows: [],
  members: [member("a1")],
  agents: AGENTS,
  kind: "group",
  sessions: new Map(),
  locale: "en",
  ...patch,
});

const textsOf = (items: readonly TranscriptItem[]) =>
  items
    .flatMap((item) => ("text" in item ? [item.text] : [item.kind]))
    .join("\n");

const failed = (seq: number) =>
  reply(seq, "a1", { status: "failed", text: "boom" });

const retried = (items: readonly TranscriptItem[]) =>
  items.flatMap((item) =>
    item.kind === "outcome" && item.retry === true ? [item.key] : [],
  );

describe("items of rows that did not change", () => {
  it("are the same objects when only a session changed", () => {
    const rows = [row(1), reply(2, "a1")];
    const before = transcriptItems(input({ rows }));
    const after = transcriptItems(input({ rows, sessions: new Map() }));
    expect(after).toHaveLength(before.length);
    after.forEach((item, at) => expect(item).toBe(before[at]));
  });

  it("are the same objects when rows are added after them", () => {
    const first = [row(1), reply(2, "a1")];
    const before = transcriptItems(input({ rows: first }));
    const after = transcriptItems(input({ rows: [...first, row(3)] }));
    before.forEach((item, at) => expect(after[at]).toBe(item));
  });

  it("are written again in another language", () => {
    const rows = [reply(1, "a1", { status: "queued" })];
    const english = textsOf(transcriptItems(input({ rows })));
    const chinese = textsOf(transcriptItems(input({ rows, locale: "zh" })));
    expect(chinese).not.toBe(english);
    expect(textsOf(transcriptItems(input({ rows })))).toBe(english);
  });

  it("follow a new name of the agent", () => {
    const rows = [reply(1, "a1")];
    const members = [member("a1"), member("a2")];
    const named = (name: string) =>
      transcriptItems(
        input({ rows, members, agents: [{ id: "a1", name }] }),
      ).find((item) => item.kind === "author");
    expect(named("Ada")).toMatchObject({ name: "Ada" });
    expect(named("Grace")).toMatchObject({ name: "Grace" });
  });

  it("gain the author line when a second member joins", () => {
    const rows = [reply(1, "a1")];
    const kinds = (members: MemberView[]) =>
      transcriptItems(input({ rows, members })).map((item) => item.kind);
    expect(kinds([member("a1")])).toEqual(["text"]);
    expect(kinds([member("a1"), member("a2")])).toEqual(["author", "text"]);
  });

  it("fold and unfold their steps", () => {
    const rows = [
      reply(1, "a1", {
        data: {
          activity: [
            {
              id: "t1",
              name: "bash",
              input: { command: "ls" },
              output: "",
              status: "completed",
            },
          ],
        },
      }),
    ];
    const kinds = (stepsOpen?: (key: string) => boolean) =>
      transcriptItems(input({ rows, stepsOpen })).map((item) => item.kind);
    const folded = kinds(() => false);
    const open = kinds(() => true);
    expect(open.length).toBeGreaterThan(folded.length);
    expect(kinds(() => false)).toEqual(folded);
    expect(kinds()).not.toContain("steps");
  });

  it("say a draft was decided once the deciding row is there", () => {
    const draft = row(1, {
      kind: "task_card",
      author: "agent",
      agentId: "a1",
      data: { number: 1, title: "Ship" },
    });
    const before = textsOf(transcriptItems(input({ rows: [draft] })));
    const decided = row(2, {
      kind: "system",
      author: "system",
      data: { event: "task_draft_decided", draftId: "m1", outcome: "created" },
    });
    const after = textsOf(transcriptItems(input({ rows: [draft, decided] })));
    expect(after).not.toBe(before);
    expect(textsOf(transcriptItems(input({ rows: [draft] })))).toBe(before);
  });

  it("say a proposal was decided once the outcome row is there", () => {
    const proposal = row(1, {
      kind: "system",
      author: "system",
      data: {
        event: "captain_proposal",
        kind: "create_group",
        operationId: "op-1",
        proposal: { name: "Launch" },
      },
    });
    const outcome = row(2, {
      author: "system",
      data: {
        captainOutcome: {
          operationId: "op-1",
          kind: "create_group",
          status: "applied",
        },
      },
    });
    const text = (rows: MessageView[]) =>
      textsOf(transcriptItems(input({ rows })));
    expect(text([proposal])).toContain("waiting for your confirmation");
    expect(text([proposal, outcome])).toContain("confirmed");
    expect(text([proposal, outcome])).not.toContain("waiting");
  });

  it("follow the conversation's kind when it arrives after the rows", () => {
    const rows = [reply(1, "a1")];
    const members = [member("a1"), member("a2")];
    const kinds = (kind: ItemsInput["kind"]) =>
      transcriptItems(input({ rows, members, kind })).map((item) => item.kind);
    const unknown = kinds(undefined);
    const group = kinds("group");
    expect(group).not.toEqual(unknown);
    expect(kinds(undefined)).toEqual(unknown);
  });

  it("name the review key that is bound now", () => {
    const rows = [
      row(1, {
        kind: "task_draft",
        author: "agent",
        agentId: "a1",
        data: { title: "Ship" },
      }),
    ];
    const at = (reviewKey: string) =>
      textsOf(transcriptItems(input({ rows, reviewKey })));
    expect(at("alt+r")).toContain("alt+r");
    expect(at("alt+x")).toContain("alt+x");
  });

  it("move the /retry offer to the newest failed reply", () => {
    const first = [row(1), failed(2)];
    expect(retried(transcriptItems(input({ rows: first })))).toEqual([
      "m2:outcome",
    ]);
    expect(
      retried(transcriptItems(input({ rows: [...first, failed(3)] }))),
    ).toEqual(["m3:outcome"]);
  });

  it("show a message put into their turn once it arrives", () => {
    const first: MessageView[] = [row(1)];
    transcriptItems(input({ rows: first }));
    const after = transcriptItems(
      input({ rows: [...first, row(2, { data: { into: "m1" } })] }),
    );
    expect(after.map((item) => item.key)).toEqual(["m1", "m2:inserted", "m2"]);
  });

  it("are only those of the new window after a restart", () => {
    transcriptItems(input({ rows: [row(1), row(2)] }));
    const after = transcriptItems(input({ rows: [row(201), row(202)] }));
    expect(after.map((item) => item.key)).toEqual(["m201", "m202"]);
  });
});
