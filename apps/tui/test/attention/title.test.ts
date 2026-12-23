import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { KEYS } from "../ui-support/render";
import { attention, question, summary, titlesIn } from "./world";

const list = (...rows: ReturnType<typeof summary>[]) => ({
  conversations: { list: rows },
});
const inbox = (...ids: string[]) => ({
  inbox: { list: ids.map((id) => question(id)) },
});

describe("the terminal title", () => {
  it("is eta while no conversation is in front", async () => {
    const t = await attention();
    expect(t.title()).toBe("eta");
  });

  it("names the conversation in front and follows the tab keys", async () => {
    const t = await attention({
      sections: list(summary("c1", "Plans"), summary("c2", "Bugs")),
      open: ["c1", "c2"],
    });
    expect(t.title()).toBe("eta · Plans");
    await t.r.press(KEYS.altRight);
    expect(t.title()).toBe("eta · Bugs");
  });

  it("follows a rename", async () => {
    const t = await attention({
      sections: list(summary("c1", "Plans")),
      open: ["c1"],
    });
    await t.push(list(summary("c1", "Plans for May")));
    expect(t.title()).toBe("eta · Plans for May");
  });

  it.each([
    ["is empty", ""],
    ["is only blanks", "  \n "],
  ])("is eta when the name %s", async (_case, name) => {
    const t = await attention({
      sections: list(summary("c1", name)),
      open: ["c1"],
    });
    expect(t.title()).toBe("eta");
  });

  it("writes a name with line breaks and control characters as one plain line", async () => {
    const t = await attention({
      sections: list(summary("c1", "a\nb\u001B]0;owned\u0007c\td")),
      open: ["c1"],
    });
    const title = t.title() ?? "";
    expect(title).toMatch(/^eta · a b .*c d$/);
    expect(title).not.toMatch(/\p{Cc}/u);
    expect(titlesIn(t.r.terminal.written)).not.toContain("owned");
  });

  it("cuts a long name of wide characters at 40 columns", async () => {
    const t = await attention({
      sections: list(summary("c1", "宽".repeat(100))),
      open: ["c1"],
    });
    const name = (t.title() ?? "").replace("eta · ", "");
    expect(name).toBe(`${"宽".repeat(19)}…`);
    expect(visibleWidth(name)).toBeLessThanOrEqual(40);
  });

  it("counts what waits on the user, as the pending entry does", async () => {
    const t = await attention({
      sections: { ...list(summary("c1", "Plans")), ...inbox("q1", "q2") },
      open: ["c1"],
    });
    await t.push({
      routines: {
        list: [{ id: "r1", name: "Daily", unseenFailures: 2, runs: [] }],
      },
    });
    expect(t.title()).toBe("(3) eta · Plans");
    expect(t.r.lastFrame()).toContain("Pending 3");
    await t.push(inbox());
    expect(t.title()).toBe("(1) eta · Plans");
  });

  it.each(["working", "queued", "stopping"] as const)(
    "marks a reply that is %s in an open conversation",
    async (status) => {
      const t = await attention({
        sections: list(summary("c1", "Plans"), summary("c2", "Bugs")),
        open: ["c1", "c2"],
      });
      await t.push(
        list(summary("c1", "Plans"), summary("c2", "Bugs", { ada: status })),
      );
      expect(t.title()).toBe("● eta · Plans");
      await t.push(list(summary("c1", "Plans"), summary("c2", "Bugs")));
      expect(t.title()).toBe("eta · Plans");
    },
  );

  it("puts the count before the running mark, and a waiting member is not running", async () => {
    const t = await attention({
      sections: {
        ...list(summary("c1", "Plans", { ada: "waiting_for_input" })),
        ...inbox("q1"),
      },
      open: ["c1"],
    });
    expect(t.title()).toBe("(1) eta · Plans");
    await t.push(
      list(
        summary("c1", "Plans", { ada: "waiting_for_input", ben: "working" }),
      ),
    );
    expect(t.title()).toBe("(1) ● eta · Plans");
  });

  it("is written only when it changes, however often the conversation streams", async () => {
    const t = await attention({
      sections: list(summary("c1", "Plans", { ada: "working" })),
      open: ["c1"],
    });
    t.mark();
    for (let i = 0; i < 20; i += 1)
      await t.push({
        ...list(summary("c1", "Plans", { ada: "working" })),
        "conversations.c1": { info: undefined, chunk: i },
        "sessions.s1": { core: { chunk: i } },
      });
    expect(titlesIn(t.since())).toEqual([]);
  });

  it("keeps what it showed while the host is away, and recounts on return", async () => {
    const t = await attention({
      sections: { ...list(summary("c1", "Plans")), ...inbox("q1") },
      open: ["c1"],
    });
    await t.drop();
    expect(t.title()).toBe("(1) eta · Plans");
    await t.greet(inbox());
    expect(t.title()).toBe("eta · Plans");
  });

  it("works with a host that lacks the newer lists", async () => {
    const t = await attention({
      sections: list(summary("c1", "Plans")),
      open: ["c1"],
      state: { missing: { tasks: true, routines: true, captain: true } },
    });
    expect(t.title()).toBe("eta · Plans");
  });

  it("goes back to eta when the interface leaves for a connection screen", async () => {
    const t = await attention({
      sections: { ...list(summary("c1", "Plans")), ...inbox("q1") },
      open: ["c1"],
    });
    t.r.controller.patch({
      phase: { name: "unauthorized", url: "http://127.0.0.1:9" },
    });
    await t.input("");
    expect(t.title()).toBe("eta");
  });
});
