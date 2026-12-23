import type { StubShell } from "./stub-shell";
import { describe, expect, it } from "vitest";
import { WireError } from "../../src/connection/wire";
import { manageCommands } from "../../src/ext/manage/commands";
import { realDelay } from "../ui-support/render";
import { held, marked, stubShell, target } from "./stub-shell";

const ENTER = "\r";
const ESC = "\u001B";
const DOWN = "\u001B[B";

const agent = (id: string, name: string) => ({
  id,
  name,
  model: null,
  systemRole: null,
});

const machine = {
  id: "box",
  name: "box",
  kind: "primary",
  status: "online",
  os: "linux",
};

const capabilities = {
  flavor: "posix",
  home: "/home/me",
  git: true,
  gh: "none",
  mkdir: true,
  cloneParent: { path: "/home/me/code", display: "~/code" },
};

function world(
  agents = [agent("a", "Ada")],
  options: { columns?: number; rows?: number; locale?: "en" | "zh" } = {},
) {
  const shell = stubShell({
    ...options,
    targets: {
      agents: target({ list: agents }),
      machines: target({ list: [machine] }),
      projects: target({ list: [] }),
      places: target({ recent: [], clones: [] }),
    },
  });
  shell.handlers.set("places.capabilities", () => capabilities);
  shell.handlers.set("places.search", () => ({
    query: "",
    matches: [],
    truncated: false,
  }));
  shell.handlers.set("places.resolve", () => ({
    path: "/home/me/lib",
    display: "~/lib",
    exists: true,
    directory: true,
  }));
  shell.handlers.set("projects.create", () => ({
    project: {
      id: "p1",
      kind: "project",
      path: "/home/me/lib",
      machineId: "box",
    },
  }));
  shell.handlers.set("conversations.create", () => ({
    conversation: { id: "c1", name: "Fresh" },
  }));
  shell.handlers.set("places.remember", () => ({}));
  return shell;
}

async function newCommand(shell: StubShell, path = "") {
  await manageCommands.find((c) => c.name === "new")!.run(shell.ctx, path);
  await shell.settle();
}

const count = (shell: StubShell, op: string) =>
  shell.ops().filter((each) => each === op).length;

async function searchPage(shell: StubShell) {
  await newCommand(shell);
  await shell.screen.press(ENTER);
  expect(shell.text()).toContain("Search by name, or type a path");
}

async function typedPath(shell: StubShell) {
  await searchPage(shell);
  await shell.screen.press("~/lib");
  await realDelay(200);
  await shell.settle();
  expect(marked(shell)).toContain("Open ~/lib");
}

describe("/new, the step that asks who", () => {
  it("makes no conversation with an Enter that comes before it could be read", async () => {
    const shell = world([agent("a", "Ada"), agent("b", "Ben")]);
    await newCommand(shell, "~/lib");
    expect(shell.text()).toContain("Space add or drop");
    await shell.screen.press(ENTER);
    await shell.settle();
    expect(count(shell, "conversations.create")).toBe(0);
    await realDelay(650);
    await shell.screen.press(ENTER);
    await shell.settle();
    expect(count(shell, "conversations.create")).toBe(1);
  });
});

describe("/new, replies that are waited for", () => {
  it("leaves a path check on Esc and ignores its late answer", async () => {
    const shell = world();
    const reply = held<unknown>();
    shell.handlers.set("places.resolve", () => reply.promise);
    await typedPath(shell);
    await shell.screen.press(ENTER);
    await shell.settle();
    expect(shell.text()).toContain("Checking");
    expect(shell.text()).toContain("Esc cancel");
    expect(shell.text()).not.toContain("Enter choose");
    await shell.screen.press(ESC);
    expect(shell.text()).toContain("Search by name, or type a path");
    expect(shell.text()).not.toContain("Checking");
    reply.answer({
      path: "/home/me/lib",
      display: "~/lib",
      exists: true,
      directory: true,
    });
    await shell.settle();
    expect(count(shell, "projects.create")).toBe(0);
    expect(shell.layers()).toBe(1);
  });

  it("makes no conversation when closed while the project is being made", async () => {
    const shell = world();
    const reply = held<unknown>();
    shell.handlers.set("projects.create", () => reply.promise);
    await newCommand(shell, "~/lib");
    expect(shell.text()).toContain("Starting…");
    expect(shell.text()).toContain("Esc close");
    expect(shell.text()).not.toContain("Enter choose");
    expect(shell.text()).not.toContain("Enter start");
    await shell.screen.press(ESC);
    expect(shell.layers()).toBe(0);
    reply.answer({
      project: {
        id: "p1",
        kind: "project",
        path: "/home/me/lib",
        machineId: "box",
      },
    });
    await shell.settle();
    expect(count(shell, "conversations.create")).toBe(0);
    expect(shell.tabs()).toEqual([]);
  });

  it("opens no tab for a conversation made after Esc, and says it was started", async () => {
    const shell = world();
    const reply = held<unknown>();
    shell.handlers.set("conversations.create", () => reply.promise);
    await newCommand(shell, "~/lib");
    await shell.screen.press(ENTER);
    expect(count(shell, "conversations.create")).toBe(1);
    await shell.screen.press(ESC);
    reply.answer({ conversation: { id: "c1", name: "Fresh" } });
    await shell.settle();
    expect(shell.tabs()).toEqual([]);
    expect(shell.notices()?.text).toBe("Started Fresh");
  });

  it("keeps the layer and the error when starting fails", async () => {
    const shell = world();
    shell.handlers.set("conversations.create", () => {
      throw new Error("the host is busy");
    });
    await newCommand(shell, "~/lib");
    await shell.settle();
    expect(shell.layers()).toBe(1);
    expect(shell.text()).toContain("the host is busy");
  });

  it("shows why the ways cannot be asked", async () => {
    const shell = world();
    shell.handlers.set("places.capabilities", () => {
      throw new WireError("server", "no route");
    });
    await newCommand(shell);
    expect(shell.text()).toContain("Something went wrong: no route");
  });

  it("ignores a resolve that answers after the layer closed", async () => {
    const shell = world();
    const reply = held<unknown>();
    shell.handlers.set("places.resolve", () => reply.promise);
    await newCommand(shell, "~/lib");
    await shell.screen.press(ESC);
    await shell.screen.press(ESC);
    reply.answer({
      path: "/home/me/lib",
      display: "~/lib",
      exists: true,
      directory: true,
    });
    await shell.settle();
    expect(count(shell, "projects.create")).toBe(0);
    expect(shell.subscribed).toEqual([]);
  });
});

