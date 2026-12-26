/** Reading a path the user typed or pasted, and naming a file the host named. */
import { Buffer } from "node:buffer";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  pastedFile,
  typedPath,
} from "../../src/ext/conversation/composer/local-path";
import {
  safeFileName,
  writeNewFile,
} from "../../src/ext/conversation/save-file";
import { tempDir } from "../support/temp";

const windows = process.platform === "win32";

async function folder() {
  const dir = await tempDir("eta-tui-paths-");
  await mkdir(join(dir, "my docs"));
  await writeFile(join(dir, "my docs", "a b.txt"), "x");
  return { cwd: dir, home: dir, windows };
}

describe("a typed path", () => {
  it("is read from the start directory, with spaces, quotes and ~", async () => {
    const base = await folder();
    const file = resolve(base.cwd, "my docs", "a b.txt");
    for (const typed of [
      "my docs/a b.txt",
      `"my docs/a b.txt"`,
      `'my docs/a b.txt'`,
      "~/my docs/a b.txt",
      pathToFileURL(file).href,
      file,
    ])
      expect(typedPath(typed, base)).toBe(file);
    expect(typedPath("~", { ...base, home: homedir() })).toBe(homedir());
  });

  it("drops a terminal's backslash escapes where the path is not Windows", async () => {
    const base = await folder();
    expect(typedPath("my\\ docs/a\\ b.txt", { ...base, windows: false })).toBe(
      resolve(base.cwd, "my docs", "a b.txt"),
    );
  });
});

describe("a pasted text", () => {
  it("offers only a path, on its own, of a file that is there", async () => {
    const base = await folder();
    const file = resolve(base.cwd, "my docs", "a b.txt");
    const offered = (text: string) => pastedFile(text, base);
    expect(await offered(file)).toBe(file);
    expect(await offered(`"${file}" `)).toBe(file);
    expect(await offered("./my docs/a b.txt")).toBe(file);
    expect(await offered("my docs")).toBeUndefined();
    expect(await offered(resolve(base.cwd, "my docs"))).toBeUndefined();
    expect(await offered(`${file}.missing`)).toBeUndefined();
    expect(await offered(`see ${file}`)).toBeUndefined();
    expect(await offered(`${file}\nmore`)).toBeUndefined();
  });
});

describe("a file name from the host", () => {
  it.each([
    ["report.pdf", "report.pdf"],
    ["../../etc/passwd", "passwd"],
    ["..\\..\\boot.ini", "boot.ini"],
    ["..", "file"],
    ["/", "file"],
    ["", "file"],
    [".bashrc", "bashrc"],
    ['a<b>c:d"e|f?g*h', "a_b_c_d_e_f_g_h"],
    ["bell\u0007and\u202Eflip", "bell_and_flip"],
    ["\u241B[31mred", "_[31mred"],
    ["trail. . ", "trail"],
    ["CON", "_CON"],
    ["nul.txt", "_nul.txt"],
    ["Com1 .log", "_Com1 .log"],
    ["console.log", "console.log"],
    ["报告 1.txt", "报告 1.txt"],
  ])("%j is saved as %j", (given, saved) => {
    expect(safeFileName(given)).toBe(saved);
  });

  it("stays within what a file system takes, keeping the ending", () => {
    const saved = safeFileName(`${"长".repeat(200)}.tar.gz`);
    expect(Buffer.byteLength(saved)).toBeLessThanOrEqual(200);
    expect(saved.endsWith(".gz")).toBe(true);
  });

  it("is numbered instead of replacing a file that is there", async () => {
    const dir = await tempDir("eta-tui-save-");
    await writeFile(join(dir, "a.txt"), "mine");
    const first = await writeNewFile(dir, "a.txt", Buffer.from("one"));
    const second = await writeNewFile(dir, "../a.txt", Buffer.from("two"));
    expect(first).toBe(join(dir, "a (2).txt"));
    expect(second).toBe(join(dir, "a (3).txt"));
    expect(await readFile(join(dir, "a.txt"), "utf8")).toBe("mine");
    expect(await readFile(second, "utf8")).toBe("two");
    expect(await readdir(dir)).toHaveLength(3);
  });
});
