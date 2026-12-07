import { EventEmitter, once } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { Places } from "../src";
import { PathRules } from "../src/rules";
import { searchKnown } from "../src/search-known";
import { fakeFs } from "./fake-fs";

const posix = new PathRules("posix", "/home");
const skip = (name: string) => name.startsWith(".");

describe("known directory traversal", () => {
  it("keeps the literal full fragment ahead of folded prefixes before either cutoff", async () => {
    const upper = "/outside/Code";
    const lower = "/outside/code";
    const wanted = `${lower}/weapp-vite`;
    const fs = fakeFs("posix", [
      "/home",
      ...Array.from({ length: 45 }, (_, i) => `${upper}/weapp-${i}`),
      ...Array.from({ length: 45 }, (_, i) => `${lower}/WEAPP-${i}`),
      wanted,
    ]);
    const places = new Places({ os: "linux", home: "/home", fs });
    const found = await places.search("code/weapp-", 40, [upper, lower]);
    expect(found.matches[0]?.path).toBe(wanted);
    expect(found.matches).toHaveLength(40);
    expect(found.truncated).toBe(true);
    expect(fs.walked).toEqual([]);
  });

  it("prefers a literal parent even when it is beyond the initial eight hints", async () => {
    const roots = Array.from({ length: 9 }, (_, i) => `/vol${i}/Code`);
    const literal = "/vol9/code";
    const fs = fakeFs("posix", ["/home", ...roots, `${literal}/app`]);
    const places = new Places({ os: "linux", home: "/home", fs });
    const found = await places.search("code/ap", 1, [...roots, literal]);
    expect(found.matches.map((m) => m.path)).toEqual([`${literal}/app`]);
    expect(found.truncated).toBe(true);
    expect(fs.listed).toHaveLength(8);
  });

  it.each(["packages", "a/b/c/d/e/f/g"])(
    "finishes the priority path through %s before spending the read budget on more roots",
    async (nested) => {
      const roots = Array.from({ length: 8 }, (_, i) => `/vol${i}/code`);
      const fs = fakeFs("posix", [
        "/home",
        ...roots.map((dir) => `${dir}/${nested}/app`),
      ]);
      const places = new Places({ os: "linux", home: "/home", fs });
      const found = await places.search(`code/${nested}/ap`, 10, roots);
      expect(found.matches.map((m) => m.path)).toContain(
        `${roots[0]}/${nested}/app`,
      );
      expect(found.truncated).toBe(true);
      expect(fs.listed.length).toBeLessThanOrEqual(8);
      expect(new Set(fs.listed).size).toBe(fs.listed.length);
      expect(fs.walked).toEqual([]);
    },
  );

  it.each([false, true])(
    "follows typed components once (overlapping hint: %s)",
    async (overlap) => {
      const root = "/work/code";
      const project = `${root}/packages/app`;
      const fs = fakeFs("posix", ["/home", project]);
      const places = new Places({ os: "linux", home: "/home", fs });
      const hints = overlap ? [root, `${root}/packages`] : [root];
      const result = await places.search("code/packages/ap", 3, hints);
      expect(result.matches.map((m) => m.path)).toEqual([project]);
      expect(result.truncated).toBe(false);
      expect(fs.listed).toHaveLength(2);
      expect(new Set(fs.listed)).toEqual(new Set([root, `${root}/packages`]));
    },
  );

  it("returns responsive nested results by the deadline and never descends after it", async () => {
    vi.useFakeTimers();
    const gate = new EventEmitter();
    const reads: string[] = [];
    try {
      const found = searchKnown(
        posix,
        "code/packages/ap",
        ["/slow/code", "/fast/code"],
        5,
        skip,
        async (dir) => {
          reads.push(dir);
          if (dir === "/slow/code") await once(gate, "release");
          return {
            names: dir.endsWith("/code") ? ["packages"] : ["app"],
            truncated: false,
          };
        },
      );
      await vi.advanceTimersByTimeAsync(100);
      expect(await found).toEqual({
        paths: ["/fast/code/packages/app"],
        truncated: true,
      });
      gate.emit("release");
      await vi.advanceTimersByTimeAsync(10);
      expect(reads).not.toContain("/slow/code/packages");
    } finally {
      gate.emit("release");
      vi.useRealTimers();
    }
  });

  it("reports a deadline even if no hint has returned yet", async () => {
    vi.useFakeTimers();
    const gate = new EventEmitter();
    try {
      const found = searchKnown(
        posix,
        "code/ap",
        ["/slow/code"],
        1,
        skip,
        async () => {
          await once(gate, "release");
          return { names: ["app"], truncated: false };
        },
      );
      await vi.advanceTimersByTimeAsync(100);
      expect(await found).toEqual({ paths: [], truncated: true });
    } finally {
      gate.emit("release");
      vi.useRealTimers();
    }
  });

  it("distinguishes exhaustion, omissions and a confirmed empty parent on zero hits", async () => {
    const roots = Array.from({ length: 9 }, (_, i) => `/vol${i}/code`);
    const empty = { names: [], truncated: false };
    const interrupted = { paths: [], truncated: true };
    expect(
      await searchKnown(
        posix,
        "code/ap",
        [roots[0]!],
        5,
        skip,
        async () => empty,
      ),
    ).toBeUndefined();
    expect(
      await searchKnown(posix, "code/ap", roots, 5, skip, async () => empty),
    ).toEqual(interrupted);
    expect(
      await searchKnown(
        posix,
        "code/missing/",
        [roots[0]!],
        5,
        skip,
        async () => ({ ...empty, truncated: true }),
      ),
    ).toEqual(interrupted);
    expect(
      await searchKnown(
        posix,
        "code/",
        [roots[0]!],
        5,
        skip,
        async () => undefined,
      ),
    ).toEqual(interrupted);
    expect(
      await searchKnown(
        posix,
        "code/",
        [roots[0]!],
        5,
        skip,
        async () => false,
      ),
    ).toBeUndefined();
    expect(
      await searchKnown(
        posix,
        "code/",
        [roots[0]!],
        5,
        skip,
        async () => empty,
      ),
    ).toEqual({ paths: [], truncated: false, recognizedParent: true });
  });

  it("counts Windows root and result aliases once, preserving the native match spelling", async () => {
    const windows = new PathRules("win32", "C:\\home");
    const read = vi.fn(async () => ({
      names: ["App", "app", "application"],
      truncated: false,
    }));
    const result = await searchKnown(
      windows,
      "code/ap",
      ["D:\\Code", "D:/code", "d:\\CODE"],
      2,
      skip,
      read,
    );
    expect(read).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      paths: ["D:\\code\\app", "D:\\code\\application"],
      truncated: false,
    });
  });

  it("starts a cheap direct hint while a deeper route waits on a mount", async () => {
    vi.useFakeTimers();
    const gate = new EventEmitter();
    const roots = ["/slow/code", "/fast/code/a/b/c/d"];
    const reads: string[] = [];
    try {
      const found = searchKnown(
        posix,
        "code/a/b/c/d/ap",
        roots,
        1,
        skip,
        async (dir) => {
          reads.push(dir);
          if (dir === roots[0]) await once(gate, "release");
          return { names: ["app"], truncated: false };
        },
      );
      await vi.advanceTimersByTimeAsync(100);
      expect(await found).toEqual({
        paths: [`${roots[1]}/app`],
        truncated: true,
      });
      expect(reads).toEqual(roots);
    } finally {
      gate.emit("release");
      vi.useRealTimers();
    }
  });

  it.each(["pkg", "pkg\\src"])(
    "lets a late literal route improve an already-read Windows alias through %s",
    async (nested) => {
      vi.useFakeTimers();
      const rules = new PathRules("win32", "C:\\home");
      const gate = new EventEmitter();
      const reads: string[] = [];
      const hints = ["D:\\code", "D:\\Code\\pkg", "C:\\Code\\pkg"];
      try {
        const found = searchKnown(
          rules,
          `code\\${nested}\\ap`,
          hints,
          1,
          skip,
          async (dir) => {
            reads.push(rules.key(dir));
            if (dir === hints[0]) await once(gate, "release");
            const names =
              dir === hints[0]
                ? ["pkg"]
                : dir.endsWith(nested)
                  ? ["app"]
                  : ["src"];
            return { names, truncated: false };
          },
        );
        // The direct hints and any descendants complete before the literal route is available.
        await vi.advanceTimersByTimeAsync(0);
        gate.emit("release");
        expect(await found).toEqual({
          paths: [`D:\\code\\${nested}\\app`],
          truncated: true,
        });
        expect(new Set(reads).size).toBe(reads.length);
        expect(reads.length).toBe(nested === "pkg" ? 3 : 5);
      } finally {
        gate.emit("release");
        vi.useRealTimers();
      }
    },
  );
});
