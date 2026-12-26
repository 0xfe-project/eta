import type { Draft, DraftPart, DraftStore } from "../../src/config/drafts";
import {
  link,
  readdir,
  readFile,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { draftFs } from "../../src/config/draft-file";
import { createDraftStore } from "../../src/config/drafts";
import { tempDir, until } from "../support/temp";
import { draftRuns } from "../ui-support/draft-runs";
import { realDelay } from "../ui-support/render";

const draft = (text: string, patch: Partial<DraftPart> = {}): Draft => ({
  box: { text, pastes: new Map(), files: [], ...patch },
  waiting: [],
});

async function world() {
  const directory = join(await tempDir("eta-drafts-"), "tui-drafts");
  const runs = draftRuns();
  const store = (options?: Parameters<typeof createDraftStore>[1]) =>
    createDraftStore(directory, options, draftFs, runs.next());
  const beside = () => createDraftStore(directory, {}, draftFs, runs.beside());
  const files = async () =>
    (await readdir(directory).catch(() => [])).filter((name) =>
      name.endsWith(".json"),
    );
  return { directory, store, beside, files };
}

function writer(store: DraftStore, id: string, first?: Draft) {
  let now = first;
  const slot = store.open(id, () => now);
  return {
    saved: slot.saved,
    write: (next: Draft | undefined) => {
      now = next;
      slot.changed();
    },
    put: (next: Draft | undefined) => {
      now = next;
      slot.changed();
      store.flush();
    },
  };
}

function fakeClock() {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
}

const readBack = (store: DraftStore, id: string) =>
  store.open(id, () => undefined).saved;

describe("drafts on disk", () => {
  it("is read back by another instance, pastes and files included", async () => {
    const { store } = await world();
    const written = draft("see [paste #1 +12 lines]", {
      pastes: new Map([[1, "a\nb"]]),
      files: [{ id: "f1", name: "a.txt", contentType: "text/plain", size: 3 }],
      clientId: "client-1",
      since: 42,
    });
    writer(store(), "c1").put(written);
    expect(readBack(store(), "c1")).toEqual(written);
  });

  it.skipIf(process.platform === "win32")(
    "is private to the user",
    async () => {
      const { store, directory, files } = await world();
      writer(store(), "c1").put(draft("secret"));
      const [name] = await files();
      expect((await stat(join(directory, name!))).mode & 0o777).toBe(0o600);
      expect((await stat(directory)).mode & 0o777).toBe(0o700);
    },
  );

  it("waits for a pause in typing before writing", async () => {
    const { store, files } = await world();
    fakeClock();
    const typing = writer(store({ idleMs: 40 }), "c1");
    typing.write(draft("h"));
    vi.advanceTimersByTime(39);
    expect(await files()).toEqual([]);
    vi.advanceTimersByTime(1);
    vi.useRealTimers();
    await until(async () => (await files()).length === 1, 5_000, "the draft");
  });

  it("writes during typing that never pauses", async () => {
    const { store, files } = await world();
    fakeClock();
    const typing = writer(store({ idleMs: 50, mostMs: 120 }), "c1");
    for (let i = 0; i < 6; i++) {
      typing.write(draft("x".repeat(i + 1)));
      vi.advanceTimersByTime(20);
    }
    vi.useRealTimers();
    await until(async () => (await files()).length === 1, 5_000, "the draft");
  });

  it("removes the file when the draft is sent or cleared", async () => {
    const { store, files } = await world();
    const typing = writer(store(), "c1");
    typing.put(draft("to send"));
    typing.put(undefined);
    expect(await files()).toEqual([]);
  });

  it("leaves another instance's draft alone when this one only ever saw an empty box", async () => {
    const { store, beside } = await world();
    const idle = writer(store(), "c1");
    writer(beside(), "c1").put(draft("theirs"));
    idle.put(undefined);
    expect(readBack(store(), "c1")?.box.text).toBe("theirs");
  });

  it("keeps what two instances write for two conversations", async () => {
    const { store } = await world();
    const first = writer(store(), "c1");
    const second = writer(store(), "c2");
    first.write(draft("one"));
    second.write(draft("two"));
    first.put(draft("one more"));
    second.put(draft("two more"));
    const after = store();
    expect(readBack(after, "c1")?.box.text).toBe("one more");
    expect(readBack(after, "c2")?.box.text).toBe("two more");
  });

  it("starts with an empty box over a broken file, and writes over it", async () => {
    const { store, directory, files } = await world();
    writer(store(), "c1").put(draft("good"));
    const [name] = await files();
    for (const broken of ['{"text": "go', "null", '{"text": 3}', ""]) {
      await writeFile(join(directory, name!), broken);
      expect(readBack(store(), "c1")).toBeUndefined();
    }
    writer(store(), "c1").put(draft("again"));
    expect(readBack(store(), "c1")?.box.text).toBe("again");
  });

  it("replaces the file whole, leaving the old one as it was", async () => {
    const { store, directory, files } = await world();
    const typing = writer(store(), "c1");
    typing.put(draft("old"));
    const [name] = await files();
    const before = join(directory, "before");
    await link(join(directory, name!), before);
    typing.put(draft("new"));
    expect(await readFile(before, "utf8")).toContain("old");
  });

  it("reads over a temporary file left half written", async () => {
    const { store, directory, files } = await world();
    writer(store(), "c1").put(draft("whole"));
    const [name] = await files();
    const half = join(directory, `.${name}.1234.dead.tmp`);
    await writeFile(half, '{"text": "half');
    expect(readBack(store(), "c1")?.box.text).toBe("whole");
    const [now] = await files();
    const old = new Date(Date.now() - 3 * 24 * 3600_000);
    await utimes(half, old, old);
    store();
    await until(
      async () => (await readdir(directory)).join() === now,
      5_000,
      "the abandoned file gone",
    );
  });

  it("writes nothing outside its directory whatever the id says", async () => {
    const { store, directory, files } = await world();
    writer(store(), "../../escape").put(draft("x"));
    expect(await files()).toHaveLength(1);
    expect(await readdir(join(directory, ".."))).toEqual(["tui-drafts"]);
    expect(readBack(store(), "../../escape")?.box.text).toBe("x");
  });

  it("keeps only the newest drafts, and none older than the limit", async () => {
    const { store, directory, files } = await world();
    const limited = () => store({ keep: 3, maxAgeMs: 24 * 3600_000 });
    const first = limited();
    for (let i = 0; i < 5; i++) {
      writer(first, `c${i}`).put(draft(`text ${i}`));
      await realDelay(20);
    }
    first.close();
    limited();
    await until(
      async () => (await files()).length === 3,
      5_000,
      "three drafts",
    );
    const after = limited();
    expect(readBack(after, "c0")).toBeUndefined();
    expect(readBack(after, "c4")?.box.text).toBe("text 4");
    const old = new Date(Date.now() - 2 * 24 * 3600_000);
    for (const name of await files())
      await utimes(join(directory, name), old, old);
    limited();
    await until(async () => (await files()).length === 0, 5_000, "no drafts");
  });

  it("prunes nothing a running instance owns", async () => {
    const { store, beside, directory, files } = await world();
    writer(store(), "c1").put(draft("still being written"));
    const old = new Date(Date.now() - 2 * 24 * 3600_000);
    for (const name of await files())
      await utimes(join(directory, name), old, old);
    const half = join(directory, ".left.tmp");
    await writeFile(half, "");
    await utimes(half, old, old);
    beside();
    createDraftStore(
      directory,
      { keep: 0, maxAgeMs: 1 },
      draftFs,
      draftRuns().beside(),
    );
    await realDelay(100);
    expect(await files()).toHaveLength(1);
  });

  it("takes changes only from the box that opened the conversation last", async () => {
    const { store } = await world();
    const one = store();
    const before = writer(one, "c1");
    before.write(draft("typed before the reconnect"));
    const after = writer(one, "c1");
    expect(after.saved?.box.text).toBe("typed before the reconnect");
    after.put(draft("typed after"));
    before.put(draft("stale"));
    expect(readBack(store(), "c1")?.box.text).toBe("typed after");
  });

  it("names the files its drafts refer to", async () => {
    const { store } = await world();
    const one = store();
    writer(one, "c1").put(
      draft("x", {
        files: [{ id: "f1", name: "a", contentType: "text/plain", size: 1 }],
      }),
    );
    expect([...one.close()]).toEqual(["f1"]);
  });

  it("reports a draft it could not write, without throwing", async () => {
    const { directory, store } = await world();
    await writeFile(directory, "a file where the directory goes");
    const one = store();
    const problems: string[] = [];
    one.onProblem((problem) => problems.push(problem.reason));
    expect(() => writer(one, "c1").put(draft("x"))).not.toThrow();
    expect(problems).toEqual(["io"]);
    expect(await readFile(directory, "utf8")).toContain("a file");
  });
});
