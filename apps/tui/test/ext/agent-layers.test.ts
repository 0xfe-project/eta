import { describe, expect, it } from "vitest";
import { keptFilesView } from "../../src/ext/agent/kept-view";
import { agentPickerView } from "../../src/ext/agent/picker-view";
import { problemsView } from "../../src/ext/agent/problems-view";
import { marked, stubShell, target } from "../manage/stub-shell";
import { realDelay } from "../ui-support/render";

const read = () => realDelay(700);

const ENTER = "\r";
const ESC = "\u001B";
const DOWN = "\u001B[B";

const agent = (id: string, name: string) => ({
  id,
  name,
  model: null,
  systemRole: null,
});

describe("the problems layer", () => {
  function open(problems: string[], size = { columns: 80, rows: 24 }) {
    const shell = stubShell(size);
    const answers: string[] = [];
    const handle = shell.open((layer) =>
      problemsView(shell.ctx, layer, {
        title: () => "Ada was not changed",
        problems,
        onAnswer: (answer) => answers.push(answer),
      }),
    );
    return { shell, answers, handle };
  }

  it("answers edit-again on Enter", async () => {
    const { shell, answers } = open(["one", "one"]);
    await shell.screen.press(ENTER);
    expect(answers).toEqual(["edit-again"]);
  });

  it("answers discard on Esc", async () => {
    const { shell, answers } = open(["one"]);
    await read();
    await shell.screen.press(ESC);
    expect(answers).toEqual(["discard"]);
  });

  it("answers discard when the shell closes it", () => {
    const { answers, handle } = open(["one"]);
    handle.close();
    expect(answers).toEqual(["discard"]);
  });

  it("keeps the footer on a 40×10 terminal and scrolls a long list", async () => {
    const problems = Array.from({ length: 30 }, (_, i) => `problem ${i}`);
    const { shell, answers } = open(problems, { columns: 40, rows: 10 });
    expect(shell.text()).toContain("discard the changes");
    for (let i = 0; i < 40; i += 1) await shell.screen.press(DOWN);
    expect(shell.text()).toContain("problem 29");
    expect(answers).toEqual([]);
  });
});

describe("the kept files layer", () => {
  function open(paths: string[]) {
    const shell = stubShell();
    let shown = 0;
    shell.open((layer) =>
      keptFilesView(shell.ctx, layer, paths, () => {
        shown += 1;
      }),
    );
    return { shell, shown: () => shown };
  }

  it("lists each path whole and says once that it was shown", () => {
    const { shell, shown } = open(["/tmp/a.yaml", "/tmp/b.yaml"]);
    expect(shell.text()).toContain("/tmp/a.yaml");
    expect(shell.text()).toContain("/tmp/b.yaml");
    shell.text();
    expect(shown()).toBe(1);
  });

  it.each([
    ["a letter", "x"],
    ["Enter", ENTER],
    ["Esc", ESC],
    ["an arrow", DOWN],
    ["j", "j"],
    ["k", "k"],
  ])("closes on %s", async (_name, key) => {
    const { shell } = open(["/tmp/a.yaml"]);
    await shell.screen.press(key);
    expect(shell.layers()).toBe(0);
  });
});

describe("the agent picker", () => {
  function open(list: object[] | undefined, initialId?: string) {
    const shell = stubShell({
      targets: list === undefined ? {} : { agents: target({ list }) },
    });
    const picked: string[] = [];
    shell.open((layer) =>
      agentPickerView(shell.ctx, layer, {
        title: () => "Edit which agent?",
        ...(initialId === undefined ? {} : { initialId }),
        onPick: (chosen) => picked.push(chosen.id),
      }),
    );
    return { shell, picked };
  }

  it("waits for the list, then starts on the initial agent", async () => {
    const { shell } = open(undefined, "b");
    await realDelay(200);
    expect(shell.text()).toContain("Loading agents");
    shell.update({
      agents: target({ list: [agent("a", "Ada"), agent("b", "Ben")] }),
    });
    expect(marked(shell)).toBe("Ben");
  });

  it("says when there are none, and Esc closes", async () => {
    const { shell, picked } = open([]);
    expect(shell.text()).toContain("No agents yet");
    await shell.screen.press(ENTER);
    await shell.screen.press(ESC);
    expect(picked).toEqual([]);
    expect(shell.layers()).toBe(0);
  });

  it("keeps to the neighbour when the marked agent is deleted", async () => {
    const list = [agent("a", "Ada"), agent("b", "Ben"), agent("c", "Cleo")];
    const { shell, picked } = open(list);
    await shell.screen.press(DOWN);
    shell.update({ agents: target({ list: [list[0], list[2]] }) });
    await shell.screen.press(ENTER);
    expect(picked).toEqual(["c"]);
  });
});
