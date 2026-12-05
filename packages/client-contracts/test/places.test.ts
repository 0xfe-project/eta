import type { FlowMachine, PlaceRef } from "../src";
import { describe, expect, it } from "vitest";
import {
  activeRowIndex,
  back,
  buildSuggestions,
  chooseMachine,
  chooseMethod,
  chooseNewParent,
  chooseRepo,
  cloneUrlOf,
  compareMatchScores,
  currentPage,
  foldsCase,
  isOpenablePath,
  machineOptions,
  manualRepoChoices,
  methodOptions,
  moveActive,
  openBrowse,
  openFlow,
  repoName,
  scorePathMatch,
  setActive,
  setBusy,
  setError,
  setMachines,
  setQuery,
  setShowHidden,
  TYPED_PATH_KEY,
} from "../src";

const primary: FlowMachine = {
  id: "m1",
  name: "studio",
  kind: "primary",
  status: "online",
};
const box: FlowMachine = {
  id: "m2",
  name: "gpu-box",
  kind: "daemon",
  status: "online",
};
const attic: FlowMachine = {
  id: "m3",
  name: "attic",
  kind: "daemon",
  status: "offline",
};
const nas: FlowMachine = {
  id: "m4",
  name: "nas",
  kind: "ssh",
  status: "online",
};
const ref = (path: string, display = path): PlaceRef => ({ path, display });

describe("the matcher", () => {
  it("ranks exact, whole word, prefix, word start, substring, then scattered", () => {
    const tiers = ["eta", "my eta", "etalon", "x-etab", "beta", "e-t-a"].map(
      (text) => scorePathMatch("eta", text)?.tier,
    );
    expect(tiers).toEqual([0, 1, 2, 3, 4, 5]);
    expect(scorePathMatch("zz", "eta")).toBeNull();
  });

  it("matches across separators when the text does not match as typed", () => {
    expect(
      scorePathMatch("eta web", "~/Developer/eta/apps/web"),
    ).not.toBeNull();
    expect(scorePathMatch("ETA", "~/Developer/eta")).toMatchObject({
      offset: 12,
    });
    const a = scorePathMatch("dev", "~/src/my-dev-box")!;
    const b = scorePathMatch("dev", "~/Developer")!;
    expect(compareMatchScores(a, b)).toBeLessThan(0);
  });
});

describe("what can be opened as typed", () => {
  it("goes by the machine's system, not the client's", () => {
    expect(isOpenablePath("/srv/x", "posix")).toBe(true);
    expect(isOpenablePath("~", "posix")).toBe(true);
    expect(isOpenablePath("~/x", "win32")).toBe(true);
    expect(isOpenablePath("~\\x", "win32")).toBe(true);
    expect(isOpenablePath("C:\\x", "win32")).toBe(true);
    expect(isOpenablePath("c:/x", "win32")).toBe(true);
    expect(isOpenablePath("\\\\nas\\share", "win32")).toBe(true);
    expect(isOpenablePath("C:\\x", "posix")).toBe(false);
    expect(isOpenablePath("\\\\nas\\share", "posix")).toBe(false);
    expect(isOpenablePath("/srv/x", "win32")).toBe(false);
    expect(isOpenablePath("eta", "posix")).toBe(false);
  });
});

