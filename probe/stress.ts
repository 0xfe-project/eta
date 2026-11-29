// PROBE ONLY (task #514): keep one core busy and the disk churning, like other packages' tests beside these.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
const mode = process.argv[2];
if (mode === "cpu") for (;;) Math.sqrt(Math.random());
const dir = join(tmpdir(), `stress-${process.pid}`);
for (let n = 0; ; n++) {
  mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 200; i++)
    writeFileSync(join(dir, `f${i}`), "x".repeat(4096));
  rmSync(dir, { recursive: true, force: true });
}
