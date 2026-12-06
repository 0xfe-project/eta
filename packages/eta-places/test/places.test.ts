/**
 * Places on a real POSIX filesystem (a temporary home), and on a Windows one kept in memory, so
 * both sets of rules are exercised wherever the tests run.
 */
import type { PlaceRunner, RunResult } from "../src";
import { execFile } from "node:child_process";
import { EventEmitter, once } from "node:events";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Places, SEARCH_LIMITS } from "../src";
import { fakeFs } from "./fake-fs";

const ok = (stdout = ""): RunResult => ({ code: 0, stdout, stderr: "" });
const missing: RunResult = { code: 127, stdout: "", stderr: "", missing: true };
const hostOs = process.platform;
const isWin = hostOs === "win32";
const hostDisplay = (sub = ""): string =>
  sub === "" ? "~" : isWin ? `~\\${sub.replaceAll("/", "\\")}` : `~/${sub}`;

/** git and gh as asked: `gh` signed in or not, or not there. */
function programs(
  options: {
    git?: boolean;
    gh?: "ready" | "signed_out" | "missing";
    repos?: unknown[];
  } = {},
) {
  const calls: string[][] = [];
  const run: PlaceRunner = async (command, args) => {
    calls.push([command, ...args]);
    if (command === "git")
      return options.git === false ? missing : ok("git version 2.45.0");
    if (command === "gh") {
      const gh = options.gh ?? "missing";
      if (gh === "missing") return missing;
      if (args[0] === "--version") return ok("gh version 2.60.0");
      if (args[0] === "auth")
        return gh === "ready"
          ? ok()
          : {
              code: 1,
              stdout: "",
              stderr: "You are not logged into any GitHub hosts.",
            };
      return ok(JSON.stringify(options.repos ?? []));
    }
    return missing;
  };
  return { run, calls };
}

const made: string[] = [];
afterEach(async () => {
  for (const dir of made.splice(0))
    await rm(dir, { recursive: true, force: true });
});

async function home(): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "eta-places-")));
  made.push(dir);
  return dir;
}

const dirs = async (root: string, paths: string[]) => {
  for (const path of paths) await mkdir(join(root, path), { recursive: true });
};

describe("list", () => {
  it("lists directories only, marks hidden and git ones, and gives crumbs and display paths", async () => {
    const at = await home();
    await dirs(at, [
      "Developer/eta/.git",
      "Developer/notes",
      "Developer/.cache",
      "Developer/node_modules",
    ]);
    await writeFile(join(at, "Developer/readme.txt"), "x");
    const places = new Places({ home: at, os: hostOs, run: programs().run });
    const listing = await places.list("~/Developer");
    expect(listing.path).toBe(join(at, "Developer"));
    expect(listing.display).toBe(hostDisplay("Developer"));
    expect(listing.crumbs).toEqual([
      { name: "~", path: at },
      { name: "Developer", path: join(at, "Developer") },
    ]);
    expect(listing.parent).toEqual({ path: at, display: "~" });
    if (isWin) expect(listing.drives.length).toBeGreaterThan(0);
    else expect(listing.drives).toEqual([]);
    expect(
      listing.entries.map((e) => [e.name, e.hidden, e.git, e.display]),
    ).toEqual([
      [".cache", true, false, hostDisplay("Developer/.cache")],
      ["eta", false, true, hostDisplay("Developer/eta")],
      ["node_modules", false, false, hostDisplay("Developer/node_modules")],
      ["notes", false, false, hostDisplay("Developer/notes")],
    ]);
    expect(JSON.stringify(listing)).not.toContain("readme");
  });

  it("starts at the home, and says why it cannot list", async () => {
    const at = await home();
    await writeFile(join(at, "file"), "x");
    const places = new Places({ home: at, os: hostOs, run: programs().run });
    expect((await places.list()).path).toBe(at);
    await expect(places.list("~/nope")).rejects.toMatchObject({
      failure: { code: "not_found" },
    });
    await expect(places.list("~/file")).rejects.toMatchObject({
      failure: { code: "not_directory" },
    });
    await expect(places.list("relative")).rejects.toMatchObject({
      failure: { code: "not_absolute" },
    });
    await expect(
      places.list(isWin ? "/home/ada" : "C:\\Users"),
    ).rejects.toMatchObject({
      failure: { code: "invalid" },
    });
  });

  it("on Windows: backslashes, every drive, junctions and system folders hidden", async () => {
    const fs = fakeFs(
      "win32",
      [
        "C:\\Users\\Ada\\code\\eta\\.git",
        "C:\\Users\\Ada\\AppData\\Local",
        "C:\\Users\\Ada\\Documents",
        "D:\\work",
      ],
      {
        links: { "C:\\Users\\Ada\\My Documents": "C:\\Users\\Ada\\Documents" },
      },
    );
    const places = new Places({
      home: "C:\\Users\\Ada",
      os: "win32",
      fs,
      run: programs().run,
    });
    const listing = await places.list("~");
    expect(listing.path).toBe("C:\\Users\\Ada");
    expect(listing.display).toBe("~");
    expect(listing.drives).toEqual(["C:\\", "D:\\"]);
    expect(listing.entries.map((e) => [e.name, e.hidden])).toEqual([
      ["AppData", true],
      ["code", false],
      ["Documents", false],
      ["My Documents", true],
    ]);
    const code = await places.list("c:/users/ada/code");
    expect(code.entries).toMatchObject([
      {
        name: "eta",
        git: true,
        display: "~\\code\\eta",
        path: "c:\\users\\ada\\code\\eta",
      },
    ]);
    const drive = await places.list("D:");
    expect(drive).toMatchObject({
      path: "D:\\",
      parent: null,
      crumbs: [{ name: "D:", path: "D:\\" }],
    });
    await expect(places.list("/home/ada")).rejects.toMatchObject({
      failure: { code: "invalid" },
    });
  });
});

