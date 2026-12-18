import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
/**
 * Persistent icon/logo cache (`IconCache` + `Logos.cached` + `Logos.forEntry`/`find`/`fromUrl`):
 * restart hits, ref-based & miss TTLs, homepage fallback vs short miss rows, LRU caps, installed
 * plugin precedence, Composio URL caching, and disk SQLite multi-connection safety.
 */
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { IconCache } from "../src/plugins/icon-cache";
import { Logos, MAX_CACHED_BYTES, MAX_CACHED_LOGOS } from "../src/plugins/logo";
import { pluginsPlugin } from "../src/plugins/plugin";
import { Plugins } from "../src/plugins/service";
import { tempDir } from "./support/host";

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3,
]);
const SITE_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 1, 1,
]);
const OWN_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 2, 2, 2,
]);
const ICO = Buffer.from([
  0, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0, 4, 0, 0, 0, 22, 0, 0, 0, 1, 2, 3,
  4,
]);
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>';
const REPO = "https://github.com/cursor/plugins.git";
const ACME_REPO = "https://github.com/acme/plugins.git";
const SHA = "a".repeat(40);
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const KEPT_COMPOSIO = "#composio";

// Local self-signed cert/key for testing HTTPS `fromUrl` persistence against localhost.
const TEST_CERT = `-----BEGIN CERTIFICATE-----
MIIC/TCCAeWgAwIBAgIULk9DmVS83+txOEhwGxIlh5MuwqswDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJbG9jYWxob3N0MCAXDTI2MTEyMzEyMjIwM1oYDzIxMjYx
MDMwMTIyMjAzWjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwggEiMA0GCSqGSIb3DQEB
AQUAA4IBDwAwggEKAoIBAQDSLlK6pPrdHqMGRQDVnAro1QA24S8YpsT7SDuf/mOT
CSwGBZ8V9ZfzmBZwXgk++LkkOfG1Psbi+oFBraWeJolEoqZUpgSSBgguZFj1ZUfx
Sm+eKd8BBGOLY+wVXKHo9KQnDL+uc/iEB5quNk1N+WZvX+VYCt3lGgQ4M0Rwx7HB
tiiD7ect3LseKyoR2pzh2DIrJaz7Gx2DrxhdREVgV2RGRxjWdrKAQ7LLTapq4MWw
KV7HbtIz5mQfrCr/Oeq8xD6RLx+4XrmXPpCY7jZp1ippZe/skKxv8VIFpkVV8Fzj
y+/GqOmHFlm5x8U9nGP0lcrkBZHEaQTtNuI+1dKKtgyhAgMBAAGjRTBDMBQGA1Ud
EQQNMAuCCWxvY2FsaG9zdDAMBgNVHRMEBTADAQH/MB0GA1UdDgQWBBTJGZfpzsyp
DCyAtCmZN6U03ujxWjANBgkqhkiG9w0BAQsFAAOCAQEAPvltPy+KrIy84Jlpi63N
hT30arB09rpNmvNXiaLHMXANYSoc5GiM07QSt0/xGP08AIdbdSmsBm9wKrR0NxKz
zdwpXuulwZL/t940asCZFdU0i8F4fa+2AtvuXO02V+VemsNSZ8FXcOl52Juaakgs
yJRXQ406ITbixkToMaQn/yRRHXYWi8A6JBV05KUByWpQI3yJAzQeRhwpifdTBRzK
h8gyKx1Zhe5gMF+PWvyizvCsXaBBGIBovWsZ0TaTnaMRx65Bdbl0KW4iQbOcbTgT
WR4KpNeI9B11y5rFUZ6volK4B6aIMDmm0vYO3kjHW28qfwLn7retL7T2Wd3gJ2aB
Gw==
-----END CERTIFICATE-----`;
const TEST_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQDSLlK6pPrdHqMG
RQDVnAro1QA24S8YpsT7SDuf/mOTCSwGBZ8V9ZfzmBZwXgk++LkkOfG1Psbi+oFB
raWeJolEoqZUpgSSBgguZFj1ZUfxSm+eKd8BBGOLY+wVXKHo9KQnDL+uc/iEB5qu
Nk1N+WZvX+VYCt3lGgQ4M0Rwx7HBtiiD7ect3LseKyoR2pzh2DIrJaz7Gx2Drxhd
REVgV2RGRxjWdrKAQ7LLTapq4MWwKV7HbtIz5mQfrCr/Oeq8xD6RLx+4XrmXPpCY
7jZp1ippZe/skKxv8VIFpkVV8Fzjy+/GqOmHFlm5x8U9nGP0lcrkBZHEaQTtNuI+
1dKKtgyhAgMBAAECggEAHAlyXzPtQ+xXjllLknMRkHwDXo6819K9QZDh5UaLtVw6
m2YKEeWUOroduikNHjGTDuZM3CLO6I3GisKVbmqREo8I1Y9c2jbERh38MOXtCh6m
E4jd1talSb2PS00zSu5BbHUap7SQINqb02PqfX2IoNA/uXYfofVNvUp3dXzp9R8v
mboageduPYscQvelKin/Q8nGSBOzOY1pVP/7yjOUfqXg6f6jOCtJ0weBrfI0mtgd
P6967t7TRU6WyqWjFppJUFqXPfl5ErhP7O04i8HhWMIOJtqp4BI6hYjnoTZesfQI
WUlvvDfgnXWvn6xM2NSzdRX1Ch8fcHcpAQR1f0IUTQKBgQD9TzZiuXKodJYhHsCI
M2UedlOxs79rZKdn3Kzo+oKI6RA7yYjHXIutGArbUwnYOYGwv7uXvqvJIp2iLXAz
CPTyszQXv48sn5Mhl3Qr8IO2eBnWrjLi0C75W/CJOruFOGGXOIGuNTDlkUr90sUn
fDVEGyYtgujb5bgtlvKnERVEJQKBgQDUadZ0lyVZPiO8s5bwodph59/Hd3iH4Vsb
DweQsSMAF9MOv2LiLV/sn+cJeGdk6GByLIvRMmtZrREbxQtqI53Ad92vypTDc0bi
ypiP36WKZC16fPFAHlUNRfOxZl5nub4o7oA46+ZpCuy2Cr5FlKuhEK1fWUB0AYpN
fH+OQVYfzQKBgCBzoXgMYhAKv6EGm4vXacD5T8eYS5Gql3fK4awHS+nWUeoW65r+
1DYcumdWwBAfbeoC5jmOh9uAv8kjIRiosRjWtHnGZMVGvEa1bICkk3sw7759Gq/M
E/iGOs6Z46QxkO8aoiJ7VgRTFNRnyDJCy2AqSj3SY5qoV2wfxn54xcyxAoGBAJxn
UgGHSXjsyGOp2PpWMvbkRWIaFiX3SZ4i8u8Xfy4SXNX/FlB0GK2jD/tpLLigYmOv
aUQgW+ssA+zuqfj9QKr3l8RY5jEEMK3Nf4hwpPPBz7rhRMJxky6y0z1Moza9DcgV
1VQUXxP5d1KTloalcbqnDQGoNk001SE5CrM0aLYBAoGBAJrZ6++C/vv77VWzhPno
j1jSA+orjADzE+M8rWcqPe4tHoH0l1SOZh7iS4mxMeOmIgu2bLVBQwA0UxUx4fTb
iL5uDLhcQoIzjic67yFTXHMcZC4uK0AI1DNdOcaipLslhTt00Y4G+ALsBvYaTSx+
DR4RiUmBXlW0Mk06+rcFa+xT
-----END PRIVATE KEY-----`;

let memDb: ReturnType<typeof openDatabase>;
const servers: http.Server[] = [];
const dirs: string[] = [];

beforeAll(() => {
  memDb = openDatabase(":memory:");
  applyMigrations(memDb, loadMigrations());
});
beforeEach(() => {
  memDb.exec("DELETE FROM plugin_icon");
});
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections?.();
    server.close();
  }
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true });
});
afterAll(() => {
  memDb?.close();
});

async function listen(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function listenHttps(handler: http.RequestListener): Promise<string> {
  const server = https.createServer(
    { key: TEST_KEY, cert: TEST_CERT },
    handler,
  );
  servers.push(server as unknown as http.Server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `https://localhost:${(server.address() as AddressInfo).port}`;
}

