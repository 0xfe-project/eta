import type { StubShell } from "./stub-shell";
import { describe, expect, it } from "vitest";
import { manageCommands } from "../../src/ext/manage/commands";
import { realDelay } from "../ui-support/render";
import { held, marked, stubShell, target } from "./stub-shell";

const READ_MS = 650;

const ENTER = "\r";
const ESC = "\u001B";
const DOWN = "\u001B[B";

const agent = (id: string, name: string) => ({
  id,
  name,
  model: null,
  systemRole: null,
});
const AGENTS = [
  agent("a", "Ada"),
  agent("b", "Ben"),
  agent("c", "Cleo"),
  agent("d", "Dora"),
];

const chat = (members: string[]) => ({
  id: "chat",
  name: "Release notes",
  kind: "group",
  archived: false,
  participants: members.map((agentId) => ({ agentId })),
});

const world = (members: string[], agents = AGENTS) => ({
  agents: target({ list: agents }),
  conversations: target({ list: [chat(members)] }),
});

async function run(shell: StubShell, name: string) {
  shell.ctx.openTab({ kind: "conversation", id: "chat" });
  await manageCommands.find((c) => c.name === name)!.run(shell.ctx, "");
  await realDelay(READ_MS);
}

const invited = (shell: StubShell) =>
  shell.calls.filter((call) => call.op === "conversations.invite");

const answerInvite = (shell: StubShell, answer: () => unknown) =>
  shell.handlers.set("conversations.invite", answer);

const summary = { conversation: chat(["a", "b", "c"]) };