describe("search", () => {
  it("finds directories by name under the home, the name's match first", async () => {
    const at = await home();
    await dirs(at, [
      "Developer/eta/apps/web",
      "Developer/eta-web-old",
      "src/etaweb/.git",
      "Developer/website",
    ]);
    const places = new Places({ home: at, os: hostOs, run: programs().run });
    const found = await places.search("eta");
    expect(found.matches.map((m) => m.display).slice(0, 3)).toEqual([
      hostDisplay("Developer/eta"),
      hostDisplay("Developer/eta-web-old"),
      hostDisplay("src/etaweb"),
    ]);
    expect(
      found.matches.find((m) => m.display === hostDisplay("src/etaweb"))?.git,
    ).toBe(true);
    // Across the path when the name alone does not match.
    expect(
      (await places.search("eta web")).matches.map((m) => m.display),
    ).toContain(hostDisplay("Developer/eta/apps/web"));
    expect((await places.search("")).matches).toEqual([]);
  });

  it("skips node_modules, .git, hidden directories and links, and keeps to its depth", async () => {
    const at = await home();
    await dirs(at, [
      "a/node_modules/target-x",
      "a/.git/target-y",
      ".hidden/target-z",
      "a/b/c/d/e/f/g/target-deep",
      "a/target-ok",
    ]);
    const places = new Places({ home: at, os: hostOs, run: programs().run });
    const names = (await places.search("target")).matches.map((m) => m.name);
    expect(names).toEqual(["target-ok"]);
    expect(SEARCH_LIMITS.maxDepth).toBeLessThan(8);
  });

  it("returns at most what it is asked for, and says it stopped", async () => {
    const at = await home();
    await dirs(
      at,
      Array.from(
        { length: 12 },
        (_, i) => `proj-${String(i).padStart(2, "0")}`,
      ),
    );
    const places = new Places({ home: at, os: hostOs, run: programs().run });
    const found = await places.search("proj", 5);
    expect(found.matches).toHaveLength(5);
    expect(found.truncated).toBe(true);
    expect((await places.search("proj", 500)).matches).toHaveLength(12);
  });

  it("reuses a directory's listing for a moment", async () => {
    const at = await home();
    await dirs(at, ["one"]);
    let now = 1_000;
    const places = new Places({
      home: at,
      os: hostOs,
      run: programs().run,
      now: () => now,
    });
    expect((await places.search("two")).matches).toEqual([]);
    await dirs(at, ["two"]);
    expect((await places.search("two")).matches).toEqual([]);
    now += SEARCH_LIMITS.cacheMs + 1;
    expect((await places.search("two")).matches.map((m) => m.name)).toEqual([
      "two",
    ]);
  });

  it("a typed path lists inside it, hidden ones too", async () => {
    const at = await home();
    await dirs(at, ["Developer/new-thing", "Developer/newer", ".config/app"]);
    const places = new Places({ home: at, os: hostOs, run: programs().run });
    expect(
      (await places.search("~/Developer/new")).matches.map((m) => m.display),
    ).toEqual([
      hostDisplay("Developer/new-thing"),
      hostDisplay("Developer/newer"),
    ]);
    expect(
      (await places.search("~/.config")).matches.map((m) => m.display),
    ).toEqual([hostDisplay(".config")]);
    expect(
      (await places.search("~/.co")).matches.map((m) => m.display),
    ).toEqual([hostDisplay(".config")]);
    expect(
      (await places.search(`${at}/Developer/`)).matches.map((m) => m.display),
    ).toEqual([
      hostDisplay("Developer"),
      hostDisplay("Developer/new-thing"),
      hostDisplay("Developer/newer"),
    ]);
  });

  it("on Windows, a drive path is typed and the home is walked with backslashes", async () => {
    const fs = fakeFs("win32", [
      "C:\\Users\\Ada\\code\\eta",
      "C:\\Users\\Ada\\AppData\\eta-cache",
      "D:\\eta-data",
    ]);
    const places = new Places({
      home: "C:\\Users\\Ada",
      os: "win32",
      fs,
      run: programs().run,
    });
    expect((await places.search("eta")).matches.map((m) => m.display)).toEqual([
      "~\\code\\eta",
    ]);
    expect((await places.search("D:\\et")).matches.map((m) => m.path)).toEqual([
      "D:\\eta-data",
    ]);
    expect((await places.search("d:/")).matches.map((m) => m.path)).toEqual([
      "d:\\",
      "d:\\eta-data",
    ]);
    // A POSIX path on Windows is a name to look for, not a place.
    expect((await places.search("/eta")).matches.map((m) => m.display)).toEqual(
      ["~\\code\\eta"],
    );
  });

  it("completes only matching parent segments and reuses them across keystrokes", async () => {
    const a = "/disk/Open-Source";
    const b = "/disk/open-source";
    const c = "/other/Open-Source";
    const hints = ["/skip/not-open-source", a, b, c, `${a}/eta`, a];
    const fs = fakeFs("posix", [
      "/home",
      `${a}/WeApp-vite`,
      `${a}/weapp-vite`,
      `${a}/WeApp-vite/Src`,
      `${a}/.hidden`,
      `${a}/build`,
      `${b}/weapp-video`,
      `${c}/Weapp-View`,
    ]);
    const places = new Places({ home: "/home", os: "linux", fs });
    const found = await places.serve({
      op: "search",
      query: "open-source/weapp-v",
      knownDirs: hints,
    });
    const paths = [
      `${b}/weapp-video`,
      `${a}/WeApp-vite`,
      `${a}/weapp-vite`,
      `${c}/Weapp-View`,
    ];
    expect(found).toMatchObject({
      ok: true,
      value: { matches: paths.map((path) => ({ path })) },
    });
    expect(fs.listed).toEqual([a, b, c]);
    expect(
      (await places.search("open-source/", 10, hints)).matches.map(
        (m) => m.path,
      ),
    ).toEqual(paths);
    expect(fs.listed).toHaveLength(3);
    expect(
      (await places.search("open-source/WEAPP-VITE/s", 10, hints)).matches.map(
        (m) => m.path,
      ),
    ).toEqual([`${a}/WeApp-vite/Src`]);
    expect(fs.listed.slice(3)).toEqual([`${a}/WeApp-vite`, `${a}/weapp-vite`]);
    expect(fs.walked).toEqual([]);
  });

  it("uses local drive hints on Windows, never a share, drive root, or drive-relative guess", async () => {
    const parent = "D:\\Projects\\Open-Source";
    const fs = fakeFs("win32", [
      "C:\\home",
      `${parent}\\WeApp-vite`,
      `${parent}\\node_modules`,
    ]);
    const hints = [
      "\\\\nas\\share",
      "//nas/share/Open-Source",
      "C:\\",
      "D:",
      "D:folder",
      parent,
    ];
    const places = new Places({ home: "C:\\home", os: "win32", fs });
    expect((await places.search("D:foo", 10, hints)).matches).toEqual([]);
    expect(
      (await places.search("open-source\\..\\p", 10, hints)).matches,
    ).toEqual([]);
    expect(fs.listed).toEqual([]);
    for (const query of [
      "WeApp-vite",
      "OPEN-source\\",
      "projects/open-source\\w",
    ]) {
      expect(
        (await places.search(query, 10, hints)).matches.map((m) => m.path),
      ).toEqual([`${parent}\\WeApp-vite`]);
    }
    expect(fs.listed).toEqual([parent]);
    expect(fs.walked).toEqual([]);
  });

  it("treats a POSIX backslash as part of the name, not a directory separator", async () => {
    const path = "/work/open\\source/WeApp";
    const fs = fakeFs("posix", ["/home", path, "/other/open/source/wrong"]);
    const places = new Places({ home: "/home", os: "linux", fs });
    const found = await places.search("open\\source/w", 10, [
      "/work/open\\source",
      "/other/open/source",
    ]);
    expect(found.matches.map((m) => m.path)).toEqual([path]);
    expect(fs.listed).toEqual(["/work/open\\source"]);
    expect(fs.walked).toEqual([]);
  });

  it("bounds bare-name probes, ranks exact before prefix, and shares the fallback walk for prefixes", async () => {
    const roots = Array.from({ length: 18 }, (_, i) => `/work/dir-${i}`);
    const fs = fakeFs("posix", [
      "/home",
      ...roots,
      `${roots[0]}/weapp-more`,
      `${roots[1]}/WeApp`,
    ]);
    const places = new Places({ home: "/home", os: "linux", fs });
    const hints = [
      "/",
      "//nas/share",
      "/.hidden/path",
      "/foo/../open",
      ...roots,
    ];
    const [one, two] = await Promise.all([
      places.search("WeApp", 1, hints),
      places.search("wea", 10, hints),
    ]);
    expect(one.matches.map((m) => m.name)).toEqual(["WeApp"]);
    expect(one.truncated).toBe(true);
    expect(two.matches).toHaveLength(2);
    expect(fs.listed).toEqual(roots.slice(0, 8));
    expect(fs.walked).toEqual(["/home"]);
  });

  it("shares a cold fallback walk and caches stale hints as well as positive listings", async () => {
    const fs = fakeFs("posix", ["/home/only", "/work/empty"]);
    const places = new Places({ home: "/home", os: "linux", fs });
    const hints = ["/work/empty", "/work/missing"];
    const [a, b] = await Promise.all([
      places.search("only", 10, hints),
      places.search("onl", 10, hints),
    ]);
    expect(a.matches.map((m) => m.path)).toEqual(["/home/only"]);
    expect(b.matches).toEqual(a.matches);
    expect(fs.listed).toEqual(hints);
    expect(fs.walked).toEqual(["/home", "/home/only"]);
    await places.search("other", 10, hints);
    expect(fs.listed).toHaveLength(2);
    expect(fs.walked).toHaveLength(2);
    await places.mkdir("/work/empty", "other");
    expect(
      (await places.search("other", 10, hints)).matches.map((m) => m.path),
    ).toEqual(["/work/empty/other"]);
    expect(fs.listed).toEqual([...hints, "/work/empty"]);
    expect(fs.walked).toHaveLength(2);
  });

  it("returns fast roots while a slow one is still pending without starting it twice", async () => {
    vi.useFakeTimers();
    const gate = new EventEmitter();
    try {
      const roots = ["/slow/code", "/local/code"];
      const fs = fakeFs("posix", ["/home", `${roots[1]}/weapp`]);
      const list = fs.list;
      let slow = 0;
      fs.list = async (dir, cap) => {
        if (dir === roots[0]) {
          slow++;
          await once(gate, "release");
        }
        return await list(dir, cap);
      };
      const places = new Places({ home: "/home", os: "linux", fs });
      for (const query of ["code/we", "code/wea"]) {
        const pending = places.search(query, 10, roots);
        await vi.advanceTimersByTimeAsync(101);
        const found = await pending;
        expect(found.matches.map((m) => m.path)).toEqual(["/local/code/weapp"]);
        expect(found.truncated).toBe(true);
      }
      expect(slow).toBe(1);
      expect(fs.listed).toEqual([roots[1]!]);
      expect(fs.walked).toEqual([]);
    } finally {
      gate.emit("release");
      vi.useRealTimers();
    }
  });

  it("shares the first listing deadline, retains physical read slots, and caches the eventual answers", async () => {
    vi.useFakeTimers();
    const gate = new EventEmitter();
    const released = once(gate, "release");
    try {
      const roots = Array.from({ length: 8 }, (_, i) => `/mnt/${i}/code`);
      const extra = "/local/code";
      const fs = fakeFs("posix", [
        "/home",
        ...roots.map((dir) => `${dir}/web`),
        `${extra}/web`,
      ]);
      const started: string[] = [];
      const list = fs.list;
      fs.list = async (path, cap) => {
        started.push(path);
        if (path !== extra) await released;
        return await list(path, cap);
      };
      const places = new Places({ home: "/home", os: "linux", fs });
      const first = places.search("code/we", 10, roots);
      await vi.advanceTimersByTimeAsync(75);
      const completed = vi.fn();
      void places.search("code/web", 10, roots).then(completed);
      await vi.advanceTimersByTimeAsync(25);
      expect(await first).toMatchObject({ matches: [], truncated: true });
      // The overlapping query joins the first 100ms, not a fresh 100ms wait.
      expect(completed).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ matches: [], truncated: true }),
      );

      await vi.advanceTimersByTimeAsync(SEARCH_LIMITS.cacheMs + 1);
      completed.mockClear();
      for (let i = 0; i < 16; i++) {
        void places
          .search("code/we", 10, [...roots.slice(1), extra])
          .then(completed);
      }
      // No timer tick for a new wait and no slot for a ninth read, even beyond the cache TTL.
      await vi.advanceTimersByTimeAsync(0);
      expect(completed).toHaveBeenCalledTimes(16);
      expect(started).toEqual(roots);

      gate.emit("release");
      await vi.advanceTimersByTimeAsync(0);
      const warm = await places.search("code/web", 10, roots);
      expect(warm.matches.map(({ path }) => path)).toEqual(
        roots.map((dir) => `${dir}/web`),
      );
      expect(started).toEqual(roots);
      expect(
        (await places.search("code/web", 1, [extra])).matches[0]?.path,
      ).toBe(`${extra}/web`);
    } finally {
      gate.emit("release");
      vi.useRealTimers();
    }
  });

  it.skipIf(isWin)(
    "does not discover projects through symlink children or symlink roots",
    async () => {
      const at = await home();
      await dirs(at, ["home", "real/weapp", "workspace/ordinary"]);
      await symlink(join(at, "real"), join(at, "workspace", "link"));
      const places = new Places({ home: join(at, "home"), os: hostOs });
      const hints = [join(at, "workspace"), join(at, "workspace", "link")];
      expect(
        (await places.search("workspace/", 10, hints)).matches.map(
          (m) => m.name,
        ),
      ).toEqual(["ordinary"]);
      expect((await places.search("weapp", 10, hints)).matches).toEqual([]);
    },
  );

  it("falls back on a missing leaf but keeps an empty recognized directory empty", async () => {
    const hints = ["/outside/open-source", "/outside/empty"];
    const target = "/home/dev/else/open-source/weapp-vite";
    const fs = fakeFs("posix", [
      "/outside/open-source/old",
      "/outside/empty",
      target,
    ]);
    const places = new Places({ home: "/home", os: "linux", fs });
    expect((await places.search("empty/", 10, hints)).matches).toEqual([]);
    expect(fs.walked).toEqual([]);
    expect(
      (await places.search("open-source/weapp-vite", 10, hints)).matches.map(
        (m) => m.path,
      ),
    ).toEqual([target]);
    expect(fs.listed).toEqual(["/outside/empty", "/outside/open-source"]);
    expect(fs.walked.filter((path) => path === "/home")).toHaveLength(1);
  });

  it("merges bare-name hints with exact home matches at any depth, before applying the limit", async () => {
    const fs = fakeFs("posix", [
      "/mnt/work/api-copy",
      "/home/dev/else/api",
      "/home/dev/api-copy",
    ]);
    const places = new Places({ home: "/home", os: "linux", fs });
    const hints = ["/mnt/work", "/home/dev"];
    expect(await places.search("api", 1, hints)).toMatchObject({
      matches: [{ path: "/home/dev/else/api" }],
      truncated: true,
    });
    const all = await places.search("api", 10, hints);
    expect(all.matches.map((row) => row.path)).toEqual([
      "/home/dev/else/api",
      "/home/dev/api-copy",
      "/mnt/work/api-copy",
    ]);
    expect(all.truncated).toBe(false);
  });

  it("falls back for an unconfirmed trailing parent, filters unrelated paths, and preserves partial misses", async () => {
    const hints = Array.from({ length: 9 }, (_, i) => `/mnt/${i}/src`);
    const fs = fakeFs("posix", [
      "/home/not-src/logs",
      "/home/SRC/other",
      "/home/dev/src/child/grandchild",
    ]);
    const places = new Places({ home: "/home", os: "linux", fs });
    const found = await places.search("src/", 10, hints);
    expect(found.matches.map((row) => row.path)).toEqual([
      "/home/dev/src/child",
      "/home/SRC/other",
    ]);
    expect(found.truncated).toBe(true);
    expect(await places.search("absent", 10, hints)).toMatchObject({
      matches: [],
      truncated: true,
    });
    expect(fs.listed).toHaveLength(8);
  });

  it("shares one 100ms deadline between hint listings and git metadata without losing healthy rows", async () => {
    vi.useFakeTimers();
    const gate = new EventEmitter();
    try {
      const fs = fakeFs("posix", [
        "/home",
        "/mnt/code/good/.git",
        "/mnt/code/plain",
        "/mnt/code/stuck/.git",
        "/mnt/code/unreadable",
      ]);
      const list = fs.list;
      fs.list = async (path, cap) => {
        await once(gate, "list");
        return await list(path, cap);
      };
      const stat = fs.stat;
      let probes = 0;
      const released = once(gate, "release");
      fs.stat = async (path) => {
        if (path === "/mnt/code/unreadable/.git") throw new Error("denied");
        if (path === "/mnt/code/stuck/.git") {
          probes++;
          await released;
        }
        return await stat(path);
      };
      const places = new Places({ home: "/home", os: "linux", fs });
      const pending = places.search("code/", 10, ["/mnt/code"]);
      await vi.advanceTimersByTimeAsync(70);
      gate.emit("list");
      await vi.advanceTimersByTimeAsync(30);
      const { matches } = await pending;
      expect(matches.map(({ name, git }) => [name, git])).toEqual([
        ["good", true],
        ["plain", false],
        ["stuck", undefined],
        ["unreadable", undefined],
      ]);
      expect(matches[2]).not.toHaveProperty("git");
      expect(
        (await places.search("code/st", 10, ["/mnt/code"])).matches[0],
      ).not.toHaveProperty("git");
      expect(probes).toBe(1);
      gate.emit("release");
      await vi.advanceTimersByTimeAsync(1);
      expect(matches[2]).not.toHaveProperty("git");
      expect(
        (await places.search("code/st", 10, ["/mnt/code"])).matches[0]?.git,
      ).toBe(true);
      expect(fs.walked).toEqual([]);
    } finally {
      gate.emit("release");
      vi.useRealTimers();
    }
  });

  it("bounds outstanding git probes on merged results across subsequent keystrokes", async () => {
    vi.useFakeTimers();
    const gate = new EventEmitter();
    try {
      const root = "/mnt/work";
      const fs = fakeFs("posix", [
        "/home/deep/api",
        ...Array.from({ length: 20 }, (_, i) => `${root}/api-copy${i}`),
      ]);
      const started: string[] = [];
      const stat = fs.stat;
      fs.stat = async (path) => {
        started.push(path);
        await once(gate, "release");
        return await stat(path);
      };
      const places = new Places({ home: "/home", os: "linux", fs });
      const pending = places.search("api", 30, [root]);
      await vi.advanceTimersByTimeAsync(100);
      const first = await pending;
      expect(first.matches).toHaveLength(21);
      expect(first.matches[0]?.path).toBe("/home/deep/api");
      expect(first.matches.every((row) => !("git" in row))).toBe(true);
      expect(started).toHaveLength(8);
      for (const query of ["ap", "api", "work/api-c", "work/api-copy1"]) {
        expect(
          (await places.search(query, 30, [root])).matches.length,
        ).toBeGreaterThan(0);
      }
      expect(started).toHaveLength(8);
      expect(fs.listed).toEqual([root]);
      gate.emit("release");
      await vi.advanceTimersByTimeAsync(1);
      expect(started).toHaveLength(8);
    } finally {
      gate.emit("release");
      vi.useRealTimers();
    }
  });

  it("shares and invalidates both listing caches by Windows identity while preserving native path spelling", async () => {
    const root = "D:\\Work";
    const alias = "d:\\work";
    const fs = fakeFs("win32", [
      "C:\\home\\Fresh\\unrelated",
      `${root}\\Old`,
      `${root}\\Freshness`,
    ]);
    const places = new Places({ home: "C:\\home", os: "win32", fs });
    const children = async (parent: string) => [
      (await places.search(`${parent}\\fr`)).matches.map((row) => row.name),
      (await places.search("work/fr", 10, [parent])).matches.map(
        (row) => row.name,
      ),
    ];
    expect(await children(root)).toEqual([["Freshness"], ["Freshness"]]);
    expect(await children(alias)).toEqual([["Freshness"], ["Freshness"]]);
    expect(fs.listed).toEqual([root, root]);
    const target = `${root}\\Fresh`;
    expect(
      (await places.search("Fresh/", 10, [target])).matches.map(
        (row) => row.name,
      ),
    ).toEqual(["unrelated"]);
    const sibling = `${root}\\Freshness`;
    expect((await places.search("Freshness/", 10, [sibling])).matches).toEqual(
      [],
    );
    await fs.mkdir(`${sibling}\\external`);
    await places.mkdir(alias, "Fresh");
    expect(await children(root)).toEqual([
      ["Fresh", "Freshness"],
      ["Fresh", "Freshness"],
    ]);
    expect((await places.search("Fresh/", 10, [target])).matches).toEqual([]);
    expect((await places.search("Freshness/", 10, [sibling])).matches).toEqual(
      [],
    );
    expect(fs.listed).toEqual([
      root,
      root,
      target,
      sibling,
      root,
      root,
      target,
    ]);
  });

  it("invalidates typed and known listings after a real local clone", async () => {
    const at = await home();
    const root = join(at, "Work");
    const origin = join(at, "origin");
    const machineHome = join(at, "home");
    const target = join(root, "copy");
    const src = join(target, "src");
    await dirs(at, ["Work", "home", "origin/src/module"]);
    await writeFile(join(origin, "src/module/tracked"), "tracked");
    const exec = promisify(execFile);
    await exec("git", ["init", "-q", origin]);
    await exec("git", ["-C", origin, "add", "src"]);
    await exec("git", [
      "-C",
      origin,
      "-c",
      "user.name=test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-qm",
      "source",
    ]);
    const places = new Places({
      home: machineHome,
      os: hostOs,
      run: programs().run,
    });
    const typed = join(root, "co");
    expect((await places.search(typed)).matches).toEqual([]);
    expect((await places.search("Work/", 10, [root])).matches).toEqual([]);
    expect((await places.search("copy/", 10, [target])).matches).toEqual([]);
    expect((await places.search("src/", 10, [src])).matches).toEqual([]);
    await places.clone({
      op: "clone",
      url: pathToFileURL(origin).href,
      target: join(isWin ? root.toLowerCase() : root, "copy"),
    });
    for (const found of [
      await places.search(typed),
      await places.search("Work/", 10, [root]),
    ]) {
      expect(found.matches).toMatchObject([{ name: "copy", git: true }]);
    }
    expect(
      (await places.search("copy/", 10, [target])).matches.map(
        (row) => row.path,
      ),
    ).toEqual([src]);
    expect(
      (await places.search("src/", 10, [src])).matches.map((row) => row.path),
    ).toEqual([join(src, "module")]);
  });

  it("prefers literal spelling even when the result limit is one", async () => {
    const root = "/outside/code";
    const fs = fakeFs("posix", [
      "/home",
      `${root}/Repo`,
      `${root}/repo`,
      `${root}/repo-more`,
    ]);
    const places = new Places({ home: "/home", os: "darwin", fs });
    for (const name of ["Repo", "repo"]) {
      const result = await places.search(`code/${name}`, 1, [root]);
      expect(result.matches.map((m) => m.name)).toEqual([name]);
      expect(result.truncated).toBe(true);
    }
    expect(fs.listed).toEqual([root]);
    expect(fs.walked).toEqual([]);
  });

  it("does not let a read begun before mkdir overwrite the refreshed cache", async () => {
    const root = "/work/code";
    const fs = fakeFs("posix", ["/home", root]);
    const gate = new EventEmitter();
    const snapshotTaken = once(gate, "snapshot");
    const list = fs.list;
    fs.list = async (path, limit) => {
      const snapshot = await list(path, limit);
      if (fs.listed.length === 1) {
        gate.emit("snapshot");
        await once(gate, "release");
      }
      return snapshot;
    };
    const places = new Places({ home: "/home", os: "linux", fs });
    const old = places.search("code/", 5, [root]);
    await snapshotTaken;
    await places.mkdir(root, "new");
    const refreshed = await places.search("code/", 5, [root]);
    expect(refreshed.matches.map((m) => m.name)).toEqual(["new"]);
    gate.emit("release");
    await old;
    expect((await places.search("code/", 5, [root])).matches).toEqual(
      refreshed.matches,
    );
    expect(fs.listed).toEqual([root, root]);
    expect(fs.walked).toEqual([]);
  });
});