async function chooseWay(shell: StubShell, label: string) {
  await newCommand(shell);
  for (let i = 0; i < 6 && !(marked(shell) ?? "").includes(label); i += 1)
    await shell.screen.press(DOWN);
  expect(marked(shell)).toContain(label);
  await shell.screen.press(ENTER);
  await shell.settle();
}

async function typed(shell: StubShell, value: string) {
  await shell.screen.press(value);
  await realDelay(200);
  await shell.settle();
}

async function cloning(shell: StubShell) {
  await chooseWay(shell, "Clone from GitHub");
  await typed(shell, "acme/lib");
  await shell.screen.press(ENTER);
  await shell.settle();
  await shell.screen.press(ENTER);
  await shell.settle();
  expect(count(shell, "places.clone")).toBe(1);
}

async function making(shell: StubShell) {
  await chooseWay(shell, "New directory");
  await shell.screen.press(ENTER);
  await shell.settle();
  await typed(shell, "fresh");
  await shell.screen.press(ENTER);
  await shell.settle();
  expect(count(shell, "places.mkdir")).toBe(1);
}

describe("/new, a clone or a new directory left before the host answers", () => {
  it.each([
    ["places.clone", cloning, "acme/lib was not cloned"],
    ["places.mkdir", making, "fresh was not created"],
  ])("tells a %s that fails after Esc", async (op, start, notice) => {
    const shell = world();
    const reply = held<unknown>();
    shell.handlers.set(op, () => reply.promise);
    await start(shell);
    await shell.screen.press(ESC);
    reply.refuse(new Error("disk full"));
    await shell.settle();
    expect(shell.notices()?.text).toContain(notice);
    expect(shell.notices()?.text).toContain("disk full");
    expect(shell.text()).not.toContain("disk full");
  });

  it("tells a clone that fails after the layer closed", async () => {
    const shell = world();
    const reply = held<unknown>();
    shell.handlers.set("places.clone", () => reply.promise);
    await cloning(shell);
    await shell.screen.press(ESC);
    for (let i = 0; i < 6 && shell.layers() > 0; i += 1)
      await shell.screen.press(ESC);
    expect(shell.layers()).toBe(0);
    reply.refuse(new Error("disk full"));
    await shell.settle();
    expect(shell.notices()?.text).toContain("disk full");
  });
});

describe("/new, drawing", () => {
  const five = ["Ada", "Ben", "Cleo", "Dora", "Eli"].map((name) =>
    agent(name, name),
  );

  it.each([
    [80, 24],
    [40, 10],
  ])(
    "keeps the footer and the marked member at %i×%i",
    async (columns, rows) => {
      const shell = world(five, { columns, rows });
      await newCommand(shell, "~/lib");
      for (let i = 0; i < 4; i += 1) await shell.screen.press(DOWN);
      expect(marked(shell)).toContain("Eli");
      expect(shell.text()).toContain("Esc");
      expect(shell.text().split("\n").length).toBeLessThanOrEqual(rows);
    },
  );

  it("speaks Chinese", async () => {
    const shell = world(five, { locale: "zh" });
    await newCommand(shell, "~/lib");
    expect(shell.text()).toContain("新建对话");
    expect(shell.text()).toContain("Space 勾选");
  });

  it("follows members added and removed while open", async () => {
    const shell = world(five);
    await newCommand(shell, "~/lib");
    for (let i = 0; i < 2; i += 1) await shell.screen.press(DOWN);
    expect(marked(shell)).toContain("Cleo");
    shell.update({
      agents: target({ list: five.filter((each) => each.id !== "Cleo") }),
    });
    expect(marked(shell)).toContain("Dora");
  });
});