async function stalled(): Promise<{ base: string; hits: () => number }> {
  let hits = 0;
  const base = await listen(() => void hits++);
  return { base, hits: () => hits };
}

const manifest = (logo: string) => JSON.stringify({ logo });

async function raw(
  files: Record<string, string | Buffer>,
  refs = ["main", SHA],
) {
  const seen: string[] = [];
  const state: { fail: number | null } = { fail: null };
  const base = await listen((req, res) => {
    seen.push(String(req.url));
    if (state.fail !== null) return void res.writeHead(state.fail).end();
    for (const ref of refs) {
      const prefix = `/cursor/plugins/${ref}/`;
      if (
        req.url?.startsWith(prefix) &&
        files[req.url.slice(prefix.length)] !== undefined
      )
        return void res.end(files[req.url.slice(prefix.length)]);
    }
    res.writeHead(404).end();
  });
  return { seen, state, base };
}

function keptOn(db: ReturnType<typeof openDatabase>, initialAt = 1_000_000) {
  const clock = { at: initialAt };
  const logos = (
    base: string,
    cache = new IconCache(db),
    extra: Partial<ConstructorParameters<typeof Logos>[0]> = {},
  ) =>
    new Logos({
      allowPrivate: true,
      rawBase: base,
      now: () => clock.at,
      timeoutMs: 500,
      store: cache,
      ...extra,
    });
  return { db, clock, logos };
}

