/** The diagnostics bundle: what is in it, what is not, from the host and from the command line. */
import { Buffer } from "node:buffer";
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { backupDatabase } from "../src/backups";
import { EncryptedCredentialTable } from "../src/credentials/table";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";
import { diagnoseCommand } from "../src/diagnose-command";
import {
  bundleChoiceOf,
  BundlePieces,
  diagnosticBundle,
} from "../src/diagnostics/bundle";
import { DiagnosticsStore } from "../src/diagnostics/store";
import { PluginRows } from "../src/plugins/store";
import { loadSecretKey } from "../src/secret";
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

/** A run of a session, as the tracer leaves it, and that session's journal. */
function ranIn(
  dataDir: string,
  store: DiagnosticsStore,
  sessionId: string,
  said: string,
  key: "session.id" | "gen_ai.conversation.id" = "session.id",
) {
  const traceId = `${sessionId.padEnd(32, "0")}`.slice(0, 32);
  store.log({
    level: "error",
    source: "run",
    message: "the run failed",
    traceId,
    attributes: { "session.id": sessionId },
  });
  store.span({
    traceId,
    spanId: "b7ad6b7169203331",
    parentId: null,
    kind: "run",
    name: "invoke_agent",
    startedAt: Date.now() - 1000,
    endedAt: Date.now(),
    ok: false,
    attributes: {
      "eta.run.status": "failed",
      [key]: sessionId,
      "eta.session.title": `about ${said}`,
    },
  });
  mkdirSync(join(dataDir, "sessions", sessionId), { recursive: true });
  writeFileSync(
    join(dataDir, "sessions", sessionId, "journal.jsonl"),
    `${JSON.stringify({ w: [{ text: said, args: '{"token": "sk-ant-planted0000000000"}', arguments: { command: "login", password: "plain-words-in-a-field" } }], t: 1 })}\n{"w":[{"te`,
  );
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
      choice: bundleChoiceOf({ since: 0 }, dataDir),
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
    expect(text).not.toContain(JSON.stringify(homedir()).slice(1, -1));
    expect((bundle.runs as unknown[]).length).toBe(1);
    expect(text).not.toContain("private plans");
  });

  it("names the session of each run and entry, and holds nothing that was said", async () => {
    const { dataDir, store } = await stocked();
    ranIn(dataDir, store, "eta-mine", "the private question");
    const { text } = await diagnosticBundle({
      dataDir,
      store,
      about: [],
      platform: "linux",
    });
    const bundle = JSON.parse(text) as {
      runs: { sessionId: string; title?: string }[];
    };
    expect(bundle.runs).toMatchObject([{ sessionId: "eta-mine" }]);
    expect(bundle.runs[0]).not.toHaveProperty("title");
    expect(bundle).not.toHaveProperty("trajectories");
    expect(text).not.toContain("private question");
  });

  it("names no session when the ids are not picked, in no entry and no text", async () => {
    const { dataDir, store } = await stocked();
    ranIn(dataDir, store, "eta-mine", "hello");
    const { text } = await diagnosticBundle({
      dataDir,
      store,
      about: [],
      platform: "linux",
      choice: bundleChoiceOf(
        { parts: ["system", "log", "runs"], since: 0 },
        dataDir,
      ),
    });
    expect(text).not.toContain("eta-mine");
    expect(JSON.parse(text)).toMatchObject({
      log: expect.arrayContaining([
        expect.objectContaining({ message: "the run failed", attributes: {} }),
      ]),
    });
  });

  it("finds a run's session under the name it had before", async () => {
    const { dataDir, store } = await stocked();
    ranIn(dataDir, store, "eta-older", "hello", "gen_ai.conversation.id");
    expect(store.runs({}).runs[0]!.sessionId).toBe("eta-older");
  });

  it("has the titles and a chosen session's trajectory when they are picked, scrubbed", async () => {
    const { dataDir, store } = await stocked();
    ranIn(dataDir, store, "eta-mine", "the question I send");
    ranIn(dataDir, store, "eta-other", "the question I keep");
    const { text } = await diagnosticBundle({
      dataDir,
      store,
      about: [],
      platform: "linux",
      choice: bundleChoiceOf(
        {
          parts: ["runs", "sessionIds", "titles"],
          since: 0,
          sessions: ["eta-mine"],
        },
        dataDir,
      ),
    });
    const bundle = JSON.parse(text) as {
      trajectories: { sessionId: string; entries: unknown[] }[];
    };
    expect(bundle.trajectories).toMatchObject([
      {
        sessionId: "eta-mine",
        entries: [{ w: [{ text: "the question I send" }] }],
      },
    ]);
    expect(text).toContain("about the question I send");
    expect(text).not.toContain("sk-ant-planted");
    expect(text).not.toContain("plain-words-in-a-field");
    expect(text).toContain('"command": "login"');
    expect(bundle).not.toHaveProperty("log");
  });

  it("made again with its pieces kept, holds what the new choice and a grown journal say", async () => {
    const { dataDir, store } = await stocked();
    ranIn(dataDir, store, "eta-mine", "the first question");
    const pieces = new BundlePieces();
    const since = Date.now() - 60_000;
    const make = (choice: { parts?: string[]; sessions?: string[] }) =>
      diagnosticBundle({
        dataDir,
        store,
        about: [],
        platform: "linux",
        pieces,
        choice: bundleChoiceOf({ since, ...choice }, dataDir),
      });
    const fresh = (await make({})).text;
    expect(fresh).not.toContain("about the first question");
    expect((await make({ parts: ["runs", "titles"] })).text).toContain(
      "about the first question",
    );
    expect((await make({ sessions: ["eta-mine"] })).text).toContain(
      "the first question",
    );
    appendFileSync(
      join(dataDir, "sessions", "eta-mine", "journal.jsonl"),
      `\n${JSON.stringify({ w: [{ text: "the second question" }], t: 2 })}\n`,
    );
    expect((await make({ sessions: ["eta-mine"] })).text).toContain(
      "the second question",
    );
    const { made: _made, ...again } = JSON.parse(
      (await make({})).text,
    ) as Record<string, unknown>;
    const { made: _first, ...first } = JSON.parse(fresh) as Record<
      string,
      unknown
    >;
    expect(again).toEqual(first);
  });

  it("keeps the newest of a long trajectory, by its size in bytes", async () => {
    const { dataDir, store } = await stocked();
    ranIn(dataDir, store, "eta-long", "hello");
    const line = JSON.stringify({ w: [{ text: "重定向".repeat(1000) }] });
    writeFileSync(
      join(dataDir, "sessions", "eta-long", "journal.jsonl"),
      `${Array.from({ length: 3000 }).fill(line).join("\n")}\n`,
    );
    const { text } = await diagnosticBundle({
      dataDir,
      store,
      about: [],
      platform: "linux",
      choice: bundleChoiceOf({ parts: [], sessions: ["eta-long"] }, dataDir),
    });
    const [trajectory] = (
      JSON.parse(text) as {
        trajectories: { cut: number; entries: unknown[] }[];
      }
    ).trajectories;
    expect(trajectory!.cut).toBeGreaterThan(0);
    expect(trajectory!.cut + trajectory!.entries.length).toBe(3000);
    expect(trajectory!.entries[0]).toEqual(JSON.parse(line));
    expect(Buffer.byteLength(text)).toBeLessThan(9 * 1024 * 1024);
  });

  it("refuses a part it does not have and a session that is not there", async () => {
    const { dataDir } = await stocked();
    expect(() => bundleChoiceOf({ parts: ["everything"] }, dataDir)).toThrow(
      "no such part: everything",
    );
    expect(() => bundleChoiceOf({ sessions: ["../.."] }, dataDir)).toThrow(
      "no such session: ../..",
    );
    expect(() => bundleChoiceOf({ redactions: ["names"] }, dataDir)).toThrow(
      "no such redaction: names",
    );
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
      await diagnoseCommand(
        ["--bundle", "parts.json", "--parts", "system", "--days", "1"],
        { dataDir, cwd: out },
      ),
    ).toBe(0);
    expect(
      JSON.parse(readFileSync(join(out, "parts.json"), "utf8")),
    ).not.toHaveProperty("log");
    expect(
      (
        JSON.parse(readFileSync(join(out, "mine.json"), "utf8")) as {
          log: unknown[];
        }
      ).log,
    ).toHaveLength(1);
  });

  it("takes the keys the host knows out of a trajectory with no host running", async () => {
    const { dataDir, store } = await stocked();
    ranIn(dataDir, store, "eta-mine", "my key is provider-value-1");
    const out = await tempDir("eta-out-");
    expect(
      await diagnoseCommand(
        ["--bundle", "mine.json", "--session", "eta-mine"],
        { dataDir, cwd: out },
      ),
    ).toBe(0);
    const text = readFileSync(join(out, "mine.json"), "utf8");
    expect(text).toContain("my key is [redacted]");
    expect(text).not.toContain("provider-value-1");
  });

  it("takes the sealed credentials, the plugins' secrets and the access token out of a trajectory with no host running", async () => {
    const { dataDir, store } = await stocked();
    const db = openDatabase(databasePath(dataDir));
    const key = loadSecretKey(dataDir);
    new EncryptedCredentialTable(db, key).write("mcp", "server-1", "oauth", {
      access_token: "sealed-value-77",
    });
    const plugins = new PluginRows(db, key);
    plugins.saveHeaders("tracker", "api", [
      {
        server: "api",
        name: "X-Api-Key",
        value: "header-value-31",
        secret: true,
        plainOk: false,
      },
    ]);
    plugins.saveEnv("tracker", "api", [
      {
        server: "api",
        name: "TRACKER_TOKEN",
        value: "env-value-42",
        secret: true,
      },
    ]);
    plugins.saveValues("tracker", {
      apiToken: "setting-value-53",
      team: "core",
    });
    db.close();
    writeFileSync(join(dataDir, "access-token"), "access-value-88\n");
    ranIn(
      dataDir,
      store,
      "eta-mine",
      "I pasted sealed-value-77 and access-value-88, header-value-31, env-value-42, setting-value-53 for core",
    );
    const out = await tempDir("eta-out-");
    expect(
      await diagnoseCommand(
        ["--bundle", "mine.json", "--session", "eta-mine"],
        { dataDir, cwd: out },
      ),
    ).toBe(0);
    const text = readFileSync(join(out, "mine.json"), "utf8");
    expect(text).toContain(
      "I pasted [redacted] and [redacted], [redacted], [redacted], [redacted] for core",
    );
  });
  it("reads a database with nothing beside it, as one that was copied or restored is", async () => {
    const { dataDir: stockedDir } = await stocked();
    const dataDir = await tempDir("eta-copied-");
    const source = openDatabase(databasePath(stockedDir));
    new EncryptedCredentialTable(source, loadSecretKey(dataDir)).write(
      "mcp",
      "server-1",
      "oauth",
      { access_token: "sealed-value-77" },
    );
    writeFileSync(databasePath(dataDir), source.serialize());
    source.close();
    const store = new DiagnosticsStore(join(dataDir, "logs.sqlite"));
    closers.push(() => store.close());
    ranIn(dataDir, store, "eta-mine", "I pasted sealed-value-77");
    const out = await tempDir("eta-out-");
    expect(
      await diagnoseCommand(
        ["--bundle", "mine.json", "--session", "eta-mine"],
        { dataDir, cwd: out },
      ),
    ).toBe(0);
    const text = readFileSync(join(out, "mine.json"), "utf8");
    expect(text).toContain("I pasted [redacted]");
    expect(
      (JSON.parse(text) as { database: { migrations: number } }).database
        .migrations,
    ).toBeGreaterThan(0);
  });

  it("is written from a database that does not read, and says what it could not take out", async () => {
    const { dataDir, store } = await stocked();
    loadSecretKey(dataDir);
    writeFileSync(databasePath(dataDir), "not a database".repeat(100));
    ranIn(dataDir, store, "eta-mine", "my key is provider-value-1");
    const said: string[] = [];
    const { error } = console;
    console.error = (...words: unknown[]) => said.push(words.join(" "));
    closers.push(() => {
      console.error = error;
    });
    const out = await tempDir("eta-out-");
    expect(
      await diagnoseCommand(
        ["--bundle", "mine.json", "--session", "eta-mine"],
        { dataDir, cwd: out },
      ),
    ).toBe(0);
    const text = readFileSync(join(out, "mine.json"), "utf8");
    expect(text).toContain("my key is [redacted]");
    expect(
      (JSON.parse(text) as { database: { error: string } }).database.error,
    ).toBe("file is not a database");
    expect(said).toEqual([
      expect.stringMatching(
        /^eta-host diagnose: the sealed credentials and the plugins' secrets could not be read/,
      ),
    ]);
  });

  it("leaves the keys and the home directory as they are when the user turns their redaction off", async () => {
    const { dataDir, store } = await stocked();
    ranIn(dataDir, store, "eta-mine", "my key is provider-value-1");
    const out = await tempDir("eta-out-");
    expect(
      await diagnoseCommand(
        [
          "--bundle",
          "mine.json",
          "--session",
          "eta-mine",
          "--keep-credentials",
          "--keep-home",
        ],
        { dataDir, cwd: out },
      ),
    ).toBe(0);
    const text = readFileSync(join(out, "mine.json"), "utf8");
    expect(text).toContain("my key is provider-value-1");
    expect(text).toContain("sk-ant-planted");
    // As JSON writes it: a Windows path's backslashes are escaped.
    expect(text).toContain(
      JSON.stringify(join(homedir(), "notes.txt")).slice(1, -1),
    );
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
    const picked = (await w.client.call("diagnostics", "bundle", {
      parts: ["system"],
      since: 0,
    })) as { text: string };
    expect(JSON.parse(picked.text)).not.toHaveProperty("database");
    expect(
      await w.client.call("diagnostics", "bundleSize", {
        parts: ["system"],
        since: 0,
      }),
    ).toEqual({ bytes: Buffer.byteLength(picked.text) });
    expect(
      await w.client.call("diagnostics", "bundleSessions", { since: 0 }),
    ).toEqual([]);
  });
});
