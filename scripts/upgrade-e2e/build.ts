/**
 * The builds `drive.ts` upgrades between, each a real host of its version in `<out>/<version>/`
 * under its release name, with `SHA256SUMS`. Run from a clean checkout with the page built; it
 * changes the tree for the broken builds and puts it back.
 *
 *   bun scripts/upgrade-e2e/build.ts <out>
 *
 *   0.9.0   what is installed
 *   0.9.1   good, with a new migration
 *   0.9.2   a migration that fails, so it never comes up
 *   0.9.3   a migration that cannot be undone, then it answers /up and dies two seconds later
 *   0.9.4   good, and ignores being told to stop
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";

const root = resolve(import.meta.dir, "..", "..");
const out = resolve(process.argv[2] ?? "builds");
const main = join(root, "apps", "eta", "src", "main.ts");
const migration = join(
  root,
  "apps",
  "eta",
  "src",
  "migrations",
  "9001-e2e.sql",
);
const original = readFileSync(main, "utf8");

const asset =
  process.platform === "win32"
    ? `eta-host-windows-${process.arch}.exe`
    : `eta-host-${process.platform}-${process.arch}`;
const staged = process.platform === "win32" ? "eta-host.exe" : "eta-host";

async function runQuiet(
  command: string,
  args: string[],
  version: string,
): Promise<void> {
  await new Promise<void>((done, fail) => {
    const child = spawn(command, args, {
      cwd: root,
      env: { ...process.env, ETA_DAEMON_VERSION: version },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer | string) => {
      stdout += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderr += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    });
    child.once("error", fail);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        done();
        return;
      }
      const output = [stderr.trim(), stdout.trim()]
        .filter((part) => part !== "")
        .join("\n");
      const tail =
        output.length > 16_384
          ? `...\n${output.slice(output.length - 16_384)}`
          : output;
      fail(
        new Error(
          `${command} failed (${signal ? `signal ${signal}` : `exit ${String(code)}`})${tail === "" ? "" : `:\n${tail}`}`,
        ),
      );
    });
  });
}

async function stage(version: string): Promise<void> {
  await runQuiet(
    process.execPath,
    [join(root, "apps", "eta", "scripts", "build-host.ts")],
    version,
  );
  const dir = join(out, version);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, asset);
  copyFileSync(join(root, "apps", "eta", "out", "host", staged), file);
  const sha256 = createHash("sha256").update(readFileSync(file)).digest("hex");
  writeFileSync(join(dir, "SHA256SUMS"), `${sha256}  ${asset}\n`);
  console.log(`built ${version}`);
}

/**
 * Replace a line of code in main.ts that is there exactly once. Code, never a comment: a comment
 * is reworded without anything it describes changing (#782 did, and this build failed on it).
 */
function patch(from: string, to: string): void {
  const parts = readFileSync(main, "utf8").split(from);
  if (parts.length !== 2)
    throw new Error(
      `main.ts has ${parts.length - 1} of: ${from} (it needs exactly one)`,
    );
  writeFileSync(main, parts.join(to));
}

// Where main.ts handles SIGINT and SIGTERM, once the host is up.
const signals = 'for (const signal of ["SIGINT", "SIGTERM"] as const) {';

try {
  await stage("0.9.0");
  writeFileSync(
    migration,
    `CREATE TABLE e2e_mark (id INTEGER PRIMARY KEY, note TEXT);
INSERT INTO e2e_mark (note) VALUES ('0.9.1 was here');
`,
  );
  await stage("0.9.1");

  writeFileSync(migration, "SELECT * FROM a_table_that_is_not_there;\n");
  await stage("0.9.2");

  writeFileSync(migration, "ALTER TABLE project DROP COLUMN archived;\n");
  patch(signals, `setTimeout(() => process.exit(1), 2000);\n${signals}`);
  await stage("0.9.3");
  writeFileSync(main, original);

  rmSync(migration);
  // A host that neither closes nor exits when asked to stop.
  patch(
    "void host.close().then(() => {",
    "void new Promise<void>(() => {}).then(() => {",
  );
  await stage("0.9.4");
} finally {
  writeFileSync(main, original);
  rmSync(migration, { force: true });
}