const FILES = {
  "a/.cursor-plugin/plugin.json": manifest("logo.png"),
  "a/logo.png": PNG,
};

describe("the logo cache in the database", () => {
  it("answers after a restart with no request, ignores 5xx failures, and preserves existing cached hits", async () => {
    const { seen, state, base } = await raw(FILES);
    const { db, clock, logos } = keptOn(memDb);
    state.fail = 503;
    expect(await logos(base).fromRepo(REPO, "main", "a")).toBeNull();
    expect(db.query("SELECT COUNT(*) AS n FROM plugin_icon").get()).toEqual({
      n: 0,
    });

    state.fail = null;
    clock.at += 3 * 60 * 1000;
    const beforeSuccess = seen.length;
    const first = await logos(base).fromRepo(REPO, "main", "a");
    expect(first?.type).toBe("image/png");
    const requestsBefore = seen.length;
    expect(requestsBefore - beforeSuccess).toBe(2);

    // Restarted Logos reads from DB with 0 HTTP requests.
    const second = await logos(base).fromRepo(REPO, "main", "a");
    expect(second).toEqual(first);
    expect(seen).toHaveLength(requestsBefore);

    // Two days later when the server returns 500, the kept picture still shows and is not overwritten.
    clock.at += 2 * DAY;
    const fetchedBefore = db.query("SELECT fetched_at FROM plugin_icon").get();
    state.fail = 500;
    expect((await logos(base).fromRepo(REPO, "main", "a"))?.type).toBe(
      "image/png",
    );
    expect(db.query("SELECT fetched_at FROM plugin_icon").get()).toEqual(
      fetchedBefore,
    );
  });

  it("keeps a HEAD-like ref a day, a commit long, a confirmed miss an hour, and keys by (repo, ref, path)", async () => {
    const { seen, base } = await raw({
      ...FILES,
      "none/.cursor-plugin/plugin.json": "{}",
    });
    const { db, clock, logos } = keptOn(memDb);
    const cold = () => logos(base);
    await cold().fromRepo(REPO, "main", "a");
    await cold().fromRepo(REPO, SHA, "a");
    await cold().fromRepo(REPO, "main", "none");
    expect(db.query("SELECT COUNT(*) AS n FROM plugin_icon").get()).toEqual({
      n: 3,
    });

    const first = seen.length;
    clock.at += 30 * MINUTE;
    await cold().fromRepo(REPO, "main", "a");
    await cold().fromRepo(REPO, "main", "none");
    expect(seen).toHaveLength(first);

    clock.at += HOUR;
    await cold().fromRepo(REPO, "main", "none");
    expect(seen.length).toBeGreaterThan(first);

    const second = seen.length;
    clock.at += 2 * DAY;
    await cold().fromRepo(REPO, SHA, "a");
    expect(seen).toHaveLength(second);
    await cold().fromRepo(REPO, "main", "a");
    expect(seen.length).toBeGreaterThan(second);
  });

  it("re-validates kept rows on read and drops unsafe SVG, corrupt bytes, or bad MIME types", async () => {
    const { seen, base } = await raw(FILES);
    const { db, logos } = keptOn(memDb);
    const put = (mime: string, bytes: Buffer) =>
      db
        .query(
          "INSERT OR REPLACE INTO plugin_icon (repo, ref, path, status, mime, data, fetched_at, expires_at, used_at, size) VALUES (?, 'main', 'a', 'hit', ?, ?, 1, 9999999999999, 1, ?)",
        )
        .run(REPO, mime, bytes, bytes.length);

    put(
      "image/svg+xml",
      Buffer.from(SVG.replace("<rect", "<script>x</script><rect")),
    );
    expect((await logos(base).fromRepo(REPO, "main", "a"))?.type).toBe(
      "image/png",
    );
    expect(seen.length).toBeGreaterThan(0);

    put("image/png", Buffer.from("not a png"));
    expect((await logos(base).fromRepo(REPO, "main", "a"))?.type).toBe(
      "image/png",
    );

    put("text/html", Buffer.from("<b>x</b>"));
    expect((await logos(base).fromRepo(REPO, "main", "a"))?.type).toBe(
      "image/png",
    );
  });

  it("drops the least recently used rows over maxRows/maxTotalBytes caps, and clears cleanly", () => {
    const cache = new IconCache(memDb, { maxRows: 2 });
    const pic = { mime: "image/png", bytes: PNG };
    cache.put(REPO, "main", "a", pic, 9e12, 1);
    cache.put(REPO, "main", "b", pic, 9e12, 2);
    cache.get(REPO, "main", "a", 3);
    cache.put(REPO, "main", "c", pic, 9e12, 4);
    expect(cache.get(REPO, "main", "a", 5)).toBeDefined();
    expect(cache.get(REPO, "main", "b", 5)).toBeUndefined();

    const small = new IconCache(memDb, {
      maxTotalBytes: PNG.length + 1,
      maxRows: 99,
    });
    small.put(REPO, "main", "d", pic, 9e12, 6);
    expect(small.get(REPO, "main", "d", 7)).toBeDefined();

    expect(cache.clear()).toBeGreaterThan(0);
    expect(memDb.query("SELECT COUNT(*) AS n FROM plugin_icon").get()).toEqual({
      n: 0,
    });
  });

  it("writes from concurrent lookups into a disk database file readable by a second connection", async () => {
    const files: Record<string, string | Buffer> = {};
    for (let i = 0; i < 12; i++) {
      files[`p${i}/.cursor-plugin/plugin.json`] = manifest("l.svg");
      files[`p${i}/l.svg`] = SVG;
    }
    const { base } = await raw(files);
    const dir = await tempDir("eta-icons-");
    dirs.push(dir);
    const db = openDatabase(join(dir, "host.db"));
    applyMigrations(db, loadMigrations());
    const one = keptOn(db).logos(base);
    const all = await Promise.all(
      Array.from({ length: 12 }, (_, i) => one.fromRepo(REPO, "main", `p${i}`)),
    );
    expect(all.every((logo) => logo?.type === "image/svg+xml")).toBe(true);
    expect(db.query("SELECT COUNT(*) AS n FROM plugin_icon").get()).toEqual({
      n: 12,
    });
    const again = openDatabase(join(dir, "host.db"));
    expect(again.query("SELECT COUNT(*) AS n FROM plugin_icon").get()).toEqual({
      n: 12,
    });
    again.close();
    db.close();
  });
});