describe("suggestions", () => {
  const recent = [
    ref("/h/Developer/eta", "~/Developer/eta"),
    ref("/h/Developer/axp", "~/Developer/axp"),
  ];
  const found = [
    ref("/h/src/etaweb", "~/src/etaweb"),
    ref("/h/Developer/eta", "~/Developer/eta"),
  ];

  it("lists only the recent ones with nothing typed", () => {
    expect(
      buildSuggestions({ query: " ", flavor: "posix", recent, found }),
    ).toEqual([
      { kind: "recent", place: recent[0] },
      { kind: "recent", place: recent[1] },
    ]);
  });

  it("filters the recent ones with the same matcher, then the machine's in its order, each once", () => {
    expect(
      buildSuggestions({ query: "eta", flavor: "posix", recent, found }),
    ).toEqual([
      { kind: "recent", place: recent[0] },
      { kind: "found", place: found[0] },
    ]);
  });

  it("ranks exact segment suffixes and prefixes above fuzzy recent paths, without merging roots or case", () => {
    const fuzzy = ref("/tmp/not-open-source/weapp-vite/notes");
    const wrongCase = ref("/a/Open-Source/Weapp-Vite");
    const prefix = ref("/a/open-source/weapp-vite-tools");
    const one = ref("/b/open-source/weapp-vite");
    const two = ref("/c/open-source/weapp-vite");
    expect(
      buildSuggestions({
        query: "open-source/weapp-vite",
        flavor: "posix",
        recent: [fuzzy, wrongCase, prefix],
        found: [one, two, wrongCase],
      }),
    ).toEqual([
      { kind: "found", place: one },
      { kind: "found", place: two },
      { kind: "recent", place: wrongCase },
      { kind: "recent", place: prefix },
      { kind: "recent", place: fuzzy },
    ]);
    expect(
      buildSuggestions({
        query: "weapp-v",
        flavor: "posix",
        recent: [fuzzy, wrongCase],
        found: [one],
      })[0],
    ).toEqual({ kind: "found", place: one });
  });

  it("ranks a qualified native path even when the home abbreviation hides its parent", () => {
    const exact = ref("/home/work/api", "~/api");
    const prefix = ref("/srv/work/api-old");
    const fuzzy = ref("/home/work/not-work/archives", "~/not-work/archives");
    expect(
      buildSuggestions({
        query: "work/api",
        flavor: "posix",
        recent: [prefix, fuzzy],
        found: [exact],
      }),
    ).toEqual([
      { kind: "found", place: exact },
      { kind: "recent", place: prefix },
    ]);
  });

  it("lists only direct children for a trailing relative separator, even with noisy machine results", () => {
    const child = ref("/work/src/playground");
    const hiddenHome = ref("/home/src/tools", "~/tools");
    const noise = [
      ref("/work/src"),
      ref("/work/not-src/logs"),
      ref("/work/src/a/b"),
    ];
    for (const query of ["src/", "src///"]) {
      const input = { query, flavor: "posix" as const, recent: noise };
      expect(buildSuggestions({ ...input, found: noise })).toEqual([]);
      expect(
        buildSuggestions({
          ...input,
          recent: [child, ...noise],
          found: [...noise, hiddenHome],
        }),
      ).toEqual([
        { kind: "recent", place: child },
        { kind: "found", place: hiddenHome },
      ]);
    }
  });

  it("lists the children of a Windows share, not the share root", () => {
    const root = ref("\\\\nas\\share\\");
    const child = ref("\\\\nas\\share\\tools");
    for (const query of ["share\\", "share/\\"]) {
      expect(
        buildSuggestions({
          query,
          flavor: "win32",
          recent: [root],
          found: [child, root],
        }),
      ).toEqual([{ kind: "found", place: child }]);
    }
    expect(
      buildSuggestions({
        query: "nas/",
        flavor: "win32",
        recent: [root],
        found: [root, child],
      }),
    ).toEqual([]);
    const query = "\\\\nas\\share\\";
    expect(
      buildSuggestions({
        query,
        flavor: "win32",
        recent: [],
        found: [child],
      })[0],
    ).toEqual({ kind: "typed", path: query });
  });

  it("uses the target machine's separators without rewriting the selected path", () => {
    const child = ref("D:\\projects\\open-source\\weapp-vite");
    const fuzzy = ref("C:\\archive\\not-open-source\\weapp-vite\\notes");
    expect(
      buildSuggestions({
        query: "open-source/weapp-v",
        flavor: "win32",
        recent: [fuzzy],
        found: [child],
      })[0],
    ).toEqual({ kind: "found", place: child });
    const literal = ref("/work/open-source\\weapp-vite");
    expect(
      buildSuggestions({
        query: "open-source\\weapp-v",
        flavor: "posix",
        recent: [ref("/work/open-source/weapp-vite")],
        found: [literal],
      })[0],
    ).toEqual({ kind: "found", place: literal });
  });

  it("tells /home from /Home where the machine does, and only there", () => {
    // Linux: `/Home` is there, `/home` is not; typing `/home` keeps its own row.
    const found = [ref("/Home", "/Home")];
    const linux = buildSuggestions({
      query: "/home",
      flavor: "posix",
      os: "linux",
      recent: [],
      found,
    });
    expect(linux.map((s) => s.kind)).toEqual(["typed", "found"]);
    // macOS and Windows fold case by default: it is the place listed already.
    const mac = buildSuggestions({
      query: "/home",
      flavor: "posix",
      os: "darwin",
      recent: [],
      found,
    });
    expect(mac.map((s) => s.kind)).toEqual(["found"]);
    const win = buildSuggestions({
      query: "c:\\users",
      flavor: "win32",
      os: "win32",
      recent: [],
      found: [ref("C:\\Users", "C:\\Users")],
    });
    expect(win.map((s) => s.kind)).toEqual(["found"]);
    expect(foldsCase("linux", "posix")).toBe(false);
    expect(foldsCase(undefined, "win32")).toBe(true);
  });

  it("resolves a typed selection to one native spelling, not a different case sibling", () => {
    const exact = ref("/home/user/repo", "~/repo");
    const upper = ref("/home/user/Repo", "~/Repo");
    const input = {
      flavor: "posix" as const,
      os: "darwin",
      home: "/home/user",
      recent: [],
      found: [upper, exact],
    };
    expect(buildSuggestions({ ...input, query: "~/repo/" })).toEqual([
      { kind: "found", place: exact, alternateKey: TYPED_PATH_KEY },
      { kind: "found", place: upper },
    ]);
    expect(buildSuggestions({ ...input, query: "~/REPO" })).toEqual([
      { kind: "typed", path: "~/REPO" },
      { kind: "found", place: upper },
      { kind: "found", place: exact },
    ]);
    const win = ref("D:\\Home\\User\\Repo");
    expect(
      buildSuggestions({
        query: "~\\repo/",
        home: "d:\\home\\user",
        flavor: "win32",
        recent: [],
        found: [win],
      }),
    ).toEqual([{ kind: "found", place: win, alternateKey: TYPED_PATH_KEY }]);
  });

  it("matches what a person sees, not the home's own name", () => {
    const home = [ref("/home/eta-user/notes", "~/notes")];
    expect(
      buildSuggestions({
        query: "eta",
        flavor: "posix",
        recent: home,
        found: [],
      }),
    ).toEqual([]);
    expect(
      buildSuggestions({
        query: "not",
        flavor: "posix",
        recent: home,
        found: [],
      }),
    ).toHaveLength(1);
  });

  it("puts a typed path first, unless it is listed already", () => {
    const typed = buildSuggestions({
      query: "~/Developer/new-thing",
      flavor: "posix",
      recent,
      found: [],
    });
    expect(typed[0]).toEqual({ kind: "typed", path: "~/Developer/new-thing" });
    const listed = buildSuggestions({
      query: "~/Developer/eta/",
      flavor: "posix",
      recent,
      found: [found[1]!],
    });
    expect(listed.map((s) => s.kind)).toEqual(["recent"]);
    const win = buildSuggestions({
      query: "D:\\work",
      flavor: "win32",
      recent: [],
      found: [],
    });
    expect(win).toEqual([{ kind: "typed", path: "D:\\work" }]);
    expect(
      buildSuggestions({
        query: "D:\\work",
        flavor: "posix",
        recent: [],
        found: [],
      }),
    ).toEqual([]);
  });
});

