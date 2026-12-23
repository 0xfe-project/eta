import type { EntriesInput } from "../../src/ext/palette/entries";
import { describe, expect, it } from "vitest";
import { paletteEntries } from "../../src/ext/palette/entries";
import { section, summary } from "./world";

const input = (
  conversations: ReturnType<typeof summary>[],
  more: Partial<EntriesInput> = {},
): EntriesInput => ({
  query: "",
  state: {
    status: "open",
    ops: [],
    mounted: [],
    targets: {
      agents: section({ list: [{ id: "a1", name: "Ada" }] }),
      conversations: section({ list: conversations }),
    },
    missing: {},
    error: undefined,
  },
  locale: "en",
  commands: [],
  recent: [],
  front: undefined,
  search: { phase: "idle", hits: [] },
  bold: (text) => `<${text}>`,
  pending: [],
  ...more,
});

const labels = (made: ReturnType<typeof paletteEntries>) =>
  made.items.map((item) =>
    "heading" in item
      ? `# ${item.heading}`
      : `${item.label}${item.tag === undefined ? "" : ` [${item.tag}]`}`,
  );

describe("the palette's entries", () => {
  it("has nothing to list without conversations", () => {
    expect(paletteEntries(input([])).items).toEqual([]);
  });

  it("orders recent conversations, the ones used first, the one in front after the others used", () => {
    const list = [
      summary("a", "Alpha", { updatedAt: 1 }),
      summary("b", "Beta", { updatedAt: 2 }),
      summary("c", "Gamma", { updatedAt: 3 }),
    ];
    expect(labels(paletteEntries(input(list)))).toEqual([
      "# Conversations",
      "Gamma",
      "Beta",
      "Alpha",
    ]);
    expect(
      labels(paletteEntries(input(list, { recent: ["c", "a"], front: "c" }))),
    ).toEqual(["# Conversations", "Alpha", "Beta", "Gamma"]);
  });

  it("marks what is running and unread, and leaves archived ones out until asked for", () => {
    const list = [
      summary("a", "Alpha", {
        unread: 2,
        participants: [
          { agentId: "a1", status: "working", sessionId: null } as never,
        ],
      }),
      summary("z", "Alpha archive", { archived: true }),
    ];
    expect(labels(paletteEntries(input(list)))).toEqual([
      "# Conversations",
      "Alpha [running · 2 unread]",
    ]);
    expect(labels(paletteEntries(input(list, { query: "alp" })))).toEqual([
      "# Conversations",
      "<Alp>ha [running · 2 unread]",
      "<Alp>ha archive [archived]",
    ]);
  });

  it("tells same names apart by steward, then id, and leaves a unique name alone", () => {
    const list = [
      summary("aaaaaa11", "Room", { stewardId: "a1", updatedAt: 3 }),
      summary("bbbbbb22", "Room", { updatedAt: 2 }),
      summary("cccccc33", "Hall", { stewardId: "a1" }),
    ];
    expect(labels(paletteEntries(input(list)))).toEqual([
      "# Conversations",
      "Room (Ada)",
      "Room (bbbbbb)",
      "Hall",
    ]);
  });

  it("puts the more recently used first when two match alike, and matches wide and emoji names", () => {
    const list = [
      summary("a", "🚀 发布群", { updatedAt: 1 }),
      summary("b", "🚀 发布群组", { updatedAt: 2 }),
      summary("c", "Other", { updatedAt: 3 }),
    ];
    expect(labels(paletteEntries(input(list, { query: "发布" })))).toEqual([
      "# Conversations",
      "🚀 <发布>群组",
      "🚀 <发布>群",
    ]);
    expect(labels(paletteEntries(input(list, { query: "🚀" })))[1]).toBe(
      "<🚀> 发布群组",
    );
  });

  it("lists only commands after a slash and carries the arguments typed", () => {
    const command = (name: string) => ({
      name,
      args: [],
      summary: { en: `does ${name}`, zh: name },
      examples: [],
      requiredOps: [],
      run: () => {},
    });
    const commands = [command("help"), command("open")];
    const list = [summary("a", "open house")];
    const all = paletteEntries(input(list, { commands, query: "/" }));
    expect(labels(all)).toEqual(["# Commands", "/help", "/open"]);
    const typed = paletteEntries(input(list, { commands, query: "/open rel" }));
    expect(labels(typed)).toEqual(["# Commands", "/<open>"]);
    expect([...typed.targets.values()]).toEqual([
      { kind: "command", name: "open", args: "rel" },
    ]);
  });

  it("lists the host's hits last with who said them", () => {
    const made = paletteEntries(
      input([summary("c1", "Launch")], {
        query: "launch",
        search: {
          phase: "ready",
          hits: [
            {
              conversationId: "c1",
              messageId: "m5",
              seq: 5,
              author: "agent",
              agentId: "a1",
              createdAt: 1,
              archived: true,
              snippet: {
                text: "ship the launch",
                before: true,
                after: false,
                match: [9, 15],
              },
            },
          ],
        },
      }),
    );
    expect(labels(made)).toEqual([
      "# Conversations",
      "<Launch>",
      "# Messages",
      "Launch · Ada [archived]",
    ]);
    expect(made.items.at(-1)).toMatchObject({ hint: "…ship the <launch>" });
  });

  it("says where the search stands without moving the other groups", () => {
    const list = [summary("a", "Launch")];
    const base = labels(paletteEntries(input(list, { query: "launch" })));
    for (const phase of ["waiting", "failed"] as const) {
      const made = paletteEntries(
        input(list, {
          query: "launch",
          search: { phase, hits: [], error: "gone" },
        }),
      );
      expect(labels(made).slice(0, base.length)).toEqual(base);
      expect(made.status).toContain(phase === "failed" ? "gone" : "Searching");
    }
  });
});