describe("own-miss vs homepage-hit precedence and commit miss TTLs on disk DB", () => {
  async function expiryWorld(
    options: { own?: boolean; rawStatus?: number } = {},
  ) {
    const dir = await mkdtemp(join(tmpdir(), "eta-icon-expiry-"));
    dirs.push(dir);
    const file = join(dir, "eta.sqlite");
    const counts = { raw: 0, site: 0 };
    const state = {
      own: options.own === true,
      rawStatus: options.rawStatus ?? 0,
    };
    const rawBase = await listen((req, res) => {
      counts.raw++;
      if (state.rawStatus !== 0)
        return void res.writeHead(state.rawStatus).end();
      const url = String(req.url);
      if (state.own && url.endsWith(".cursor-plugin/plugin.json"))
        return void res.end('{"logo":"assets/l.png"}');
      if (state.own && url.endsWith("assets/l.png"))
        return void res.end(OWN_PNG);
      res.writeHead(404).end();
    });
    const home = await listen((req, res) => {
      counts.site++;
      if (req.url === "/") res.end('<link rel="icon" href="/i.png"/>');
      else if (req.url === "/i.png") res.end(SITE_PNG);
      else res.writeHead(404).end();
    });
    const clock = { at: 10_000_000_000 };
    const boot = () => {
      const db = openDatabase(file);
      applyMigrations(db, loadMigrations());
      const store = new IconCache(db);
      const logos = new Logos({
        allowPrivate: true,
        rawBase,
        timeoutMs: 500,
        store,
        now: () => clock.at,
      });
      return { db, store, logos };
    };
    const ask = (ref: string, homepage: string | null = `${home}/`) => ({
      repo: ACME_REPO,
      ref,
      path: "plugins/x",
      homepage,
    });
    return { boot, clock, counts, ask };
  }

  it("keeps homepage hits visible past short 'no own logo' expiry and across restarts without refetching", async () => {
    const w = await expiryWorld();
    const first = w.boot();
    await first.logos.forEntry(
      ACME_REPO,
      "HEAD",
      "plugins/x",
      w.ask("HEAD").homepage,
    );
    first.db.close();
    const before = { ...w.counts };

    // Inside hour: still a hit, 0 requests.
    w.clock.at += 30 * MINUTE;
    const mid = w.boot();
    expect(mid.logos.cached([w.ask("HEAD")])[0]!.status).toBe("hit");
    expect(w.counts).toEqual(before);
    mid.db.close();

    // 61m: short own-miss expired, homepage hit remains valid -> still a hit.
    w.clock.at += 31 * MINUTE;
    const afterShort = w.boot();
    expect(afterShort.store.peek(ACME_REPO, "HEAD", "plugins/x")?.status).toBe(
      "miss",
    );
    expect(w.clock.at).toBeGreaterThan(
      afterShort.store.peek(ACME_REPO, "HEAD", "plugins/x")!.expiresAt,
    );
    expect(afterShort.logos.cached([w.ask("HEAD")])[0]!.status).toBe("hit");
    expect(w.counts).toEqual(before);
    afterShort.db.close();

    // 25h: past homepage 1d TTL, stale hit still serves on read without network.
    w.clock.at += DAY;
    const stale = w.boot();
    expect(stale.logos.cached([w.ask("HEAD")])[0]!.status).toBe("hit");
    expect(w.counts).toEqual(before);
    stale.db.close();
  });

  it("prefers own logo over stale homepage hit, and keeps own unknown separate from homepage miss", async () => {
    const w = await expiryWorld({ own: true });
    const first = w.boot();
    const found = await first.logos.forEntry(
      ACME_REPO,
      "HEAD",
      "plugins/x",
      w.ask("HEAD").homepage,
    );
    expect(Buffer.from(found!.data, "base64").equals(OWN_PNG)).toBe(true);
    first.store.put(
      ACME_REPO,
      "HEAD",
      `#site:${w.ask("HEAD").homepage}`,
      { mime: "image/png", bytes: SITE_PNG },
      w.clock.at + DAY,
      w.clock.at,
    );
    const cachedOwn = first.logos.cached([w.ask("HEAD")])[0] as {
      status: string;
      logo?: { data: string };
    };
    expect(Buffer.from(cachedOwn.logo!.data, "base64").equals(OWN_PNG)).toBe(
      true,
    );
    first.db.close();

    // Without own entry in DB: homepage hit shows as hit, homepage miss stays unknown (not miss).
    const empty = await expiryWorld();
    const { db, logos, store } = empty.boot();
    const hp = empty.ask("HEAD").homepage!;
    store.put(
      ACME_REPO,
      "HEAD",
      `#site:${hp}`,
      { mime: "image/png", bytes: SITE_PNG },
      empty.clock.at + DAY,
      empty.clock.at,
    );
    expect(logos.cached([empty.ask("HEAD")])[0]!.status).toBe("hit");
    store.put(
      ACME_REPO,
      "HEAD",
      `#site:${hp}`,
      null,
      empty.clock.at + HOUR,
      empty.clock.at,
    );
    expect(logos.cached([empty.ask("HEAD")])[0]!.status).toBe("unknown");
    db.close();
  });

  it("keeps 'no own logo' 1h on HEAD vs 30d on commit, keeps homepage miss 1h on commit, and ignores 503 on commit", async () => {
    const w = await expiryWorld();
    const first = w.boot();

    expect(
      await first.logos.forEntry(ACME_REPO, "HEAD", "plugins/x", null),
    ).toBeNull();
    expect(
      first.store.peek(ACME_REPO, "HEAD", "plugins/x")!.expiresAt - w.clock.at,
    ).toBe(HOUR);

    expect(
      await first.logos.forEntry(ACME_REPO, COMMIT, "plugins/x", null),
    ).toBeNull();
    expect(
      first.store.peek(ACME_REPO, COMMIT, "plugins/x")!.expiresAt - w.clock.at,
    ).toBe(30 * DAY);

    const noIcon = await listen((_req, res) => void res.writeHead(404).end());
    await first.logos.forEntry(ACME_REPO, COMMIT, "plugins/x", `${noIcon}/`);
    expect(
      first.store.peek(ACME_REPO, COMMIT, `#site:${noIcon}/`)!.expiresAt -
        w.clock.at,
    ).toBe(HOUR);
    first.db.close();

    const asked = w.counts.raw;
    w.clock.at += 2 * HOUR;
    const second = w.boot();
    expect(second.logos.cached([w.ask("HEAD", null)])[0]!.status).toBe(
      "unknown",
    );
    expect(second.logos.cached([w.ask(COMMIT, null)])[0]!.status).toBe("miss");
    expect(
      await second.logos.forEntry(ACME_REPO, COMMIT, "plugins/x", null),
    ).toBeNull();
    expect(w.counts.raw).toBe(asked);
    second.db.close();

    const down = await expiryWorld({ rawStatus: 503 });
    const d = down.boot();
    expect(
      await d.logos.forEntry(ACME_REPO, COMMIT, "plugins/x", null),
    ).toBeNull();
    expect(d.store.peek(ACME_REPO, COMMIT, "plugins/x")).toBeUndefined();
    d.db.close();
  });
});

