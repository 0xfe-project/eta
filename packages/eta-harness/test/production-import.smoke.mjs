import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The harness reaches the local disk through `node:fs` directly (skills, memory, the ESM
// realm), so that is no longer checked. What still must not leak into a production import
// is test code.
const harness = await import("@eta/harness");
assert.equal(typeof harness.openSession, "function");

const srcRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const stack = [srcRoot];
while (stack.length > 0) {
  const dir = stack.pop();
  if (dir === undefined) continue;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "testing") stack.push(full);
      continue;
    }
    if (!entry.name.endsWith(".ts")) continue;
    const text = readFileSync(full, "utf8");
    assert.equal(
      /from\s+["'](?:vitest|@vitest|(?:\.\.?\/)+testing(?=["'/]))/.test(text),
      false,
      `Harness production import loaded test code: ${full}`,
    );
  }
}
console.log("Harness production import passed");
