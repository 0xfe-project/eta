import type { MessageView } from "@eta/client-contracts";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vitest";
import { transcriptItems } from "../../src/ext/conversation/model/items";
import { renderItem } from "../../src/ext/conversation/render";
import { TranscriptColumn } from "../../src/ext/conversation/transcript/column";
import { createStyles } from "../../src/ui/styles";
import { testConfig } from "../ui-support/config";

const ADA = { id: "agent-ada-0001", name: "Ada" };
const BEN = { id: "agent-ben-0002", name: "Ben" };

function row(patch: Partial<MessageView> = {}): MessageView {
  return {
    id: "m1",
    conversationId: "c1",
    seq: 1,
    kind: "message",
    author: "agent",
    agentId: ADA.id,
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
    ...patch,
  };
}

function draw(rows: MessageView[], width: number): string[] {
  const items = transcriptItems({
    rows,
    members: [ADA, BEN].map((agent) => ({
      agentId: agent.id,
      sessionId: null,
      lastSeq: 0,
      status: "idle" as const,
    })),
    agents: [ADA, BEN],
    kind: "group",
    sessions: new Map(),
    locale: "en",
  });
  const config = testConfig();
  const column = new TranscriptColumn(
    renderItem,
    createStyles(() => config.theme),
    () => ({
      items,
      previewLines: 5,
      theme: config.theme,
      locale: "en",
      isExpanded: () => false,
    }),
    () => ({ anchor: undefined, height: 10_000 }),
  );
  return column
    .render(width)
    .map((line) => stripVTControlCharacters(line).trimEnd());
}

const body = (lines: readonly string[]) =>
  lines
    .filter((line) => !/^[╭╰]/.test(line))
    .map((line) => line.replace(/^│ ?/, "").replace(/\s*│$/, "").trimEnd());

describe("replies of one agent in a row", () => {
  const said = (id: string, seq: number, agent: string, text: string) =>
    row({ id, seq, agentId: agent, text });
  const shown = (rows: MessageView[], width = 60) => draw(rows, width);
  const tops = (lines: string[]) =>
    lines.filter((line) => line.startsWith("╭"));
  const bottoms = (lines: string[]) =>
    lines.filter((line) => line.startsWith("╰"));

  it("share one frame with one blank line between them", () => {
    const lines = shown([
      said("m1", 1, ADA.id, "first words"),
      said("m2", 2, ADA.id, "second words"),
    ]);
    expect(tops(lines)).toHaveLength(1);
    expect(bottoms(lines)).toHaveLength(1);
    expect(body(lines)).toEqual(["first words", "", "second words"]);
  });

  it("are framed apart when another agent spoke between", () => {
    const lines = shown([
      said("m1", 1, ADA.id, "first words"),
      said("m2", 2, BEN.id, "other words"),
      said("m3", 3, ADA.id, "second words"),
    ]);
    expect(tops(lines)).toHaveLength(3);
    expect(bottoms(lines)).toHaveLength(3);
  });

  it("are framed apart around a notice line", () => {
    const lines = shown([
      said("m1", 1, ADA.id, "first words"),
      row({
        id: "m2",
        seq: 2,
        author: "system" as never,
        kind: "system",
        agentId: null,
        text: "a note",
      }),
      said("m3", 3, ADA.id, "second words"),
    ]);
    expect(tops(lines)).toHaveLength(2);
    expect(lines.join("\n")).toContain("a note");
  });

  it("do not repeat the name where there is no frame", () => {
    const lines = shown(
      [
        said("m1", 1, ADA.id, "first words"),
        said("m2", 2, ADA.id, "second words"),
      ],
      36,
    );
    expect(lines).toEqual(["● Ada", "first words", "", "second words"]);
  });

  it("join an earlier reply loaded above without changing what is below the join", () => {
    const later = said("m2", 2, ADA.id, "second words");
    const before = shown([later]);
    const after = shown([said("m1", 1, ADA.id, "first words"), later]);
    expect(after.slice(-before.length + 1)).toEqual(before.slice(1));
    expect(tops(after)).toHaveLength(1);
  });
});