describe("installed plugin icons and precedence in the cache", () => {
  async function site(mode: {
    icon: boolean;
    broken?: boolean;
    ico?: boolean;
  }) {
    let hits = 0;
    const url = await listen((req, res) => {
      hits++;
      if (mode.broken) return void res.writeHead(500).end();
      if (mode.icon && req.url === "/")
        return void res.end(
          `<link rel="icon" href="/i.${mode.ico ? "ico" : "png"}"/>`,
        );
      if (mode.icon && req.url === "/i.png") return void res.end(PNG);
      if (mode.icon && req.url === "/i.ico") return void res.end(ICO);
      res.writeHead(404).end();
    });
    return {
      url,
      mode,
      get hits() {
        return hits;
      },
    };
  }

  const bootFind = (now?: () => number) =>
    new Logos({
      allowPrivate: true,
      timeoutMs: 500,
      store: new IconCache(memDb),
      ...(now === undefined ? {} : { now }),
    });

  it("caches homepage, remote server origin, and .ico finds across restarts and expires hits/misses on schedule", async () => {
    const home = await site({ icon: true });
    const origin = await site({ icon: true });
    const icoSite = await site({ icon: true, ico: true });

    for (const [ask, type, s] of [
      [[null, `${home.url}/`, null] as const, "image/png", home],
      [[null, null, `${origin.url}/mcp`] as const, "image/png", origin],
      [[null, `${icoSite.url}/`, null] as const, "image/x-icon", icoSite],
    ] as const) {
      const first = await bootFind().find(ask[0], ask[1], ask[2]);
      expect(first?.type).toBe(type);
      const hitsBefore = s.hits;
      expect(await bootFind().find(ask[0], ask[1], ask[2])).toEqual(first);
      expect(s.hits).toBe(hitsBefore);
    }

    const empty = await site({ icon: false });
    const at = 1_000_000_000_000;
    await bootFind(() => at).find(null, `${empty.url}/`, null);
    const emptyHits = empty.hits;
    expect(
      await bootFind(() => at + 10 * MINUTE).find(null, `${empty.url}/`, null),
    ).toBeNull();
    expect(empty.hits).toBe(emptyHits);
    expect(
      await bootFind(() => at + 2 * HOUR).find(null, `${empty.url}/`, null),
    ).toBeNull();
    expect(empty.hits).toBeGreaterThan(emptyHits);

    // Keeps 25h hit refresh working, and ignores 500 failures.
    const hitsAtDay = home.hits;
    expect(
      (
        await bootFind(() => Date.now() + 25 * HOUR).find(
          null,
          `${home.url}/`,
          null,
        )
      )?.type,
    ).toBe("image/png");
    expect(home.hits).toBeGreaterThan(hitsAtDay);

    const flaky = await site({ icon: true, broken: true });
    expect(await bootFind().find(null, `${flaky.url}/`, null)).toBeNull();
    flaky.mode.broken = false;
    expect((await bootFind().find(null, `${flaky.url}/`, null))?.type).toBe(
      "image/png",
    );
  });

  it("prefers an installed plugin's local logo file over a cached homepage icon", async () => {
    const home = await site({ icon: true });
    const dataDir = await mkdtemp(join(tmpdir(), "eta-installed-logo-"));
    dirs.push(dataDir);
    const dir = join(dataDir, "plugins", "demo");
    await mkdir(join(dir, ".claude-plugin"), { recursive: true });
    await writeFile(
      join(dir, ".claude-plugin", "plugin.json"),
      JSON.stringify({
        name: "demo",
        logo: "logo.png",
        homepage: `${home.url}/`,
      }),
    );
    await writeFile(join(dir, "logo.png"), OWN_PNG);

    memDb.exec("PRAGMA foreign_keys = OFF");
    await bootFind().find(null, `${home.url}/`, null);
    const before = home.hits;

    const plugins = new Plugins({
      db: memDb,
      dataDir,
      key: Buffer.alloc(32, 1),
      agents: { get: () => ({ runtime: "eta" }) } as never,
      machines: { list: () => [] } as never,
      hub: { onReady: () => {} } as never,
      changed: () => {},
      warn: () => {},
    });
    await plugins.registry.refresh();
    const handlers = new Map<string, (call: unknown) => unknown>();
    const wire = {
      handle: (target: string, action: string, run: never) => {
        handlers.set(`${target}.${action}`, run);
        return () => {};
      },
      stateOf: () => () => {},
      pushNow: () => {},
    };
    pluginsPlugin(
      {
        plugins,
        agents: {} as never,
        market: {} as never,
        icons: new IconCache(memDb),
      },
      () => {},
    ).apply({
      wire,
      sessions: {},
      effect: (run: () => unknown) => run(),
    } as never);
    const got = (await handlers.get("plugins.logo")!({
      target: "plugins",
      action: "logo",
      args: { plugin: "demo" },
    })) as { result: { type: string; data: string } };
    expect(got.result).toEqual({
      type: "image/png",
      data: OWN_PNG.toString("base64"),
    });
    expect(home.hits).toBe(before);
  });
});