describe("repositories typed by hand", () => {
  it("offers a URL as it is, and owner/repo by HTTPS and by SSH", () => {
    expect(
      manualRepoChoices("https://github.com/octocat/Hello-World.git"),
    ).toEqual([
      {
        id: "manual:https://github.com/octocat/Hello-World.git",
        nameWithOwner: "octocat/Hello-World",
        cloneUrl: "https://github.com/octocat/Hello-World.git",
        description: null,
        updatedAt: null,
      },
    ]);
    expect(manualRepoChoices("git@gitlab.com:a/b.git")[0]?.nameWithOwner).toBe(
      "b",
    );
    expect(
      manualRepoChoices("octocat/Spoon-Knife").map((c) => [c.id, c.protocol]),
    ).toEqual([
      ["manual:https:octocat/Spoon-Knife", "https"],
      ["manual:ssh:octocat/Spoon-Knife", "ssh"],
    ]);
    expect(manualRepoChoices("just words")).toEqual([]);
    expect(cloneUrlOf("a/b", "ssh")).toBe("git@github.com:a/b.git");
    expect(cloneUrlOf("a/b", "https")).toBe("https://github.com/a/b.git");
    expect(repoName("https://github.com/a/Hello-World.git")).toBe(
      "Hello-World",
    );
  });
});

