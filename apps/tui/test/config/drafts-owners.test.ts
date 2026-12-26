import type { Machine } from "../../src/config/draft-owners";
import type { Draft, DraftPart } from "../../src/config/drafts";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, rmSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { draftFs } from "../../src/config/draft-file";
import { draftOwners, thisMachine } from "../../src/config/draft-owners";
import { createDraftStore } from "../../src/config/drafts";
import { tempDir, until } from "../support/temp";
import { draftRuns } from "../ui-support/draft-runs";
import { realDelay } from "../ui-support/render";

const WINDOW = fileURLToPath(
  new URL("../ui-support/fixtures/draft-window.ts", import.meta.url),
);
const HOUR = 60 * 60 * 1_000;
const PROGRAM_START_MS = 90_000;

async function world() {
  const root = await tempDir("eta-owners-");
  const directory = join(root, "tui-drafts");
  const store = (machine: Machine = thisMachine) =>
    createDraftStore(directory, { idleMs: 5 }, draftFs, machine);
  const files = async () =>
    (await readdir(directory).catch(() => [])).filter((name) =>
      name.endsWith(".json"),
    );
  return { root, directory, store, files };
}

function program(args: string[]) {
  const child = spawn(process.execPath, [WINDOW, ...args], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => (output += String(chunk)));
  const gone = once(child, "exit");
  onTestFinished(async () => {
    child.kill("SIGKILL");
    await gone;
  });
  return {
    said: async () => {
      await until(
        () => output.includes("\n"),
        PROGRAM_START_MS,
        "the window to open",
      );
      return JSON.parse(output) as string | null;
    },
    kill: async () => {
      child.kill("SIGKILL");
      await gone;
    },
  };
}

const part = (text: string): DraftPart => ({
  text,
  pastes: new Map(),
  files: [],
});

function typed(
  store: ReturnType<typeof createDraftStore>,
  draft: Draft | undefined,
) {
  let now = draft;
  const slot = store.open("c1", () => now);
  slot.changed();
  store.flush();
  return {
    set: (next: Draft | undefined) => {
      now = next;
      slot.changed();
      store.flush();
    },
  };
}

const read = (store: ReturnType<typeof createDraftStore>) =>
  store.open("c1", () => undefined).saved;

const words = (draft: Draft | undefined) =>
  draft === undefined
    ? []
    : [...draft.waiting, draft.box].map(({ text }) => text);