describe("synchronous cached logo reads (repo + Composio URLs) and plugins.logosCached", () => {
  const later = Date.now() + 3_600_000;
  const askRepo = (path: string, homepage: string | null = null) => ({
    repo: ACME_REPO,
    ref: "HEAD",
    path,
    homepage,
  });
  const keepUrl = (
    store: IconCache,
    url: string,
    picture: { mime: string; bytes: Uint8Array } | null,
    until = later,
  ) => store.put(KEPT_COMPOSIO, url, url, picture, until, Date.now());

  it("answers repo & URL entries synchronously without touching stalled network or bumping used_at", async () => {
    const net = await stalled();
    const store = new IconCache(memDb);
    const logos = new Logos({
      allowPrivate: true,
      rawBase: net.base,
      timeoutMs: 400,
      store,
    });

    store.put(
      ACME_REPO,
      "HEAD",
      "p/hit",
      { mime: "image/png", bytes: PNG },
      later,
      1000,
    );
    store.put(ACME_REPO, "HEAD", "p/miss", null, later, 1000);
    store.put(ACME_REPO, "HEAD", "p/x", null, later, 1000);
    store.put(
      ACME_REPO,
      "HEAD",
      "#site:https://x.test/",
      { mime: "image/png", bytes: PNG },
      later,
      1000,
    );
    store.put(ACME_REPO, "HEAD", "p/y", null, later, 1000);
    keepUrl(store, `${net.base}/hit.png`, { mime: "image/png", bytes: PNG });
    keepUrl(store, `${net.base}/none.png`, null);
    keepUrl(store, "https://a.test/old-none", null, Date.now() - 1000);
    keepUrl(
      store,
      "https://a.test/old-pic",
      { mime: "image/png", bytes: PNG },
      Date.now() - 1000,
    );

    const mixed = logos.cached([
      askRepo("p/hit"),
      askRepo("p/miss"),
      askRepo("p/never"),
      askRepo("p/x", "https://x.test/"),
      askRepo("p/y", "https://y.test/"),
      { url: `${net.base}/hit.png` },
      { url: `${net.base}/none.png` },
      { url: `${net.base}/never.png` },
      { url: "" },
      { url: "https://a.test/old-none" },
      { url: "https://a.test/old-pic" },
    ]);
    expect(mixed.map((one) => one.status)).toEqual([
      "hit",
      "miss",
      "unknown",
      "hit",
      "unknown",
      "hit",
      "miss",
      "unknown",
      "unknown",
      "unknown",
      "hit",
    ]);
    expect(mixed[0]).toMatchObject({ logo: { type: "image/png" } });
    expect(net.hits()).toBe(0);
    expect(
      (
        memDb
          .query("SELECT used_at FROM plugin_icon WHERE path = 'p/hit'")
          .get() as { used_at: number }
      ).used_at,
    ).toBe(1000);

    // Fill queued repo lookups on the stalled server; cached() must return immediately.
    const waiting = [1, 2, 3, 4, 5].map((n) =>
      logos.fromRepo(ACME_REPO, "HEAD", `slow/${n}`),
    );
    await new Promise((done) => setTimeout(done, 50));
    expect(logos.cached([askRepo("p/hit")])[0]!.status).toBe("hit");

    await Promise.allSettled(waiting);
  });

  it("enforces MAX_CACHED_LOGOS and MAX_CACHED_BYTES across mixed repo+URL entries and drops untrusted cached rows", () => {
    const store = new IconCache(memDb);
    const logos = new Logos({ allowPrivate: true, store });

    store.put(
      ACME_REPO,
      "HEAD",
      "p/a",
      { mime: "image/png", bytes: PNG },
      later,
      Date.now(),
    );
    keepUrl(store, "https://a.test/b", { mime: "image/png", bytes: PNG });
    const overCount = Array.from({ length: MAX_CACHED_LOGOS + 5 }, (_, i) =>
      i === 0 ? askRepo("p/a") : { url: "https://a.test/b" },
    );
    const countAnswer = logos.cached(overCount);
    expect(
      countAnswer.slice(0, MAX_CACHED_LOGOS).every((o) => o.status === "hit"),
    ).toBe(true);
    expect(
      countAnswer.slice(MAX_CACHED_LOGOS).every((o) => o.status === "unknown"),
    ).toBe(true);

    const big = Buffer.concat([PNG, Buffer.alloc(150 * 1024)]);
    for (let n = 0; n < 40; n++)
      store.put(
        ACME_REPO,
        "HEAD",
        `big/${n}`,
        { mime: "image/png", bytes: big },
        later,
        Date.now(),
      );
    const byteAnswer = logos.cached(
      Array.from({ length: 40 }, (_, n) => askRepo(`big/${n}`)),
    );
    const hits = byteAnswer.filter((one) => one.status === "hit");
    const sent = hits.reduce(
      (sum, one) => sum + (one.status === "hit" ? one.logo.data.length : 0),
      0,
    );
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.length).toBeLessThan(40);
    expect(sent).toBeLessThanOrEqual(MAX_CACHED_BYTES);

    store.put(
      ACME_REPO,
      "HEAD",
      "p/svg",
      {
        mime: "image/svg+xml",
        bytes: Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>',
        ),
      },
      later,
      Date.now(),
    );
    store.put(
      ACME_REPO,
      "HEAD",
      "p/lie",
      { mime: "image/png", bytes: Buffer.from("not a png") },
      later,
      Date.now(),
    );
    keepUrl(store, "https://a.test/svg", {
      mime: "image/svg+xml",
      bytes: Buffer.from(SVG),
    });
    expect(
      logos
        .cached([
          askRepo("p/svg"),
          askRepo("p/lie"),
          { url: "https://a.test/svg" },
        ])
        .map((one) => one.status),
    ).toEqual(["unknown", "unknown", "hit"]);
  });

  it("handles plugins.logosCached for Composio slugs alongside repo entries without network requests", async () => {
    const net = await stalled();
    const store = new IconCache(memDb);
    keepUrl(store, `${net.base}/github.png`, { mime: "image/png", bytes: PNG });
    store.put(
      ACME_REPO,
      "HEAD",
      "p/a",
      { mime: "image/png", bytes: PNG },
      later,
      Date.now(),
    );
    const addresses: Record<string, string> = {
      github: `${net.base}/github.png`,
      fresh: `${net.base}/fresh.png`,
    };
    const handlers = new Map<string, (call: unknown) => unknown>();
    const wire = new Proxy(
      {
        handle: (target: string, action: string, run: never) => {
          handlers.set(`${target}.${action}`, run);
          return () => {};
        },
      } as Record<string, unknown>,
      { get: (self, key: string) => self[key] ?? (() => () => {}) },
    );
    pluginsPlugin(
      {
        plugins: {} as never,
        agents: {} as never,
        market: {} as never,
        composio: {
          logoOf: (slug: string) => addresses[slug] ?? null,
        } as never,
        icons: store,
      },
      () => {},
    ).apply({
      wire,
      sessions: {},
      effect: (run: () => unknown) => run(),
    } as never);
    const run = handlers.get("plugins.logosCached")!;
    const { logos } = (
      run({
        target: "plugins",
        action: "logosCached",
        args: {
          entries: [
            { composio: "github" },
            { composio: "no-address" },
            { composio: "fresh" },
            { repo: ACME_REPO, ref: "HEAD", path: "p/a" },
            { composio: 5 },
            {},
          ],
        },
      }) as {
        result: { logos: { status: string; type?: string; data?: string }[] };
      }
    ).result;
    expect(logos).toEqual([
      { status: "hit", type: "image/png", data: PNG.toString("base64") },
      { status: "unknown" },
      { status: "unknown" },
      { status: "hit", type: "image/png", data: PNG.toString("base64") },
      { status: "unknown" },
      { status: "unknown" },
    ]);
    expect(net.hits()).toBe(0);
  });
});

