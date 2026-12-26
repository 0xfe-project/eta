/** Skills in the input: the slash menu, and what Enter does with a line that starts with `/`. */
import type { Pane, PaneOptions } from "./pane";
import { describe, expect, it } from "vitest";
import { KEYS, realDelay } from "../ui-support/render";
import { pane, reply, row, rows } from "./pane";

const SKILLS = [
  { name: "deploy", description: "Ship the\nrelease" },
  { name: "stop", description: "A skill named like a command" },
];

async function typed(p: Pane, text: string) {
  for (const char of text) await p.press(char);
  await p.settle();
}

const sends = (p: Pane) =>
  p.calls.filter((c) => c.op === "conversations.send").map((c) => c.args);

const box = (p: Pane) => {
  const lines = p.lines();
  const rules = lines.flatMap((l, at) => (l.startsWith("───") ? [at] : []));
  return lines.slice(rules.at(-2)! + 1, rules.at(-1)).join("\n");
};

const OPS = [
  "conversations.send",
  "conversations.stop",
  "conversations.skills",
];

const withSkills = (patch: Partial<PaneOptions> = {}): PaneOptions => ({
  messages: rows(1, 1),
  ops: OPS,
  answers: { "conversations.skills": () => ({ skills: SKILLS }) },
  ...patch,
});

async function enter(p: Pane) {
  await p.press(KEYS.enter);
  await realDelay(20);
  await p.settle();
}

describe("the slash menu", () => {
  it("lists skills under the commands, marked as skills, on one line each", async () => {
    const p = await pane(withSkills());
    await typed(p, "/dep");
    expect(p.text()).toMatch(/\/deploy\s+skill · Ship the release/);
  });

  it("keeps a skill named like a command reachable, and says how", async () => {
    const p = await pane(withSkills({ columns: 100 }));
    await typed(p, "/stop");
    const lines = p.lines().filter((l) => /^(?:❯ | {2})\/{1,2}stop/.test(l));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^❯ \/stop /);
    expect(lines[0]).not.toContain("skill");
    expect(lines[1]).toContain("//stop");
    expect(lines[1]).toContain("/stop is a command · skill");
  });

  it("asks for the list once per opening, not once per redraw of the menu", async () => {
    const p = await pane(withSkills());
    await typed(p, "/");
    await p.settle(100);
    const asked = () =>
      p.calls.filter((c) => c.op === "conversations.skills").length;
    expect(asked()).toBe(1);
    await p.press(KEYS.down);
    await typed(p, "de");
    expect(asked()).toBe(1);
    for (let i = 0; i < 3; i++) await p.press("\u007F");
    await typed(p, "/");
    expect(asked()).toBe(2);
  });

  it("says it in Chinese", async () => {
    const p = await pane(withSkills({ locale: "zh", columns: 100 }));
    await typed(p, "/stop");
    expect(p.text()).toContain("/stop 是命令 · 技能 · A skill");
  });
});

describe("sending a line that starts with /", () => {
  it("sends a skill as an ordinary message, written as typed", async () => {
    const p = await pane(withSkills());
    await typed(p, "/deploy the docs");
    await enter(p);
    expect(sends(p)).toMatchObject([{ text: "/deploy the docs" }]);
    expect(box(p)).not.toContain("deploy");
  });

  it("sends the shadowed skill through //, with one slash", async () => {
    const p = await pane(withSkills());
    await typed(p, "//stop now");
    await enter(p);
    expect(sends(p)).toMatchObject([{ text: "/stop now" }]);
    expect(p.calls.map((c) => c.op)).not.toContain("conversations.stop");
  });

  it("keeps a line that is neither in the box and says so", async () => {
    const p = await pane(withSkills());
    await typed(p, "/dpeloy the docs");
    await enter(p);
    await typed(p, "");
    await enter(p);
    expect(sends(p)).toEqual([]);
    expect(box(p)).toContain("/dpeloy the docs");
    expect(p.notices.at(-1)).toContain("No command or skill /dpeloy");
    expect(p.notices.at(-1)).toContain("//");
  });

  it("says the list is still being read and sends nothing", async () => {
    let answer: (value: unknown) => void = () => {};
    const p = await pane(
      withSkills({
        answers: {
          "conversations.skills": () =>
            new Promise((resolve) => (answer = resolve)),
        },
      }),
    );
    await typed(p, "/deploy now");
    await enter(p);
    expect(sends(p)).toEqual([]);
    expect(box(p)).toContain("/deploy now");
    expect(p.notices.at(-1)).toContain("Still reading the skills");
    answer({ skills: SKILLS });
    await p.settle();
    await enter(p);
    expect(sends(p)).toMatchObject([{ text: "/deploy now" }]);
  });

  it("reports why the list could not be read, and asks again", async () => {
    let failing = true;
    const p = await pane(
      withSkills({
        answers: {
          "conversations.skills": () =>
            failing
              ? Promise.reject(new Error("not connected"))
              : { skills: SKILLS },
        },
      }),
    );
    await typed(p, "/deploy");
    await p.press(KEYS.escape);
    await enter(p);
    expect(p.notices.at(-1)).toContain(
      "Could not read the skills: not connected",
    );
    expect(box(p)).toContain("/deploy");
    failing = false;
    await enter(p);
    await enter(p);
    expect(sends(p)).toMatchObject([{ text: "/deploy" }]);
  });

  it("on a host without the op keeps the line and offers //", async () => {
    const p = await pane(withSkills({ ops: ["conversations.send"] }));
    await typed(p, "/deploy it");
    await enter(p);
    expect(sends(p)).toEqual([]);
    expect(box(p)).toContain("/deploy it");
    expect(p.notices.at(-1)).toContain("too old to list skills");
    expect(p.calls.map((c) => c.op)).not.toContain("conversations.skills");
  });

  it("keeps the box and says so at 40 by 10", async () => {
    const p = await pane(withSkills({ columns: 40, rows: 10 }));
    await typed(p, "/nope");
    await enter(p);
    expect(box(p)).toContain("/nope");
    expect(p.lines()).toHaveLength(10);
  });
});

