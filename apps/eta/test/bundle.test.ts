/** The diagnostics bundle: what is in it, what is not, from the host and from the command line. */
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "xmas:test";
import { backupDatabase } from "../src/backups";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";
import { diagnoseCommand } from "../src/diagnose-command";
import { diagnosticBundle } from "../src/diagnostics/bundle";
import { DiagnosticsStore } from "../src/diagnostics/store";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { world } from "./support/world";

const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

/** A data directory with a database, a backup, a provider and a log that names a home path. */
async function stocked() {
  const dataDir = await tempDir("eta-bundle-");
  const db = openDatabase(databasePath(dataDir));
  applyMigrations(db, loadMigrations());
  db.close();
  backupDatabase(dataDir, "daily", "1.0.0");
  writeFileSync(
    join(dataDir, "config.json"),
    JSON.stringify({ providers: [{ id: "mine", apiKey: "provider-value-1" }] }),
  );
  const store = new DiagnosticsStore(join(dataDir, "logs.sqlite"));
  closers.push(() => store.close());
  store.log({
    level: "error",
    source: "web",
    message: `could not read ${join(homedir(), "notes.txt")}`,
  });
  return { dataDir, store };
}

describe("a bundle", () => {
  it("has the log, the database, the backups and the space, and no secrets, home or conversation title", async () => {
    const { dataDir, store } = await stocked();
    store.span({
      traceId: "0af7651916cd43dd8448eb211c80319c",
      spanId: "b7ad6b7169203331",
      parentId: null,
      kind: "run",
      name: "invoke_agent",
      startedAt: 1000,
      endedAt: 1250,
      ok: false,
      attributes: {
        "eta.run.status": "failed",
        "eta.session.title": "my private plans",
      },
    });
    const { name, text } = await diagnosticBundle({
      dataDir,
      store,
      about: ["eta-host 1.0.0"],
      platform: "linux",
    });
    expect(name).toMatch(/^eta-diagnostics-\d{8}T\d{6}Z\.json$/);
    const bundle = JSON.parse(text) as Record<string, unknown>;
    expect(bundle).toMatchObject({
      about: ["eta-host 1.0.0"],
      database: { exists: true, lastMigration: loadMigrations().at(-1)!.id },
      backups: [{ reason: "daily", check: "ok" }],
      providers: ["mine"],
      log: [
        { level: "error", message: `could not read ${join("~", "notes.txt")}` },
      ],
    });
    expect((bundle.space as { total: number }).total).toBeGreaterThan(0);
    expect(text).not.toContain("provider-value-1");
    expect(text).not.toContain(homedir());
    expect((bundle.failedRuns as unknown[]).length).toBe(1);
    expect(text).not.toContain("private plans");
  });

  it("has the host's crash reports on macOS", async () => {
    const { dataDir, store } = await stocked();
    const reports = await tempDir("eta-reports-");
    writeFileSync(join(reports, "eta-host-2026-12-01-101010.ips"), '{"pid":1}');
    writeFileSync(join(reports, "Other-2026-12-01-101010.ips"), "{}");
    const { text } = await diagnosticBundle({
      dataDir,
      store,
      about: [],
      platform: "darwin",
      crashReports: reports,
    });
    expect(
      (JSON.parse(text) as { crashReports: { name: string }[] }).crashReports,
    ).toEqual([{ name: "eta-host-2026-12-01-101010.ips", text: '{"pid":1}' }]);
  });

  it("is written by the command line with no host running", async () => {
    const { dataDir } = await stocked();
    const out = await tempDir("eta-out-");
    expect(
      await diagnoseCommand(["--bundle", "mine.json"], { dataDir, cwd: out }),
    ).toBe(0);
    expect(
      (
        JSON.parse(readFileSync(join(out, "mine.json"), "utf8")) as {
          log: unknown[];
        }
      ).log,
    ).toHaveLength(1);
  });

  it("says in one line why it could not be written, where the page shows it", async () => {
    const { dataDir } = await stocked();
    const out = await tempDir("eta-out-");
    const said: string[] = [];
    const { error } = console;
    console.error = (...words: unknown[]) => said.push(words.join(" "));
    closers.push(() => {
      console.error = error;
    });
    expect(
      await diagnoseCommand(["--bundle", join("missing", "mine.json")], {
        dataDir,
        cwd: out,
      }),
    ).toBe(1);
    expect(said.at(-1)).toMatch(
      /^eta-host diagnose: could not write .*mine\.json: /,
    );
  });

  it("is made by the host over the wire", async () => {
    const store = new DiagnosticsStore(":memory:");
    closers.push(() => store.close());
    const w = await world({ diagnostics: store });
    w.client.subscribe("diagnostics");
    await until(() => w.client.section("diagnostics", "status") !== undefined);
    const { name, text } = (await w.client.call("diagnostics", "bundle")) as {
      name: string;
      text: string;
    };
    expect(name).toMatch(/^eta-diagnostics-/);
    expect(JSON.parse(text)).toHaveProperty("database.exists", true);
  });
});