describe("composio HTTPS logo persistence in database (Logos.fromUrl)", () => {
  const COMP_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0h8v8z"/></svg>';
  const countRows = () =>
    (
      memDb.query("SELECT COUNT(*) AS n FROM plugin_icon").get() as {
        n: number;
      }
    ).n;
  const bootHttps = (now?: () => number) =>
    new Logos({
      allowPrivate: true,
      ca: TEST_CERT,
      resolve: async () => ["127.0.0.1"],
      store: new IconCache(memDb),
      ...(now === undefined ? {} : { now }),
    });

  it("caches HTTPS hits across restarts, ignores transient failures, caches confirmed misses for ~1h, and drops corrupt SVGs", async () => {
    let asked = 0;
    let mode: "down" | "503" | "miss" | "ok" = "down";
    const base = await listenHttps((req, res) => {
      asked++;
      if (mode === "down") return void req.socket.destroy();
      if (mode === "503") return void res.writeHead(503).end();
      if (mode === "miss") return void res.end("not a picture");
      res.end(COMP_SVG);
    });

    expect(await bootHttps().fromUrl(`${base}/a`)).toBeNull();
    expect(countRows()).toBe(0);
    mode = "503";
    expect(await bootHttps().fromUrl(`${base}/a`)).toBeNull();
    expect(countRows()).toBe(0);

    mode = "ok";
    const first = await bootHttps().fromUrl(`${base}/a`);
    expect(first?.type).toBe("image/svg+xml");
    expect(asked).toBe(3);
    expect(await bootHttps().fromUrl(`${base}/a`)).toEqual(first);
    expect(asked).toBe(3);

    // Corrupted stored row is dropped and re-fetched.
    memDb
      .query("UPDATE plugin_icon SET data = ?")
      .run(Buffer.from("<svg><script>alert(1)</script></svg>"));
    const recovered = await bootHttps().fromUrl(`${base}/a`);
    expect(recovered).toEqual(first);
    expect(asked).toBe(4);

    // Confirmed miss stays cached across restart for 1h then re-asks.
    memDb.exec("DELETE FROM plugin_icon");
    mode = "miss";
    let now = 1_000_000;
    expect(await bootHttps(() => now).fromUrl(`${base}/m`)).toBeNull();
    expect(asked).toBe(5);
    now += 60 * 1000;
    expect(await bootHttps(() => now).fromUrl(`${base}/m`)).toBeNull();
    expect(asked).toBe(5);
    now += 2 * HOUR;
    expect(await bootHttps(() => now).fromUrl(`${base}/m`)).toBeNull();
    expect(asked).toBe(6);
  });
});
