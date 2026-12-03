/**
 * A build that passes every check made before the restart and does not last after it: it runs its
 * migration, ruins the data, answers `/up` and dies. What is left is for the upgrade to put back.
 * Cheap on purpose, so each platform can have one without building a host:
 *
 *   bun scripts/xmas-pack.ts scripts/upgrade-e2e/bad-host.ts --outfile <builds>/99.0.0/<asset>
 */
import { createServer } from "node:http";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { Database } from "xmas:sqlite";

const RUNTIME_BINS = new Set(["bun", "node", "xmas"]);

function isCompiledBinary(execPath: string = process.execPath): boolean {
  const name = basename(execPath.replaceAll("\\", "/")).toLowerCase();
  const bin = name.endsWith(".exe") ? name.slice(0, -4) : name;
  return !RUNTIME_BINS.has(bin);
}

function cliArgs(argv: readonly string[], entryPath?: string): string[] {
  if (!isCompiledBinary()) return argv.slice(2);
  const first = argv[1];
  if (first === undefined) return [];
  if (
    first.startsWith("/$bunfs/") ||
    /^[A-Za-z]:[\\/]~BUN[\\/]/.test(first) ||
    (entryPath !== undefined &&
      (first === entryPath || resolve(first) === resolve(entryPath)))
  ) {
    return argv.slice(2);
  }
  return argv.slice(1);
}

const MIGRATION = "9999-bad.sql";
const args = cliArgs(process.argv, fileURLToPath(import.meta.url));
const database = join(homedir(), ".eta", "eta.sqlite");

if (args.includes("--version")) {
  process.stdout.write("eta-host 99.0.0 (bad)\n");
  process.exit(0);
}
if (args.includes("--migrations")) {
  const db = new Database(database, { readonly: true });
  const rows = db.query<{ id: string }, []>("SELECT id FROM eta_migrations");
  process.stdout.write(
    `${[...rows.all().map(({ id }) => id), MIGRATION].join("\n")}\n`,
  );
  process.exit(0);
}

const db = new Database(database);
db.query("INSERT INTO eta_migrations (id, applied_at) VALUES (?, 1)").run(
  MIGRATION,
);
db.exec("DELETE FROM message; UPDATE task SET title = 'ruined'");
db.close();

const port = Number(args[args.indexOf("--port") + 1]);
createServer((_req, res) => {
  res.writeHead(200).end("ok");
}).listen(port, "127.0.0.1");
setTimeout(() => process.exit(1), 2000);