describe("the flow", () => {
  it("skips the machine page when there is one machine, or the caller names one", () => {
    const one = openFlow({ machines: [primary] });
    expect(currentPage(one)).toMatchObject({ kind: "method", machineId: "m1" });
    expect(back(one)).toBeNull();
    const named = openFlow({ machines: [primary, box], machineId: "m2" });
    expect(currentPage(named)).toMatchObject({
      kind: "method",
      machineId: "m2",
    });
    expect(named.pages).toHaveLength(1);
    const many = openFlow({ machines: [primary, box] });
    expect(currentPage(many)).toMatchObject({ kind: "machine" });
    // The list arriving late leaves one: the machine page goes.
    const late = setMachines(openFlow({ machines: [] }), [primary]);
    expect(currentPage(late)).toMatchObject({
      kind: "method",
      machineId: "m1",
    });
  });

  it("greys out machines it cannot reach and says why, usable ones first", () => {
    expect(
      machineOptions([attic, nas, primary, box], "").map((o) => [
        o.machine.name,
        o.closed,
      ]),
    ).toEqual([
      ["studio", undefined],
      ["gpu-box", undefined],
      ["attic", "offline"],
      ["nas", "ssh"],
    ]);
    expect(
      machineOptions([primary, box], "gpu").map((o) => o.machine.id),
    ).toEqual(["m2"]);
  });

  it("goes machine → way → page, and Escape walks back the way it came", () => {
    let state = openFlow({ machines: [primary, box] });
    state = chooseMachine(state, "m2");
    state = chooseMethod(state, "m2", "search");
    expect(state.pages.map((p) => p.kind)).toEqual([
      "machine",
      "method",
      "search",
    ]);
    state = back(state)!;
    expect(currentPage(state).kind).toBe("method");
    state = back(state)!;
    expect(currentPage(state).kind).toBe("machine");
    expect(back(state)).toBeNull();
  });

  it("keeps what was typed on a page when going back and coming in again", () => {
    let state = openFlow({ machines: [primary, box] });
    state = setQuery(state, "gpu");
    state = setActive(state, "m2");
    state = chooseMachine(state, "m2");
    state = chooseMethod(state, "m2", "search");
    state = setQuery(state, "eta web");
    state = back(state)!;
    state = chooseMethod(state, "m2", "search");
    expect(currentPage(state)).toMatchObject({
      kind: "search",
      query: "eta web",
    });
    state = back(state)!;
    state = back(state)!;
    expect(currentPage(state)).toMatchObject({
      kind: "machine",
      query: "gpu",
      activeKey: "m2",
    });
  });

  it("keeps a clone location per repository and a new name per parent", () => {
    let state = openFlow({ machines: [primary] });
    state = chooseMethod(state, "m1", "github");
    const [https] = manualRepoChoices("octocat/Hello-World");
    state = chooseRepo(state, https!);
    expect(currentPage(state)).toMatchObject({
      kind: "clone-location",
      repo: { id: https!.id },
      query: "",
    });
    state = setQuery(state, "~/src");
    state = back(state)!;
    state = chooseRepo(state, https!);
    expect(currentPage(state)).toMatchObject({ query: "~/src" });
    state = back(state)!;
    state = back(state)!;
    state = chooseMethod(state, "m1", "new");
    state = chooseNewParent(state, ref("/h/dev", "~/dev"));
    state = setQuery(state, "command-center");
    state = back(state)!;
    state = chooseNewParent(state, ref("/h/src", "~/src"));
    expect(currentPage(state)).toMatchObject({ kind: "new-name", query: "" });
    state = back(state)!;
    state = chooseNewParent(state, ref("/h/dev", "~/dev"));
    expect(currentPage(state)).toMatchObject({
      kind: "new-name",
      query: "command-center",
    });
  });

  it("walks a browse page in place, keeping whether hidden ones show", () => {
    let state = openFlow({ machines: [primary] });
    state = chooseMethod(state, "m1", "browse");
    expect(currentPage(state)).toMatchObject({
      kind: "browse",
      path: null,
      showHidden: false,
    });
    state = setShowHidden(state, true);
    state = openBrowse(state, "m1", "/h/dev");
    expect(state.pages.map((p) => p.kind)).toEqual(["method", "browse"]);
    expect(currentPage(state)).toMatchObject({
      path: "/h/dev",
      showHidden: true,
    });
    expect(currentPage(back(state)!).kind).toBe("method");
  });

  it("moves round the ends, over the rows that cannot be taken", () => {
    const rows = [{ key: "a" }, { key: "b", disabled: true }, { key: "c" }];
    let state = openFlow({ machines: [primary] });
    for (const [direction, index] of [
      ["previous", 2],
      ["next", 0],
      ["next", 2],
    ] as const) {
      state = moveActive(state, rows, direction);
      expect(activeRowIndex(currentPage(state), rows)).toBe(index);
    }
    expect(
      activeRowIndex(currentPage(state), [{ key: "c", disabled: true }]),
    ).toBe(-1);
  });

  it("follows an explicit path across ranking changes but never substitutes a different row", () => {
    const apple = { key: "/a/apple" };
    const appUI = { key: "/a/app-ui" };
    const exact = { key: "/a/app" };
    const local = [apple, appUI];
    const reply = [exact, ...local];
    let state = chooseMethod(
      openFlow({ machines: [primary, box] }),
      "m1",
      "new",
    );
    state = setQuery(state, "app");
    const at = (rows: typeof local) =>
      rows[activeRowIndex(currentPage(state), rows)];
    expect(at(local)).toBe(apple);
    expect(at(reply)).toBe(exact);
    state = moveActive(state, local, "next");
    expect(at(reply)).toBe(appUI);
    expect(at([exact, { key: "/b/app-ui" }])).toBeUndefined();
    state = moveActive(state, [exact], "next");
    expect(at(reply)).toBe(exact);
    state = setActive(state, appUI.key);
    state = back(chooseNewParent(state, ref(appUI.key)))!;
    expect(at(reply)).toBe(exact);
    state = setActive(state, appUI.key);
    state = setQuery(state, "ap");
    expect(at(reply)).toBe(exact);
    state = setActive(state, appUI.key);
    state = chooseMethod(back(state)!, "m2", "new");
    expect(at(reply)).toBe(exact);
  });

  it("holds a page's busy state and its error until the next keystroke", () => {
    let state = openFlow({ machines: [primary] });
    state = chooseMethod(state, "m1", "search");
    state = setBusy(state, true);
    expect(currentPage(state)).toMatchObject({ busy: true, error: null });
    state = setError(state, { code: "not_found" });
    expect(currentPage(state)).toMatchObject({
      busy: false,
      error: { code: "not_found" },
    });
    state = setQuery(state, "x");
    expect(currentPage(state).error).toBeNull();
  });
});

describe("the ways", () => {
  it("are greyed out with a reason when the machine cannot", () => {
    expect(
      methodOptions(undefined).map((o) => [o.id, o.disabled, o.note]),
    ).toEqual([
      ["search", false, undefined],
      ["browse", false, undefined],
      ["github", true, "checking"],
      ["new", true, "checking"],
    ]);
    expect(
      methodOptions({ git: false, gh: "missing", mkdir: true }).find(
        (o) => o.id === "github",
      ),
    ).toEqual({ id: "github", disabled: true, note: "no_git" });
    expect(
      methodOptions({ git: true, gh: "signed_out", mkdir: true }).find(
        (o) => o.id === "github",
      ),
    ).toEqual({ id: "github", disabled: false, note: "paste_only" });
    expect(
      methodOptions(
        { git: true, gh: "ready", mkdir: false },
        { nativeBrowse: true },
      ).map((o) => o.note),
    ).toEqual([undefined, "native", undefined, "update"]);
  });
});
