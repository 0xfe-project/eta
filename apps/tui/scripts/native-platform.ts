import type { BunPlugin } from "bun";
import { rmSync } from "node:fs";

export const TARGETS = [
  { target: "bun-linux-x64", file: "eta-linux-x64", addon: undefined },
  {
    target: "bun-darwin-arm64",
    file: "eta-darwin-arm64",
    addon: "../native/darwin/prebuilds/darwin-arm64/darwin-platform.node",
  },
  {
    target: "bun-windows-x64",
    file: "eta-windows-x64.exe",
    addon: "../native/win32/prebuilds/win32-x64/win32-platform.node",
  },
] as const;

/** The native module of a build for this machine; none on Linux, nor where `eta` is not released. */
export function addonFor(
  platform: NodeJS.Platform,
  arch: NodeJS.Architecture,
): string | undefined {
  const os = platform === "win32" ? "windows" : platform;
  return TARGETS.find(({ target }) => target === `bun-${os}-${arch}`)?.addon;
}

export const NATIVE_PLATFORM_FILE =
  /pi-tui(?:@[^\\/]*)?[\\/]dist[\\/]native-platform\.js$/;

const EXPECTED_EXPORTS = ["getNativeClipboard", "getNativePlatformHelper"];
const EXPORT = /^export\s+(?:async\s+)?(?:function|const|let|class)\s+(\w+)/gm;

export function nativePlatformModule(
  original: string,
  addon: string | undefined,
): string {
  const exported = [...original.matchAll(EXPORT)].map((match) => match[1]);
  if (exported.sort().join() !== EXPECTED_EXPORTS.join())
    throw new Error(
      `pi-tui's native-platform.js now exports ${exported.join(", ")}; this build replaces it and knows only ${EXPECTED_EXPORTS.join(", ")}`,
    );
  const load =
    addon === undefined
      ? ""
      : `try { helper = require(${JSON.stringify(addon)}); } catch {}`;
  return [
    "let helper;",
    "let tried = false;",
    "export function getNativePlatformHelper() {",
    `  if (!tried) { tried = true; ${load} }`,
    "  return helper;",
    "}",
    "export const getNativeClipboard = getNativePlatformHelper;",
  ].join("\n");
}

/**
 * `Bun.build`, with pi-tui's `native-platform.js` replaced by one that loads `addon`. A build in
 * which the file was not replaced throws, and what it wrote is removed.
 */
export async function buildWithNativePlatform(
  config: Omit<Bun.BuildConfig, "plugins" | "throw">,
  addon: string | undefined,
): Promise<void> {
  let replaced = false;
  const plugin: BunPlugin = {
    name: "pi-tui-native-platform",
    setup(build) {
      build.onLoad({ filter: NATIVE_PLATFORM_FILE }, async (args) => {
        replaced = true;
        return {
          loader: "js",
          contents: nativePlatformModule(
            await Bun.file(args.path).text(),
            addon,
          ),
        };
      });
    },
  };
  const { outputs } = await Bun.build({ ...config, plugins: [plugin] });
  if (replaced) return;
  for (const { path } of outputs) rmSync(path, { force: true });
  throw new Error("pi-tui's native-platform.js was not replaced");
}
