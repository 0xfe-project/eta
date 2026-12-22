import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  NATIVE_PLATFORM_FILE,
  nativePlatformModule,
  TARGETS,
} from "../scripts/native-platform";

const dist = dirname(
  fileURLToPath(import.meta.resolve("@earendil-works/pi-tui")),
);
const original = join(dist, "native-platform.js");

describe("the native module a compiled eta carries", () => {
  it("replaces the file pi-tui really has", () => {
    expect(existsSync(original)).toBe(true);
    expect(original).toMatch(NATIVE_PLATFORM_FILE);
    expect(
      "node_modules/.bun/@earendil-works+pi-tui@1.11.0/node_modules/@earendil-works/pi-tui/dist/native-platform.js",
    ).toMatch(NATIVE_PLATFORM_FILE);
  });

  it.each(TARGETS.flatMap((t) => (t.addon ? [[t.target, t.addon]] : [])))(
    "for %s points at a file that is there",
    (_target, addon) => {
      expect(existsSync(join(dist, addon))).toBe(true);
      expect(
        nativePlatformModule(readFileSync(original, "utf8"), addon),
      ).toContain(`require(${JSON.stringify(addon)})`);
    },
  );

  it("does without the module on a machine that will not load it", async () => {
    const folder = mkdtempSync(join(tmpdir(), "eta-native-"));
    try {
      const addon = "./broken.node";
      writeFileSync(join(folder, addon), "not a library");
      const file = join(folder, "native-platform.mjs");
      writeFileSync(
        file,
        nativePlatformModule(readFileSync(original, "utf8"), addon),
      );
      const module = (await import(pathToFileURL(file).href)) as {
        getNativeClipboard: () => unknown;
        getNativePlatformHelper: () => unknown;
      };
      expect(module.getNativePlatformHelper()).toBeUndefined();
      expect(module.getNativeClipboard()).toBeUndefined();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("gives Linux no addon, as its one needs X11", () => {
    expect(
      TARGETS.find((t) => t.target === "bun-linux-x64")?.addon,
    ).toBeUndefined();
  });

  it("fails the build when pi-tui exports something else", () => {
    expect(() =>
      nativePlatformModule(
        `${readFileSync(original, "utf8")}\nexport function added() {}\n`,
        undefined,
      ),
    ).toThrow(/added/);
    expect(() => nativePlatformModule("", undefined)).toThrow();
  });
});