describe("mkdir", () => {
  it("makes one directory in a parent that is there", async () => {
    const at = await home();
    const places = new Places({ home: at, os: hostOs, run: programs().run });
    expect(await places.mkdir("~", "fresh")).toEqual({
      path: join(at, "fresh"),
      display: hostDisplay("fresh"),
    });
    expect((await places.list("~/fresh")).entries).toEqual([]);
    await expect(places.mkdir("~", "fresh")).rejects.toMatchObject({
      failure: { code: "exists" },
    });
    await expect(places.mkdir("~/missing", "x")).rejects.toMatchObject({
      failure: { code: "not_found" },
    });
    await expect(places.mkdir("~", "a/b")).rejects.toMatchObject({
      failure: { code: "invalid" },
    });
    await expect(places.mkdir("~", "..")).rejects.toMatchObject({
      failure: { code: "invalid" },
    });
  });

  it("on Windows: a drive parent, and the names Windows refuses", async () => {
    const fs = fakeFs("win32", ["C:\\Users\\Ada", "D:\\work"]);
    const places = new Places({
      home: "C:\\Users\\Ada",
      os: "win32",
      fs,
      run: programs().run,
    });
    expect(await places.mkdir("D:/work", "eta")).toEqual({
      path: "D:\\work\\eta",
      display: "D:\\work\\eta",
    });
    expect(await places.mkdir("~", "proj")).toEqual({
      path: "C:\\Users\\Ada\\proj",
      display: "~\\proj",
    });
    await expect(places.mkdir("~", "con")).rejects.toMatchObject({
      failure: { code: "invalid" },
    });
    await expect(places.mkdir("~", "a\\b")).rejects.toMatchObject({
      failure: { code: "invalid" },
    });
  });
});

