import { afterEach, describe, expect, it } from "vitest";
import { WireError } from "../../src/connection/wire";
import { KEYS, plain, realDelay } from "../ui-support/render";
import {
  CTRL_P,
  hit,
  paletteWorld,
  section,
  shows,
  summary,
  userRow,
} from "./world";

const rendered: { unmount: () => void }[] = [];
afterEach(() => {
  for (const r of rendered.splice(0)) r.unmount();
});

async function world(...args: Parameters<typeof paletteWorld>) {
  const made = await paletteWorld(...args);
  rendered.push(made.r);
  return made;
}

const marked = (screen: string) =>
  screen.split("\n").find((line) => line.includes("❯ ")) ?? "";

describe("the palette", () => {
  it("opens on ctrl+p, lists recent conversations and closes with Esc", async () => {
    const { r } = await world();
    await r.press(CTRL_P);
    await shows(r, "Go to");
    expect(plain(r)).toContain("Release room");
    expect(plain(r)).not.toContain("Old notes");
    expect(plain(r)).not.toContain("/help");
    expect(marked(plain(r))).toContain("Release room");
    await r.press(KEYS.escape);
    await realDelay(50);
    expect(plain(r)).not.toContain("Go to");
  });

  it("moves in its own list on ctrl+p and ctrl+n, and types j and k", async () => {
    const { r } = await world();
    await r.press(CTRL_P);
    await shows(r, "Go to");
    const first = marked(plain(r));
    await r.press("\u000E");
    expect(marked(plain(r))).not.toBe(first);
    await r.press(CTRL_P);
    expect(marked(plain(r))).toBe(first);
    expect(plain(r)).toContain("Go to");
    await r.type("jk");
    expect(plain(r)).toContain("› jk");
  });

  it("goes to the conversation whose name is typed, in Chinese too", async () => {
    const { r } = await world();
    await r.press(CTRL_P);
    await r.type("发布");
    await shows(r, "产品发布会");
    expect(plain(r)).not.toContain("Release room");
    await r.press(KEYS.enter);
    await realDelay(50);
    expect(plain(r)).not.toContain("Go to");
    expect(plain(r)).toContain("产品发布会");
  });

  it("finds an archived conversation and says it is archived", async () => {
    const { r } = await world();
    await r.press(CTRL_P);
    await r.type("old n");
    await shows(r, "Old notes");
    expect(marked(plain(r))).toContain("archived");
  });

  it("leaves the draft and its cursor as they were", async () => {
    const { r } = await world({ tabs: ["c1"] });
    await r.type("half a thought");
    await r.press(KEYS.left);
    await r.press(CTRL_P);
    await shows(r, "Go to");
    await r.type("xyz");
    await r.press(KEYS.escape);
    await realDelay(50);
    await r.type("!");
    await shows(r, "half a though!t");
  });

  it("stays shut under another layer", async () => {
    const { r } = await world();
    await r.type("/help");
    await r.press(KEYS.enter);
    await shows(r, "Esc");
    const before = plain(r);
    await r.press(CTRL_P);
    await realDelay(50);
    expect(plain(r)).toBe(before);
  });

  it("keeps the cursor on its item when the list changes, else takes the first", async () => {
    const { r, wire } = await world();
    const list = (...items: ReturnType<typeof summary>[]) =>
      wire.store.setState((state) => ({
        targets: { ...state.targets, conversations: section({ list: items }) },
      }));
    await r.press(CTRL_P);
    await r.press(KEYS.down);
    expect(marked(plain(r))).toContain("产品发布会");
    list(
      summary("c4", "Newest", { updatedAt: 9 }),
      summary("c1", "Release room", { updatedAt: 3 }),
      summary("c2", "产品发布会", { updatedAt: 2 }),
    );
    await shows(r, "Newest");
    expect(marked(plain(r))).toContain("产品发布会");
    list(
      summary("c4", "Newest", { updatedAt: 9 }),
      summary("c1", "Release room", { updatedAt: 3 }),
    );
    await shows(r, "Newest");
    await realDelay(50);
    expect(marked(plain(r))).toContain("Newest");
  });

  it("puts a command that needs an argument into the box, and runs one that does not", async () => {
    const { r } = await world();
    await r.press(CTRL_P);
    await r.type("/ope");
    await shows(r, "/open");
    expect(plain(r)).not.toContain("Release room");
    await r.press(KEYS.enter);
    await shows(r, "› /open ");
    await r.type("发布");
    await r.press(KEYS.enter);
    await realDelay(50);
    expect(plain(r)).not.toContain("Go to");
    expect(plain(r)).toContain("产品发布会");
    await r.press(CTRL_P);
    await r.type("/help");
    await r.press(KEYS.enter);
    await shows(r, "Commands");
    expect(plain(r)).not.toContain("› ");
  });

  it("opens a waiting item", async () => {
    const { r, wire } = await world();
    wire.store.setState((state) => ({
      targets: {
        ...state.targets,
        routines: section({
          list: [
            {
              id: "f1",
              name: "Nightly check",
              conversationId: "c1",
              unseenFailures: 1,
              unseenReports: 0,
              updatedAt: 2,
              runs: [{ id: "r1", status: "failed", startedAt: 2 }],
            },
          ],
        }),
      },
    }));
    await r.press(CTRL_P);
    await shows(r, "Waiting on you");
    await r.press(KEYS.up);
    expect(marked(plain(r))).toContain("Nightly check");
    await r.press(KEYS.enter);
    await shows(r, "Automation failed: Nightly check");
    expect(plain(r)).not.toContain("Go to");
  });
});