describe("the choice layers", () => {
  it("lists those outside live, and keeps to the neighbour when the marked one goes", async () => {
    const shell = stubShell({ targets: world(["a", "b"]) });
    await run(shell, "invite");
    expect(shell.text()).toContain("Invite to Release notes");
    expect(marked(shell)).toBe("Cleo");
    await shell.screen.press(DOWN);
    expect(marked(shell)).toBe("Dora");
    shell.update(world(["a", "b"], AGENTS.slice(0, 3)));
    expect(marked(shell)).toBe("Cleo");
    expect(shell.text()).not.toContain("Dora");
  });

  it("says so when the list empties while open, and Enter does nothing", async () => {
    const shell = stubShell({ targets: world(["a", "b"]) });
    await run(shell, "invite");
    shell.update(world(["a", "b", "c", "d"]));
    expect(shell.text()).toContain("Every agent is a member of Release notes");
    await shell.screen.press(ENTER);
    expect(invited(shell)).toEqual([]);
    expect(shell.layers()).toBe(1);
  });

  it.each([
    ["en", "Saving…"],
    ["zh", "正在保存…"],
  ] as const)(
    "shows it is waiting and sends once, in %s",
    async (locale, waiting) => {
      const shell = stubShell({ locale, targets: world(["a", "b"]) });
      const reply = held<unknown>();
      answerInvite(shell, () => reply.promise);
      await run(shell, "invite");
      await shell.screen.press(ENTER);
      await shell.screen.press(ENTER);
      expect(shell.text()).toContain(waiting);
      expect(shell.text()).not.toContain(
        locale === "en" ? "Enter choose" : "Enter 选择",
      );
      expect(shell.text()).toContain(
        locale === "en" ? "Esc close" : "Esc 关闭",
      );
      expect(invited(shell)).toEqual([
        {
          op: "conversations.invite",
          args: { conversationId: "chat", agentId: "c" },
        },
      ]);
      reply.answer(summary);
      await shell.settle();
      expect(shell.layers()).toBe(0);
    },
  );

  it("keeps a refusal on the layer, and Enter tries again", async () => {
    const shell = stubShell({ targets: world(["a", "b"]) });
    let refuse = true;
    answerInvite(shell, () => {
      if (refuse) throw new Error("the host is busy");
      return summary;
    });
    await run(shell, "invite");
    await shell.screen.press(ENTER);
    await shell.settle();
    expect(shell.text()).toContain("the host is busy");
    expect(shell.layers()).toBe(1);
    refuse = false;
    await realDelay(READ_MS);
    await shell.screen.press(ENTER);
    await shell.settle();
    expect(invited(shell)).toHaveLength(2);
    expect(shell.layers()).toBe(0);
    expect(shell.notices()?.text).toBe("Invited Cleo to Release notes");
  });

  it.each([
    ["success", "Invited Cleo to Release notes"],
    ["refusal", "the host is busy"],
  ] as const)(
    "reports a %s that comes after Esc in the status area only",
    async (outcome, text) => {
      const shell = stubShell({ targets: world(["a", "b"]) });
      const reply = held<unknown>();
      answerInvite(shell, () => reply.promise);
      await run(shell, "invite");
      await shell.screen.press(ENTER);
      await shell.screen.press(ESC);
      expect(shell.layers()).toBe(0);
      if (outcome === "success") reply.answer(summary);
      else reply.refuse(new Error(text));
      await shell.settle();
      expect(shell.layers()).toBe(0);
      expect(shell.notices()?.text).toContain(text);
    },
  );

  it("keeps the footer and the marked row on a 40×10 terminal", async () => {
    const shell = stubShell({
      columns: 40,
      rows: 10,
      targets: world(
        ["a"],
        [
          agent("a", "Ada"),
          ...Array.from({ length: 30 }, (_, i) => agent(`m${i}`, `Member${i}`)),
        ],
      ),
    });
    await run(shell, "invite");
    for (let i = 0; i < 12; i += 1) await shell.screen.press(DOWN);
    expect(marked(shell)).toBe("Member12");
    expect(shell.text()).toContain("Esc close");
    expect(shell.text().split("\n").length).toBeLessThanOrEqual(10);
  });

  it("takes no member out with an Enter that comes before the list is read", async () => {
    const shell = stubShell({ targets: world(["a", "b"]) });
    shell.ctx.openTab({ kind: "conversation", id: "chat" });
    await manageCommands.find((c) => c.name === "remove")!.run(shell.ctx, "");
    await shell.screen.press(ENTER);
    await shell.settle();
    expect(shell.calls).toEqual([]);
    expect(shell.layers()).toBe(1);
  });

  it("removes nobody else when the chosen member is gone under the Enter", async () => {
    const shell = stubShell({ targets: world(["a", "b", "c"]) });
    shell.ctx.openTab({ kind: "conversation", id: "chat" });
    await manageCommands.find((c) => c.name === "remove")!.run(shell.ctx, "");
    shell.text();
    await realDelay(READ_MS);
    const before = marked(shell);
    shell.update(world(["b", "c"]));
    expect(marked(shell)).not.toBe(before);
    await shell.screen.press(ENTER);
    await shell.settle();
    expect(shell.ops()).toEqual([]);
    expect(shell.layers()).toBe(1);
  });

  it("removes the member chosen", async () => {
    const shell = stubShell({ targets: world(["a", "b"]) });
    shell.handlers.set("conversations.remove", () => ({
      conversation: chat(["a"]),
    }));
    await run(shell, "remove");
    await shell.screen.press(DOWN);
    await shell.screen.press(ENTER);
    await shell.settle();
    expect(shell.calls).toEqual([
      {
        op: "conversations.remove",
        args: { conversationId: "chat", agentId: "b" },
      },
    ]);
  });
});

describe("/steward's layer", () => {
  const info = (stewardId: string | null) => ({
    ...world(["a", "b"]),
    "conversations.chat": target({ info: { stewardId } }),
  });

  it("follows the conversation while open, marks the current one, and lets go on close", async () => {
    const shell = stubShell({ targets: info("b") });
    await run(shell, "steward");
    expect(shell.subscribed).toContain("conversations.chat");
    expect(shell.text()).toContain("Ben (current)");
    shell.update(info(null));
    expect(shell.text()).toContain("No steward (current)");
    await shell.screen.press(ESC);
    expect(shell.layers()).toBe(0);
    expect(shell.subscribed).not.toContain("conversations.chat");
  });

  it("sends null for the last row", async () => {
    const shell = stubShell({ targets: info("b") });
    shell.handlers.set("conversations.setSteward", () => ({
      conversation: chat(["a", "b"]),
    }));
    await run(shell, "steward");
    await shell.screen.press(DOWN);
    await shell.screen.press(DOWN);
    await shell.screen.press(ENTER);
    await shell.settle();
    expect(shell.calls).toEqual([
      {
        op: "conversations.setSteward",
        args: { conversationId: "chat", agentId: null },
      },
    ]);
    expect(shell.layers()).toBe(0);
  });
});