describe("resolve", () => {
  it("says what is there, by the machine's rules", async () => {
    const at = await home();
    await writeFile(join(at, "f"), "x");
    const places = new Places({ home: at, os: hostOs, run: programs().run });
    expect(await places.resolve("~/")).toEqual({
      path: at,
      display: "~",
      exists: true,
      directory: true,
    });
    expect(await places.resolve("~/f")).toMatchObject({
      exists: true,
      directory: false,
    });
    expect(await places.resolve("~/none")).toMatchObject({ exists: false });
    const fs = fakeFs("win32", ["C:\\Users\\Ada\\code"]);
    const win = new Places({
      home: "C:\\Users\\Ada",
      os: "win32",
      fs,
      run: programs().run,
    });
    expect(await win.resolve("C:/Users/Ada/code/")).toEqual({
      path: "C:\\Users\\Ada\\code",
      display: "~\\code",
      exists: true,
      directory: true,
    });
    await expect(win.resolve("/home/ada")).rejects.toMatchObject({
      failure: { code: "invalid" },
    });
  });
});

describe("capabilities and repositories", () => {
  it("says whether git is there and whether gh is signed in, and remembers for a while", async () => {
    const at = await home();
    const ready = programs({ gh: "ready" });
    let now = 0;
    const places = new Places({
      home: at,
      os: hostOs,
      run: ready.run,
      now: () => now,
    });
    expect(await places.capabilities()).toEqual({
      flavor: isWin ? "win32" : "posix",
      home: at,
      git: true,
      gh: "ready",
      mkdir: true,
    });
    await places.capabilities();
    expect(ready.calls.filter(([c]) => c === "git")).toHaveLength(1);
    now = 60_000;
    await places.capabilities();
    expect(ready.calls.filter(([c]) => c === "git")).toHaveLength(2);
    expect(
      await new Places({
        home: at,
        os: hostOs,
        run: programs({ git: false, gh: "signed_out" }).run,
      }).capabilities(),
    ).toMatchObject({ git: false, gh: "signed_out" });
    expect(
      await new Places({
        home: at,
        os: hostOs,
        run: programs().run,
      }).capabilities(),
    ).toMatchObject({ gh: "missing" });
  });

  it("searches repositories with gh when signed in, and only offers pasting when not", async () => {
    const at = await home();
    const ready = programs({
      gh: "ready",
      repos: [
        {
          fullName: "0xfe-project/eta",
          description: "",
          updatedAt: "2026-11-18T00:00:00Z",
          url: "https://github.com/0xfe-project/eta",
        },
      ],
    });
    const places = new Places({ home: at, os: hostOs, run: ready.run });
    expect(await places.repos("eta")).toEqual({
      available: true,
      repos: [
        {
          id: "gh:0xfe-project/eta",
          nameWithOwner: "0xfe-project/eta",
          cloneUrl: "0xfe-project/eta",
          description: null,
          updatedAt: "2026-11-18T00:00:00Z",
        },
      ],
    });
    expect(ready.calls.at(-1)?.slice(0, 4)).toEqual([
      "gh",
      "search",
      "repos",
      "eta",
    ]);
    await places.repos("");
    expect(ready.calls.at(-1)?.slice(0, 3)).toEqual(["gh", "repo", "list"]);
    const out = new Places({
      home: at,
      os: hostOs,
      run: programs({ gh: "signed_out" }).run,
    });
    expect(await out.repos("eta")).toEqual({
      available: false,
      reason: "gh_signed_out",
    });
  });
});

describe("serve", () => {
  it("answers an op with its value, or its failure's code, never a throw", async () => {
    const at = await home();
    const places = new Places({ home: at, os: hostOs, run: programs().run });
    expect(await places.serve({ op: "resolve", path: "~" })).toMatchObject({
      ok: true,
      value: { path: at },
    });
    expect(await places.serve({ op: "list", path: "nowhere" })).toEqual({
      ok: false,
      failure: { code: "not_absolute" },
    });
    expect(await places.serve({ op: "teleport" } as never)).toMatchObject({
      ok: false,
      failure: { code: "unsupported" },
    });
  });
});