describe("whose a draft is", { timeout: PROGRAM_START_MS * 2 }, () => {
  it("comes back after the program that wrote it was killed", async () => {
    const { directory, store } = await world();
    const other = program([directory, "write", "left by a crash"]);
    await other.said();
    expect(words(read(store()))).toEqual([]);
    await other.kill();
    expect(words(read(store()))).toEqual(["left by a crash"]);
  });

  it("comes back at once from a program that closed and is still running", async () => {
    const { directory, store } = await world();
    await program([directory, "close", "closed, not gone"]).said();
    expect(words(read(store()))).toEqual(["closed, not gone"]);
  });

  it("never splits what was left between two programs that open it together", async () => {
    for (let round = 0; round < 5; round++) {
      const { root, directory, store } = await world();
      const befores = [store(), store()];
      typed(befores[0]!, { box: part("first left"), waiting: [] });
      typed(befores[1]!, { box: part("second left"), waiting: [] });
      for (const before of befores) before.close();
      expect(await readdir(directory)).toHaveLength(2);
      const runs = draftRuns();
      const go = join(root, "go");
      const openers = [0, 1].map((n) => ({
        ready: join(root, `ready-${n}`),
        ...program([directory, "open", "", go, join(root, `ready-${n}`)]),
      }));
      await until(
        () => openers.every(({ ready }) => existsSync(ready)),
        PROGRAM_START_MS,
        "both windows",
      );
      await writeFile(go, "");
      const said = await Promise.all(openers.map((opener) => opener.said()));
      expect(said.filter((text) => text !== null).length).toBeLessThan(2);
      await Promise.all(openers.map((opener) => opener.kill()));
      expect(words(read(store(runs.beside()))).sort()).toEqual([
        "first left",
        "second left",
      ]);
    }
  }, 600_000);

  it("is merged from three without a word lost, newest in the box", async () => {
    const { directory, store, files } = await world();
    const runs = draftRuns();
    const windows = [runs.beside(), runs.beside(), runs.beside()];
    const age = async (text: string, minutes: number) => {
      for (const name of await files()) {
        const path = join(directory, name);
        if (!(await readFile(path, "utf8")).includes(text)) continue;
        const when = new Date(Date.now() - minutes * 60_000);
        await utimes(path, when, when);
      }
    };
    typed(store(windows[0]), {
      box: part("newest box"),
      waiting: [part("newest waiting")],
    });
    typed(store(windows[1]), {
      box: part("oldest box"),
      waiting: [part("oldest waiting")],
    });
    typed(store(windows[2]), { box: part("middle box"), waiting: [] });
    await age("newest box", 1);
    await age("oldest box", 30);
    await age("middle box", 10);
    for (const window of windows) runs.end(window);
    const merged = read(store(runs.beside()));
    expect(words(merged)).toEqual([
      "oldest waiting",
      "oldest box",
      "middle box",
      "newest waiting",
      "newest box",
    ]);
    expect(await files()).toHaveLength(1);
  });

  it("keeps the ones it took over until the merged one is written", async () => {
    const { directory, store, files } = await world();
    const runs = draftRuns();
    const window = runs.beside();
    typed(store(window), { box: part("precious"), waiting: [] });
    runs.end(window);
    const full = createDraftStore(
      directory,
      { idleMs: 5 },
      {
        ...draftFs,
        replaceNow: () => {
          throw Object.assign(new Error("full"), { code: "ENOSPC" });
        },
      },
      runs.beside(),
    );
    const problems: string[] = [];
    full.onProblem((problem) => problems.push(problem.reason));
    expect(words(read(full))).toEqual(["precious"]);
    expect(problems).toEqual(["io"]);
    const [name] = await files();
    expect(await readFile(join(directory, name!), "utf8")).toContain(
      "precious",
    );
  });

  it.each([
    ["an earlier program that had its number", (pid: number) => pid],
    ["a program from before the machine started", () => 4],
  ])("takes over from %s", async (_, pidNow) => {
    const { directory, store, files } = await world();
    typed(store(), { box: part("from before"), waiting: [] });
    const [name] = await files();
    const stale = name!.replace(
      /\.\d+-\d+-[0-9a-f]+/,
      `.${pidNow(process.pid)}-1000-abc123`,
    );
    await rename(join(directory, name!), join(directory, stale));
    await utimes(join(directory, stale), new Date(1_000), new Date(1_000));
    expect(words(read(store()))).toEqual(["from before"]);
  });

  it("takes over in the end from an owner nobody can be sure about", async () => {
    const { directory, store, files } = await world();
    const runs = draftRuns();
    const window = runs.beside();
    typed(store(window), { box: part("who knows"), waiting: [] });
    const [name] = await files();
    const unsure = { ...runs.beside(), runs: () => true };
    expect(words(read(store(unsure)))).toEqual([]);
    const silent = new Date(Date.now() - 25 * HOUR);
    await utimes(join(directory, name!), silent, silent);
    expect(words(read(store(unsure)))).toEqual(["who knows"]);
  });

  it("is not taken from an owner that keeps giving signs of life", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { directory, store, files } = await world();
    const runs = draftRuns();
    const window = runs.beside();
    typed(store(window), { box: part("still mine"), waiting: [] });
    const [name] = await files();
    const path = join(directory, name!);
    const silent = new Date(Date.now() - 25 * HOUR);
    await utimes(path, silent, silent);
    vi.advanceTimersByTime(HOUR);
    await until(
      async () => (await stat(path)).atimeMs > Date.now() - HOUR,
      30_000,
      "the sign of life",
    );
    const unsure = { ...runs.beside(), runs: () => true };
    expect(words(read(store(unsure)))).toEqual([]);
  });

  const aged = async (directory: string, ms: number) => {
    const then = new Date(Date.now() - ms);
    for (const name of await readdir(directory))
      await utimes(join(directory, name), then, then);
  };

  const heartbeatByHand = () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    return async () => {
      vi.advanceTimersByTime(60_000);
      await realDelay(100);
    };
  };

  const startedAgo = <Result>(ms: number, start: () => Result): Result => {
    const real = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(real - ms);
    try {
      return start();
    } finally {
      clock.mockRestore();
    }
  };

  it("is not taken from a live owner because the boot time seems to have moved", async () => {
    const { store } = await world();
    const runs = draftRuns();
    const owner = startedAgo(9 * HOUR, () => store(runs.beside()));
    typed(owner, { box: part("alive"), waiting: [] });
    runs.bootedAgo(3 * HOUR);
    expect(words(read(store(runs.beside())))).toEqual([]);
  });

  it("loses nothing when a sleeping owner is taken for gone", async () => {
    const { directory, store } = await world();
    const runs = draftRuns();
    const a = startedAgo(9 * HOUR, () => store(runs.beside()));
    typed(a, { box: part("a long and careful draft"), waiting: [] });
    await aged(directory, 7 * HOUR);
    runs.bootedAgo(3 * HOUR);
    const other = runs.beside();
    const b = store(other);
    expect(words(read(b))).toEqual(["a long and careful draft"]);
    const taken = typed(b, {
      box: part("a long and careful draft"),
      waiting: [],
    });
    taken.set(undefined);
    b.close();
    runs.end(other);
    a.close();
    expect(words(read(store(runs.next())))).toEqual([
      "a long and careful draft",
    ]);
  });

  it("is written again at the next sign of life when it has gone missing", async () => {
    const heartbeat = heartbeatByHand();
    const { directory, store, files } = await world();
    typed(store(), { box: part("still in the box"), waiting: [] });
    const [name] = await files();
    await rm(join(directory, name!));
    await heartbeat();
    expect(await files()).toEqual([name]);
  });

  it("is not written again once it has been let go of", async () => {
    const { store, files } = await world();
    const a = store();
    typed(a, { box: part("closed"), waiting: [] });
    a.close();
    a.flush();
    expect(await files()).toEqual([expect.stringContaining(".free-")]);
  });

  it("is left with its owner once the owner has slept and given a sign", async () => {
    const heartbeat = heartbeatByHand();
    const { directory, store } = await world();
    const runs = draftRuns();
    typed(store(runs.beside()), { box: part("deploy it"), waiting: [] });
    await aged(directory, 30 * HOUR);
    await heartbeat();
    expect(words(read(store(runs.beside())))).toEqual([]);
  });

  const claimMarker = async (directory: string, pid: number, age: number) => {
    const [name] = await readdir(directory);
    const marker = join(
      directory,
      `${name!.split(".")[0]}.${pid}-${Date.now()}-abc.claim`,
    );
    await writeFile(marker, "");
    const then = new Date(Date.now() - age);
    await utimes(marker, then, then);
    return marker;
  };

  const released = async () => {
    const made = await world();
    const before = made.store();
    typed(before, { box: part("waiting words"), waiting: [] });
    before.close();
    return made;
  };

  it("is not held back by a claim left behind more than a minute ago", async () => {
    const { directory, store } = await released();
    const runs = draftRuns();
    const marker = await claimMarker(directory, runs.beside().pid, 120_000);
    expect(words(read(store(runs.beside())))).toEqual(["waiting words"]);
    expect(existsSync(marker)).toBe(false);
  });

  it("says once when a draft can be read and not taken over", async () => {
    const { directory, store } = await released();
    const runs = draftRuns();
    await claimMarker(directory, runs.beside().pid, 0);
    const opening = store(runs.beside());
    const problems: string[] = [];
    opening.onProblem((problem) =>
      problems.push("takingOver" in problem ? "taking over" : problem.reason),
    );
    expect(words(read(opening))).toEqual([]);
    expect(words(read(opening))).toEqual([]);
    expect(problems).toEqual(["taking over"]);
  });

  it("says nothing when the other claimer has taken the draft", async () => {
    const { directory, store, files } = await released();
    const runs = draftRuns();
    const other = runs.beside();
    await claimMarker(directory, other.pid, 0);
    const [left] = await files();
    const late = {
      ...runs.beside(),
      runs: () => {
        rmSync(join(directory, left!), { force: true });
        return true;
      },
    };
    const opening = store(late);
    const problems: string[] = [];
    opening.onProblem((problem) => problems.push(problem.reason));
    read(opening);
    expect(problems).toEqual([]);
  });

  it("clears away claims that were left behind", async () => {
    const { directory, store } = await released();
    const marker = await claimMarker(directory, process.pid, 120_000);
    store();
    await until(() => !existsSync(marker), 5_000, "the claim gone");
  });

  it("shows a fresh access time on what has just been taken over", async () => {
    const { directory, files } = await released();
    await aged(directory, 30 * HOUR);
    const runs = draftRuns();
    const [name] = await files();
    const [claimed] = draftOwners(directory, runs.beside()).claim(
      name!.split(".")[0]!,
    ).claimed;
    const found = await stat(claimed!.path);
    expect(found.atimeMs).toBeGreaterThan(Date.now() - HOUR);
    expect(found.mtimeMs).toBeLessThan(Date.now() - 29 * HOUR);
  });

  it("keeps file names short enough for any file system", async () => {
    const { store, files } = await world();
    typed(store(), { box: part("x"), waiting: [] });
    const [name] = await files();
    expect(name!.split(".")[0]).toHaveLength(32);
  });

  it("is held off by a live claimer, and taken once that one is gone", async () => {
    const { directory, store, files } = await released();
    const runs = draftRuns();
    const live = runs.beside();
    const marker = await claimMarker(directory, live.pid, 0);
    expect(words(read(store(runs.beside())))).toEqual([]);
    expect(await files()).toHaveLength(1);
    expect(existsSync(marker)).toBe(true);
    runs.end(live);
    expect(words(read(store(runs.beside())))).toEqual(["waiting words"]);
    expect((await readdir(directory)).join()).not.toContain(".claim");
  });

  it("is not held back by the claim of a program that is gone", async () => {
    const { directory, store } = await released();
    await claimMarker(directory, 999, 0);
    expect(words(read(store(draftRuns().beside())))).toEqual(["waiting words"]);
  });

  it("is let go of when it is first written on the way out", async () => {
    const { store, files } = await world();
    const a = store();
    let now: Draft | undefined;
    const slot = a.open("c1", () => now);
    now = { box: part("last words"), waiting: [] };
    slot.changed();
    a.close();
    expect(await files()).toEqual([expect.stringContaining(".free-")]);
  });

  it("keeps the time a draft was written when it shows a sign of life", async () => {
    const heartbeat = heartbeatByHand();
    const { directory, store, files } = await world();
    typed(store(), { box: part("old words"), waiting: [] });
    await aged(directory, 30 * HOUR);
    const [name] = await files();
    const path = join(directory, name!);
    await heartbeat();
    await until(
      async () => (await stat(path)).atimeMs > Date.now() - HOUR,
      30_000,
      "the sign of life",
    );
    expect((await stat(path)).mtimeMs).toBeLessThan(Date.now() - 29 * HOUR);
  });

  it("brings the same words left behind twice back once", async () => {
    const { store } = await world();
    const runs = draftRuns();
    const windows = [runs.beside(), runs.beside()];
    for (const window of windows)
      typed(store(window), { box: part("said twice"), waiting: [] });
    for (const window of windows) runs.end(window);
    expect(words(read(store(runs.beside())))).toEqual(["said twice"]);
  });

  it("does not delete a draft it cannot read among those it takes over", async () => {
    const { directory, store, files } = await world();
    const runs = draftRuns();
    const windows = [runs.beside(), runs.beside()];
    typed(store(windows[0]), { box: part("readable"), waiting: [] });
    const [first] = await files();
    typed(store(windows[1]), { box: part("unreadable"), waiting: [] });
    const second = (await files()).find((name) => name !== first)!;
    await rm(join(directory, second));
    await mkdir(join(directory, second));
    for (const window of windows) runs.end(window);
    expect(words(read(store(runs.beside())))).toEqual(["readable"]);
    expect(await files()).toHaveLength(2);
    const kept = await Promise.all(
      (await files()).map(async (name) =>
        (await stat(join(directory, name))).isDirectory(),
      ),
    );
    expect(kept.filter(Boolean)).toHaveLength(1);
  });

  it("asks whether another program is there without stalling", async () => {
    const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e3)"]);
    onTestFinished(async () => {
      const gone = once(other, "exit");
      other.kill("SIGKILL");
      await gone;
    });
    await once(other, "spawn");
    const module = new URL("../../src/config/draft-owners.ts", import.meta.url);
    const asking = spawn(process.execPath, [
      "-e",
      `const { thisMachine } = await import(${JSON.stringify(module.href)});
       const from = performance.now();
       const there = [${other.pid}, 999999].map((pid) => thisMachine.runs(pid));
       console.log(JSON.stringify({ there, ms: performance.now() - from }));`,
    ]);
    let output = "";
    asking.stdout.on("data", (chunk) => (output += String(chunk)));
    await once(asking, "close");
    const said = JSON.parse(output) as { there: boolean[]; ms: number };
    expect(said.there).toEqual([true, false]);
    expect(said.ms).toBeLessThan(2_000);
  });
});
