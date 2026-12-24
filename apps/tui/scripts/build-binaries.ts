import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { buildVersion } from "./build-version";
import { buildWithNativePlatform, TARGETS } from "./native-platform";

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
  await buildWithNativePlatform(
    {
      entrypoints: [join(root, "src", "main.ts")],
      compile: { target, outfile: join(out, file) },
      define: { ETA_TUI_VERSION: JSON.stringify(version) },
    },
    addon,
  ).catch((error: unknown) => {
    console.error(`${file}:`, error);
    process.exit(1);
  });
  const packed = Bun.gzipSync(readFileSync(join(out, file)), { level: 9 });
  writeFileSync(join(out, `${file}.gz`), packed);
}
console.log(`eta ${version}: ${targets.map((t) => t.file).join(", ")}`);
