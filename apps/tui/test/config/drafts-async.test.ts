import type { DraftFs } from "../../src/config/draft-file";
import type { Draft, DraftStore } from "../../src/config/drafts";
import { rmSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { draftFs } from "../../src/config/draft-file";
import { createDraftStore } from "../../src/config/drafts";
import { readIfThere, tempDir, until } from "../support/temp";
import { realDelay } from "../ui-support/render";

type Op = "mkdir" | "writeFile" | "rename" | "rm";

interface Hold {
  when: "before" | "after";
  reached: string[][];
  release: () => void;
  happened: boolean;
  ran: () => void;
  done: Promise<void>;
  opened: Promise<void>;
}

function stalling() {
  const holds = new Map<Op, Hold>();
  const calls: Op[] = [];
  let onPause: () => void = () => {};
  const through =
    <Args extends string[], Result>(
      op: Op,
      real: (...args: Args) => Promise<Result>,
    ) =>
    async (...args: Args): Promise<Result> => {
      calls.push(op);
      const hold = holds.get(op);
      if (hold?.when === "before") {
        hold.reached.push(args);
        await hold.opened;
      }
      try {
        if (hold?.happened) return undefined as Result;
        const result = await real(...args);
        if (hold?.when === "after") {
          hold.reached.push(args);
          await hold.opened;
        }
        return result;
      } finally {
        hold?.ran();
      }
    };
  const fs: DraftFs = {
    ...draftFs,
    mkdir: through("mkdir", draftFs.mkdir),
    writeFile: through("writeFile", draftFs.writeFile),
    rename: through("rename", draftFs.rename),
    rm: through("rm", draftFs.rm),
    pause: (ms) => {
      onPause();
      draftFs.pause(ms);
    },
  };
  return {
    fs,
    calls,
    onPause: (run: () => void) => {
      onPause = run;
    },
    hold(op: Op, when: Hold["when"] = "before") {
      let open: () => void = () => {};
      let ran: () => void = () => {};
      const hold: Hold = {
        ran: () => ran(),
        done: new Promise<void>((resolve) => {
          ran = resolve;
        }),
        when,
        happened: false,
        reached: [],
        opened: new Promise<void>((resolve) => {
          open = resolve;
        }),
        release: () => {
          holds.delete(op);
          open();
        },
      };
      holds.set(op, hold);
      return {
        reached: hold.reached,
        release: () => {
          hold.release();
          return hold.done;
        },
        happen: () => {
          hold.happened = true;
        },
        arrived: () =>
          until(() => hold.reached.length > 0, 5_000, `${op} to be asked`),
      };
    },
  };
}

const draft = (text: string): Draft => ({
  box: { text, pastes: new Map(), files: [] },
  waiting: [],
});

async function world() {
  const directory = join(await tempDir("eta-drafts-async-"), "tui-drafts");
  const disk = stalling();
  const store = createDraftStore(directory, { idleMs: 10 }, disk.fs);
  const problems: string[] = [];
  store.onProblem((problem) => problems.push(problem.reason));
  const names = () => readdir(directory).catch(() => [] as string[]);
  const onDisk = async () => {
    const name = (await names()).find((entry) => entry.endsWith(".json"));
    if (name === undefined) return undefined;
    const text = await readIfThere(join(directory, name));
    if (text === undefined) return undefined;
    return (JSON.parse(text) as { box: { text: string } }).box.text;
  };
  const shows = (text: string | undefined) =>
    until(async () => (await onDisk()) === text, 5_000, `${text} on disk`);
  return { directory, disk, store, problems, names, onDisk, shows };
}

function box(store: DraftStore) {
  let now: Draft | undefined;
  const slot = store.open("c1", () => now);
  return (text: string | undefined) => {
    now = text === undefined ? undefined : draft(text);
    slot.changed();
  };
}

async function settled(names: () => Promise<string[]>) {
  await until(
    async () => (await names()).every((name) => name.endsWith(".json")),
    5_000,
    "no temporary file left",
  );
  await realDelay(50);
}

describe("saving while the user types", () => {
  it("leaves writing to the background", async () => {
    const { disk, store, onDisk, shows } = await world();
    const write = disk.hold("writeFile");
    box(store)("a");
    await write.arrived();
    expect(await onDisk()).toBeUndefined();
    write.release();
    await shows("a");
  });

  it("leaves removing to the background", async () => {
    const { disk, store, onDisk, shows } = await world();
    const type = box(store);
    type("a");
    await shows("a");
    const remove = disk.hold("rm");
    type(undefined);
    await remove.arrived();
    expect(await onDisk()).toBe("a");
    remove.release();
    await shows(undefined);
  });

  it("has one write going at a time, then writes the newest", async () => {
    const { disk, store, shows } = await world();
    const write = disk.hold("writeFile");
    const type = box(store);
    type("a");
    await write.arrived();
    type("ab");
    await realDelay(40);
    type("abc");
    await realDelay(40);
    expect(disk.calls.filter((op) => op === "writeFile")).toHaveLength(1);
    write.release();
    await shows("abc");
    expect(disk.calls.filter((op) => op === "writeFile")).toHaveLength(2);
  });

  it("reports a write that failed in the background", async () => {
    const directory = join(await tempDir("eta-drafts-async-"), "tui-drafts");
    await writeFile(directory, "a file where the directory goes");
    const store = createDraftStore(directory, { idleMs: 10 });
    const problems: string[] = [];
    store.onProblem((problem) => problems.push(problem.reason));
    box(store)("x");
    await until(() => problems.length > 0, 5_000, "the problem");
    expect(problems).toEqual(["io"]);
  });
});

describe("a flush in the middle of a background save", () => {
  it("has the newest on disk while the older is still being written", async () => {
    const { disk, store, problems, names, onDisk } = await world();
    const write = disk.hold("writeFile");
    const type = box(store);
    type("old");
    await write.arrived();
    type("new");
    store.flush();
    expect(await onDisk()).toBe("new");
    await write.release();
    await settled(names);
    expect(await onDisk()).toBe("new");
    expect(problems).toEqual([]);
  });

  it("stops a rename that was asked for and has not happened", async () => {
    const { disk, store, problems, names, onDisk } = await world();
    const rename = disk.hold("rename");
    const type = box(store);
    type("old");
    await rename.arrived();
    type("new");
    store.flush();
    expect(await onDisk()).toBe("new");
    expect(await names()).toHaveLength(1);
    await rename.release();
    await settled(names);
    expect(await onDisk()).toBe("new");
    expect(problems).toEqual([]);
  });

  it("writes over a rename that happened and was not yet answered", async () => {
    const { disk, store, names, onDisk } = await world();
    const rename = disk.hold("rename", "after");
    const type = box(store);
    type("old");
    await rename.arrived();
    type("new");
    store.flush();
    expect(await onDisk()).toBe("new");
    await rename.release();
    await settled(names);
    expect(await onDisk()).toBe("new");
  });

  it("removes what that rename put there when the box has emptied", async () => {
    const { disk, store, onDisk } = await world();
    const rename = disk.hold("rename", "after");
    const type = box(store);
    type("sent at once");
    await rename.arrived();
    type(undefined);
    store.flush();
    expect(await onDisk()).toBeUndefined();
    await rename.release();
    await realDelay(50);
    expect(await onDisk()).toBeUndefined();
  });

  it("waits for a removal already asked for before writing", async () => {
    const { directory, disk, store, names, onDisk, shows } = await world();
    const type = box(store);
    type("old");
    await shows("old");
    const remove = disk.hold("rm");
    type(undefined);
    await remove.arrived();
    const [target] = remove.reached[0]!;
    disk.onPause(() => {
      rmSync(target!, { force: true });
      remove.happen();
    });
    type("new");
    store.flush();
    expect(await onDisk()).toBe("new");
    await remove.release();
    await realDelay(50);
    await settled(names);
    expect(await onDisk()).toBe("new");
    expect(target!.startsWith(directory)).toBe(true);
  });

  it("writes again after a removal that outlasted the wait", async () => {
    const { disk, store, onDisk, shows } = await world();
    const type = box(store);
    type("old");
    await shows("old");
    const remove = disk.hold("rm");
    type(undefined);
    await remove.arrived();
    type("new");
    store.flush();
    expect(await onDisk()).toBe("new");
    await remove.release();
    await realDelay(80);
    await shows("new");
  });

  it("drops a write still being prepared when the words go back to the saved ones", async () => {
    const { disk, store, onDisk, shows } = await world();
    const type = box(store);
    type("one");
    await shows("one");
    const write = disk.hold("writeFile");
    type("one more");
    await write.arrived();
    type("one");
    store.flush();
    await write.release();
    await realDelay(80);
    expect(await onDisk()).toBe("one");
  });

  it("is what a box opened again reads", async () => {
    const { disk, store } = await world();
    const write = disk.hold("writeFile");
    box(store)("still going");
    await write.arrived();
    expect(store.open("c1", () => undefined).saved?.box.text).toBe(
      "still going",
    );
    write.release();
  });
});

async function faulty() {
  const directory = join(await tempDir("eta-drafts-async-"), "tui-drafts");
  const broken = new Set<"rename" | "rm">();
  const times = { rename: 0, rm: 0 };
  const busy = (code: string) => Object.assign(new Error(code), { code });
  const fs: DraftFs = {
    ...draftFs,
    rename: async (from, to) => {
      if (broken.has("rename")) throw busy("EPERM");
      if (times.rename-- > 0) throw busy("EPERM");
      await draftFs.rename(from, to);
    },
    rm: async (path) => {
      if (broken.has("rm") && path.endsWith(".json")) throw busy("EBUSY");
      if (path.endsWith(".json") && times.rm-- > 0) throw busy("EBUSY");
      await draftFs.rm(path);
    },
  };
  const store = createDraftStore(directory, { idleMs: 10 }, fs);
  const problems: string[] = [];
  store.onProblem((problem) => problems.push(problem.reason));
  const onDisk = async (from = directory) => {
    const name = (await readdir(from).catch(() => [] as string[])).find(
      (entry) => entry.endsWith(".json"),
    );
    if (name === undefined) return undefined;
    const text = await readIfThere(join(from, name));
    if (text === undefined) return undefined;
    return (JSON.parse(text) as { box: { text: string } }).box.text;
  };
  const shows = (text: string | undefined) =>
    until(async () => (await onDisk()) === text, 5_000, `${text} on disk`);
  const failed = () =>
    until(() => problems.length > 0, 10_000, "the problem to be reported");
  return { directory, broken, times, store, problems, onDisk, shows, failed };
}

describe("a save that the disk refused", () => {
  it.each(["rename", "rm"] as const)(
    "tries a busy %s again without reporting it",
    async (op) => {
      const { times, store, problems, shows } = await faulty();
      const type = box(store);
      type("one");
      await shows("one");
      times[op] = 3;
      type(op === "rm" ? undefined : "two");
      await shows(op === "rm" ? undefined : "two");
      expect(problems).toEqual([]);
    },
  );

  it("is made again by the next flush", async () => {
    const { broken, store, onDisk, shows, failed } = await faulty();
    const type = box(store);
    type("first words");
    await shows("first words");
    broken.add("rename");
    type("first words and more");
    await failed();
    broken.clear();
    store.flush();
    expect(await onDisk()).toBe("first words and more");
  });

  it("removes the draft at the next flush after a busy rm", async () => {
    const { broken, store, onDisk, shows, failed } = await faulty();
    const type = box(store);
    type("ship it");
    await shows("ship it");
    broken.add("rm");
    type(undefined);
    await failed();
    broken.clear();
    store.flush();
    expect(await onDisk()).toBeUndefined();
  });

  it("makes a write refused on the way out again at the next flush", async () => {
    const directory = join(await tempDir("eta-drafts-async-"), "tui-drafts");
    let full = true;
    const store = createDraftStore(
      directory,
      { idleMs: 10_000 },
      {
        ...draftFs,
        replaceNow: (path, contents) => {
          if (full) throw Object.assign(new Error("full"), { code: "ENOSPC" });
          draftFs.replaceNow(path, contents);
        },
      },
    );
    box(store)("kept");
    store.flush();
    full = false;
    store.flush();
    const [name] = await readdir(directory);
    expect(await readFile(join(directory, name!), "utf8")).toContain("kept");
  });

  it("tries a busy rename again on the way out too", async () => {
    const directory = join(await tempDir("eta-drafts-async-"), "tui-drafts");
    let refusals = 3;
    const store = createDraftStore(
      directory,
      { idleMs: 10_000 },
      {
        ...draftFs,
        replaceNow: (path, contents) => {
          if (refusals-- > 0)
            throw Object.assign(new Error("busy"), { code: "EPERM" });
          draftFs.replaceNow(path, contents);
        },
      },
    );
    const problems: string[] = [];
    store.onProblem((problem) => problems.push(problem.reason));
    box(store)("kept");
    store.flush();
    expect(problems).toEqual([]);
    expect(store.open("c1", () => undefined).saved?.box.text).toBe("kept");
  });

  it("waits half a second in all on the way out, not for each conversation", async () => {
    const directory = join(await tempDir("eta-drafts-async-"), "tui-drafts");
    let clock = 0;
    let asked = 0;
    const store = createDraftStore(
      directory,
      { idleMs: 10 },
      {
        ...draftFs,
        rm: async (path) => {
          if (!path.endsWith(".json")) return draftFs.rm(path);
          asked++;
          await new Promise(() => {});
        },
        now: () => clock,
        pause: (ms) => {
          clock += ms;
        },
      },
    );
    const boxes = ["c1", "c2", "c3"].map((id) => {
      let now: Draft | undefined = draft(id);
      const slot = store.open(id, () => now);
      return (next: Draft | undefined) => {
        now = next;
        slot.changed();
      };
    });
    for (const type of boxes) type(draft("typed"));
    store.flush();
    for (const type of boxes) type(undefined);
    await until(() => asked === 3, 5_000, "three removals");
    clock = 0;
    for (const type of boxes) type(draft("again"));
    store.flush();
    expect(clock).toBeGreaterThanOrEqual(500);
    expect(clock).toBeLessThanOrEqual(510);
  });

  it("ignores what changes after it was closed, and retries what it closed with", async () => {
    const { store, onDisk, shows } = await faulty();
    const type = box(store);
    type("first");
    await shows("first");
    type("final words");
    store.close();
    type(undefined);
    store.flush();
    await realDelay(50);
    expect(await onDisk()).toBe("final words");
  });
});
