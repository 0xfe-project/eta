import type { BunPlugin } from "bun";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { buildVersion } from "./build-version";
import {
  NATIVE_PLATFORM_FILE,
  nativePlatformModule,
  TARGETS,
} from "./native-platform";

function nativePlatform(
  addon: string | undefined,
  replaced: () => void,
): BunPlugin {
  return {
    name: "pi-tui-native-platform",
    setup(build) {
      build.onLoad({ filter: NATIVE_PLATFORM_FILE }, async (args) => {
        replaced();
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
}

const root = resolve(import.meta.dir, "..");
const out = join(root, "out");
const version = buildVersion(process.env);
const platform = process.argv[2];
const targets = TARGETS.filter(
  ({ target }) => platform === undefined || target === `bun-${platform}`,
);
if (targets.length === 0) {
  console.error(`no such platform: ${platform}`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
for (const { target, file, addon } of targets) {
  let replaced = false;
  const result = await Bun.build({
    entrypoints: [join(root, "src", "main.ts")],
    compile: { target, outfile: join(out, file) },
    define: { ETA_TUI_VERSION: JSON.stringify(version) },
    plugins: [nativePlatform(addon, () => (replaced = true))],
  });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    process.exit(1);
  }
  if (!replaced) {
    console.error(`${file}: pi-tui's native-platform.js was not replaced`);
    process.exit(1);
  }
  const packed = Bun.gzipSync(readFileSync(join(out, file)), { level: 9 });
  writeFileSync(join(out, `${file}.gz`), packed);
}
console.log(`eta ${version}: ${targets.map((t) => t.file).join(", ")}`);
