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
