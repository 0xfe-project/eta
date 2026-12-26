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
  addonFor,
  buildWithNativePlatform,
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

  it.each([
    ["win32", "x64", "bun-windows-x64"],
    ["darwin", "arm64", "bun-darwin-arm64"],
  ] as const)("gives a build on %s %s its addon", (platform, arch, target) => {
    const addon = TARGETS.find((t) => t.target === target)?.addon;
    expect(addon).toBeDefined();
    expect(addonFor(platform, arch)).toBe(addon);
  });

  it.each([
    ["linux", "x64"],
    ["linux", "arm64"],
    ["darwin", "x64"],
  ] as const)("gives a build on %s %s none", (platform, arch) => {
    expect(addonFor(platform, arch)).toBeUndefined();
  });

  it("fails a bundle that does not carry pi-tui's file, and leaves nothing of it", async () => {
    const folder = mkdtempSync(join(tmpdir(), "eta-native-"));
    try {
      const entry = join(folder, "entry.ts");
      const outdir = join(folder, "out");
      const bundle = () =>
        buildWithNativePlatform(
          { entrypoints: [entry], target: "bun", outdir },
          undefined,
        );

      writeFileSync(entry, `import ${JSON.stringify(original)};\n`);
      await bundle();
      expect(existsSync(join(outdir, "entry.js"))).toBe(true);

      writeFileSync(entry, "console.log(1);\n");
      await expect(bundle()).rejects.toThrow(/native-platform/);
      expect(existsSync(join(outdir, "entry.js"))).toBe(false);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