describe("messages in the palette", () => {
  const rows = Array.from({ length: 180 }, (_, at) =>
    userRow(at + 1, at === 4 ? "the launch checklist" : `line ${at + 1}`),
  );
  const found = (seq: number) => (op: string) =>
    op === "conversations.search"
      ? { hits: [hit(seq, "the launch checklist", "launch")] }
      : undefined;

  it("lists hits last and jumps to a message many pages back, then back to the newest", async () => {
    const { r, asked } = await world({ rows, loaded: 50, answer: found(5) });
    await r.press(CTRL_P);
    await r.type("launch");
    await shows(r, "the launch checklist");
    expect(plain(r)).toContain("Messages");
    expect(marked(plain(r))).toContain("You");
    await r.press(KEYS.enter);
    await shows(r, "the launch checklist");
    expect(plain(r)).not.toContain("Go to");
    expect(asked.filter((a) => a.op === "conversations.history")).toHaveLength(
      3,
    );
    await r.press("\u001B[1;5F");
    await shows(r, "line 180");
  });

  it("unfolds the steps a hit is in and marks it until the next key", async () => {
    const reply = {
      ...userRow(2, "all done"),
      author: "agent" as const,
      agentId: "a1",
      thinking: "weigh the rollback plan",
      data: {
        activity: [
          {
            id: "t1",
            name: "bash",
            input: { command: "ls" },
            output: "ok",
            status: "completed",
          },
        ],
      },
    };
    const { r } = await world({
      tabs: ["c1"],
      rows: [userRow(1, "go"), reply],
      answer: (op) =>
        op === "conversations.search"
          ? {
              hits: [
                hit(2, "weigh the rollback plan", "rollback", {
                  author: "agent",
                  agentId: "a1",
                }),
              ],
            }
          : undefined,
    });
    const painted = () =>
      r
        .lastFrame()
        .split("\n")
        .filter((line) => line.includes("\u001B[44m"));
    await shows(r, "all done");
    expect(plain(r)).not.toContain("weigh the rollback plan");
    await r.press(CTRL_P);
    await r.type("rollback");
    await shows(r, "Messages");
    await r.press(KEYS.enter);
    await shows(r, "weigh the rollback plan");
    await realDelay(50);
    expect(painted().join()).toContain("weigh the rollback plan");
    await r.press("x");
    await realDelay(50);
    expect(painted()).toEqual([]);
  });

  it("says so when the message is no longer there", async () => {
    const { r } = await world({
      rows: rows.filter((row) => row.seq !== 5),
      loaded: 50,
      answer: found(5),
    });
    await r.press(CTRL_P);
    await r.type("launch");
    await shows(r, "the launch checklist");
    await r.press(KEYS.enter);
    await shows(r, "no longer in this conversation");
  });

  it("says why when older pages cannot be loaded", async () => {
    const { r } = await world({
      rows,
      loaded: 50,
      answer: (op) => {
        if (op === "conversations.history") throw new Error("host is busy");
        return found(5)(op);
      },
    });
    await r.press(CTRL_P);
    await r.type("launch");
    await shows(r, "the launch checklist");
    await r.press(KEYS.enter);
    await shows(r, "host is busy");
  });

  it("keeps the local groups when the search fails", async () => {
    const { r } = await world({
      answer: (op) => {
        if (op === "conversations.search")
          throw new WireError("server", "disconnected");
        return undefined;
      },
    });
    await r.press(CTRL_P);
    await r.type("relea");
    await shows(r, "Message search failed: disconnected");
    expect(marked(plain(r))).toContain("Release room");
  });
});