describe("steering", () => {
  it("steers a skill into the running reply and leaves a command alone", async () => {
    const p = await pane(
      withSkills({
        messages: [
          ...rows(1, 1),
          reply(2, "a1", { status: "working", text: "" }),
        ],
      }),
    );
    await typed(p, "/stop");
    await p.press(KEYS.escape);
    await p.press(KEYS.tab);
    await p.settle();
    expect(sends(p)).toEqual([]);
    for (let i = 0; i < 5; i++) await p.press("\u007F");
    await typed(p, "/deploy now");
    await p.press(KEYS.tab);
    await p.settle();
    expect(sends(p)).toMatchObject([{ text: "/deploy now", mode: "steer" }]);
  });
});

const paste = (text: string) => `\u001B[200~${text}\u001B[201~`;

describe("a line that starts with / without naming anything", () => {
  it.each([
    ["a block comment", "/* keep */ const x = 1;"],
    ["a doc comment", "/** adds two numbers */\nfunction add(a, b) {}"],
    ["a slash and a space", "/ is the root"],
    ["a line comment", "// keep this comment\nconst x = 1;"],
    ["an address without its scheme", "//cdn.invalid/lib.js"],
    ["a path", "/etc/hosts is broken"],
    ["two slashes before no such name", "//dpeloy the docs"],
  ])("sends %s as it is written", async (_, text) => {
    const p = await pane(withSkills());
    await p.press(paste(text));
    await enter(p);
    await enter(p);
    expect(sends(p)).toMatchObject([{ text }]);
  });

  it("drops a slash before a command's or a skill's name", async () => {
    const p = await pane(withSkills());
    await typed(p, "//clear me");
    await enter(p);
    await typed(p, "//deploy now");
    await enter(p);
    await enter(p);
    expect(sends(p)).toMatchObject([
      { text: "/clear me" },
      { text: "/deploy now" },
    ]);
  });

  it("steers a comment into the running reply", async () => {
    const p = await pane(
      withSkills({
        messages: [
          ...rows(1, 1),
          reply(2, "a1", { status: "working", text: "" }),
        ],
      }),
    );
    await typed(p, "// keep it short");
    await p.press(KEYS.tab);
    await p.settle();
    expect(sends(p)).toMatchObject([
      { text: "// keep it short", mode: "steer" },
    ]);
  });
});

describe("a message taken back that starts with /", () => {
  async function takenBack(text: string) {
    const p = await pane(
      withSkills({
        held: [row(3, { text, data: { held: true } })],
        ops: [...OPS, "conversations.recall", "conversations.resetContext"],
        answers: {
          "conversations.skills": () => ({ skills: SKILLS }),
          "conversations.recall": () => ({ recalled: true }),
        },
      }),
    );
    await p.press(KEYS.up);
    await realDelay(20);
    await p.settle();
    return p;
  }

  const ran = (p: Pane) =>
    p.calls.filter((c) => c.op === "conversations.resetContext");

  it.each([
    "/clear the table first",
    "//clear the table first",
    "/stop now",
    "/dpeloy the docs",
    "/deploy the docs",
  ])("sends %j again as the same words", async (text) => {
    const p = await takenBack(text);
    await enter(p);
    await enter(p);
    expect(sends(p)).toMatchObject([{ text }]);
    expect(ran(p)).toEqual([]);
  });

  it("stays a message when sent once more from the history", async () => {
    const p = await takenBack("/clear the table first");
    await enter(p);
    await p.press(KEYS.up);
    await enter(p);
    expect(sends(p).map((args) => args.text)).toEqual([
      "/clear the table first",
      "/clear the table first",
    ]);
    expect(ran(p)).toEqual([]);
  });
});
