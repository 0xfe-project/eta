import type {
  IncomingHttpHeaders,
  IncomingMessage,
  Server,
  ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
/**
 * Plugin logos: found by the host, from a public address only, as a picture and nothing else.
 * Local fake servers answer; no real site is asked.
 */
import http from "node:http";
import https from "node:https";
import { afterEach, describe, expect, it } from "xmas:test";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { IconCache } from "../src/plugins/icon-cache";
import {
  isPrivateAddress,
  Logos,
  pictureType,
  siteOf,
} from "../src/plugins/logo";

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3,
]);
const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

async function serve(
  handler: (req: IncomingMessage, res: ServerResponse) => unknown,
) {
  const server = http.createServer((req, res) => {
    void handler(req, res);
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** A public address no test connects to: what a fake public name answers. */
const PUBLIC = "93.184.216.34";
const portOf = (base: string): string => new URL(base).port;

/**
 * Logos that take public addresses only, where `public.test` is a public name served by a local
 * fake and the other names resolve as given.
 */
const publicOnly = (
  names: Record<string, string>,
  sites?: (server: string) => string[],
) =>
  new Logos({
    resolve: async (host) => [host === "public.test" ? PUBLIC : names[host]!],
    dial: (address) => (address === PUBLIC ? "127.0.0.1" : address),
    ...(sites === undefined ? {} : { sites }),
  });

describe("plugin logos", () => {
  it("refuses private and reserved addresses", () => {
    for (const address of [
      "127.0.0.1",
      "10.1.2.3",
      "192.168.0.1",
      "172.16.0.1",
      "169.254.169.254",
      "::1",
      "fd00::1",
      "::ffff:10.0.0.1",
    ])
      expect(isPrivateAddress(address)).toBe(true);
    expect(isPrivateAddress("93.184.216.34")).toBe(false);
  });

  it("accepts the 198.18.0.0/15 range a fake-IP proxy answers from, and still refuses real private ranges", () => {
    expect(isPrivateAddress("198.18.39.125")).toBe(false);
    expect(isPrivateAddress("198.19.1.1")).toBe(false);
    expect(isPrivateAddress("10.0.0.1")).toBe(true);
  });

  it("finds the icon of an apex site: relative rel=icon, apex -> www redirect, then the picture", async () => {
    const seen: string[] = [];
    const base = await serve((req, res) => {
      const [host, port] = String(req.headers.host).split(":");
      seen.push(host + req.url);
      if (host === "apex.test" && req.url === "/")
        res.end('<link rel="icon" href="/favicon.png"/>');
      else if (host === "apex.test" && req.url === "/favicon.png")
        res
          .writeHead(308, {
            location: `http://www.apex.test:${port}/favicon.png`,
          })
          .end();
      else if (host === "www.apex.test" && req.url === "/favicon.png")
        res.end(PNG);
      else res.writeHead(404).end();
    });
    const port = base.split(":").pop();
    const logos = new Logos({
      allowPrivate: true,
      resolve: async () => ["127.0.0.1"],
      sites: (server) => [server],
    });
    const logo = await logos.find(null, null, `http://apex.test:${port}/`);
    expect(logo?.type).toBe("image/png");
    expect(seen).toContain("www.apex.test/favicon.png");
  });

  it("does not call a private address by default, and sends nothing", async () => {
    let hits = 0;
    const base = await serve((_req, res) => {
      hits++;
      res.end(PNG);
    });
    const logos = new Logos();
    expect(await logos.find(`${base}/logo.png`, null)).toBeNull();
    expect(hits).toBe(0);
  });

  it("takes the plugin's own logo, as a picture", async () => {
    const base = await serve((_req, res) => res.end(PNG));
    const logos = new Logos({ allowPrivate: true });
    const logo = await logos.find(`${base}/logo.png`, null);
    expect(logo?.type).toBe("image/png");
    expect(Buffer.from(logo!.data, "base64").equals(PNG)).toBe(true);
  });

  it("falls back to the icon a homepage names, then to /favicon.ico", async () => {
    const base = await serve((req, res) => {
      if (req.url === "/") res.end('<link rel="icon" href="/i.png">');
      else if (req.url === "/i.png") res.end(PNG);
      else res.writeHead(404).end();
    });
    const logos = new Logos({ allowPrivate: true });
    expect((await logos.find(null, `${base}/`))?.type).toBe("image/png");
    const second = await serve((req, res) => {
      if (req.url === "/favicon.ico") res.end(Buffer.from([0, 0, 1, 0, 9]));
      else res.end("<html></html>");
    });
    expect(
      (await new Logos({ allowPrivate: true }).find(null, `${second}/`))?.type,
    ).toBe("image/x-icon");
  });

  it("does not take what is not a picture (an SVG, HTML) or too much", async () => {
    const svg = await serve((_req, res) =>
      res.end("<svg onload=alert(1)></svg>"),
    );
    expect(
      await new Logos({ allowPrivate: true }).find(`${svg}/a.svg`, null),
    ).toBeNull();
    const big = await serve((_req, res) =>
      res.end(Buffer.concat([PNG, Buffer.alloc(300 * 1024)])),
    );
    expect(
      await new Logos({ allowPrivate: true }).find(`${big}/a.png`, null),
    ).toBeNull();
    expect(pictureType(Buffer.from("<svg"))).toBeNull();
  });

  it("checks every redirect: one into a private address is refused", async () => {
    let target = 0;
    const inner = await serve((_req, res) => {
      target++;
      res.end(PNG);
    });
    let asked = 0;
    const outer = await serve((_req, res) => {
      asked++;
      res
        .writeHead(302, {
          location: `http://inner.test:${portOf(inner)}/x.png`,
        })
        .end();
    });
    const from = `http://public.test:${portOf(outer)}/x.png`;
    // The first hop is a public name; where it sends the request is a private one.
    expect(
      await publicOnly({ "inner.test": "127.0.0.1" }).find(from, null),
    ).toBeNull();
    expect(asked).toBe(1);
    expect(target).toBe(0);
    // The same redirect into a public name is followed: it was the address that was refused.
    expect(
      (await publicOnly({ "inner.test": PUBLIC }).find(from, null))?.type,
    ).toBe("image/png");
    expect(target).toBe(1);
  });

  it("does not ask github.com or gitlab.com homepages", async () => {
    const asked: string[] = [];
    const logos = new Logos({
      resolve: async (host) => {
        asked.push(host);
        return [PUBLIC];
      },
    });
    expect(await logos.find(null, "https://github.com/a/b")).toBeNull();
    expect(await logos.find(null, "https://gitlab.com/a/b")).toBeNull();
    expect(asked).toEqual([]);
  });

  it("keeps an answer, and a miss, instead of asking again", async () => {
    let hits = 0;
    const base = await serve((_req, res) => {
      hits++;
      res.end(PNG);
    });
    let misses = 0;
    const none = await serve((_req, res) => {
      misses++;
      res.writeHead(404).end();
    });
    const logos = new Logos({ allowPrivate: true });
    await logos.find(`${base}/a.png`, null);
    await logos.find(`${base}/a.png`, null);
    expect(hits).toBe(1);
    expect(await logos.find(`${none}/a.png`, null)).toBeNull();
    expect(await logos.find(`${none}/a.png`, null)).toBeNull();
    expect(misses).toBe(1);
  });

  it("takes the icon of the MCP server's site after the logo and the homepage fail, and sends no credential", async () => {
    const seen: IncomingHttpHeaders[] = [];
    const site = await serve((req, res) => {
      seen.push(req.headers);
      if (req.url === "/")
        res.end('<link rel="apple-touch-icon" href="/t.png">');
      else if (req.url === "/t.png") res.end(PNG);
      else res.writeHead(404).end();
    });
    const logos = new Logos({ allowPrivate: true });
    expect((await logos.find(null, null, `${site}/mcp`))?.type).toBe(
      "image/png",
    );
    expect(
      seen.every(
        (h) => h.authorization === undefined && h.cookie === undefined,
      ),
    ).toBe(true);
  });

  it("prefers the homepage icon over the MCP site's, and falls back to nothing when both fail", async () => {
    const home = await serve((req, res) =>
      req.url === "/favicon.ico"
        ? res.end(Buffer.from([0, 0, 1, 0, 9]))
        : res.end("<html></html>"),
    );
    const site = await serve((_req, res) => res.end(PNG));
    expect(
      (
        await new Logos({ allowPrivate: true }).find(
          null,
          `${home}/`,
          `${site}/mcp`,
        )
      )?.type,
    ).toBe("image/x-icon");
    const none = await serve((_req, res) => res.writeHead(404).end());
    expect(
      await new Logos({ allowPrivate: true }).find(null, null, `${none}/mcp`),
    ).toBeNull();
  });

  it("refuses an MCP site on a private address, and a site that redirects into one", async () => {
    expect(
      await new Logos().find(null, null, "http://127.0.0.1:9/mcp"),
    ).toBeNull();
    // A public site, every page of which is sent on to a private name.
    let taken = 0;
    const target = await serve((_req, res) => {
      taken++;
      res.end(PNG);
    });
    let asked = 0;
    const site = await serve((_req, res) => {
      asked++;
      res
        .writeHead(302, {
          location: `http://inner.test:${portOf(target)}/x.png`,
        })
        .end();
    });
    const at = `http://public.test:${portOf(site)}`;
    expect(
      await publicOnly({ "inner.test": "127.0.0.1" }, () => [at]).find(
        null,
        null,
        `${at}/mcp`,
      ),
    ).toBeNull();
    expect(asked).toBeGreaterThan(0);
    expect(taken).toBe(0);
  });

  it("asks the parent site first, then the origin; handles co.uk style suffixes", () => {
    expect(siteOf("https://mcp.firecrawl.dev/v2/mcp")).toEqual([
      "https://firecrawl.dev",
      "https://mcp.firecrawl.dev",
    ]);
    expect(siteOf("https://example.com/mcp")).toEqual(["https://example.com"]);
    expect(siteOf("https://api.foo.co.uk/x")).toEqual([
      "https://foo.co.uk",
      "https://api.foo.co.uk",
    ]);
    expect(siteOf("https://foo.co.uk/x")).toEqual(["https://foo.co.uk"]);
    expect(siteOf("http://127.0.0.1:9/mcp")).toEqual(["http://127.0.0.1:9"]);
    expect(siteOf("stdio:foo")).toEqual([]);
  });

  it("the parent site's icon wins over the origin's; a parent miss falls to the origin; both miss gives nothing", async () => {
    const parent = await serve((_req, res) =>
      res.end(Buffer.from([0, 0, 1, 0, 9])),
    );
    const origin = await serve((_req, res) => res.end(PNG));
    const miss = await serve((_req, res) => res.writeHead(404).end());
    const sites = (list: string[]) => () => list;
    expect(
      (
        await new Logos({
          allowPrivate: true,
          sites: sites([parent, origin]),
        }).find(null, null, "x://s")
      )?.type,
    ).toBe("image/x-icon");
    expect(
      (
        await new Logos({
          allowPrivate: true,
          sites: sites([miss, origin]),
        }).find(null, null, "x://s")
      )?.type,
    ).toBe("image/png");
    expect(
      await new Logos({ allowPrivate: true, sites: sites([miss, miss]) }).find(
        null,
        null,
        "x://s",
      ),
    ).toBeNull();
  });
});

// A certificate made only for these tests (CN and SAN localhost, CA:FALSE); it signs nothing real.
const TEST_CERT = `-----BEGIN CERTIFICATE-----
MIIDITCCAgmgAwIBAgIUCa1FFdgHQIaHx4pNh8Irp+wVY4kwDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJbG9jYWxob3N0MCAXDTI2MTIwNjExNDExNVoYDzIxMjYx
MTEyMTE0MTE1WjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwggEiMA0GCSqGSIb3DQEB
AQUAA4IBDwAwggEKAoIBAQDXP3ECj0oj9lh7p1kmOE3VqaXvF7rX/qVMGF5bSVBU
sypKJ9GC9aJagJSjWO6D9YaNhZ/crNPz0O65g5IzoxBF1TDMO2LFT4VUkjaQv3GE
mB3peRqAxHfXE2u52ftEBX/G77PvFApMNbOcpz7+gs55YMr3fGdyGiyn2M77hngJ
ANXaNrD1uc+xdEURSWiiz5KDNXntLOuaCV8xRmYasoAFdOLqJLnEZdwUb9ufrpEX
f3Qs+fm6cG5OwYsiS+xcb+etIQaRsDNyaq+x9WZBAVG1c4UGFd3Lu9/WoLN+fgcD
PXaiqxvmVQy5ebwwcfYTTG4zI0tFz3mYA+llMwdbLUybAgMBAAGjaTBnMB0GA1Ud
DgQWBBQg9KZ2qBLv2FtVXKjC3QhCxq3pWTAfBgNVHSMEGDAWgBQg9KZ2qBLv2FtV
XKjC3QhCxq3pWTAaBgNVHREEEzARgglsb2NhbGhvc3SHBH8AAAEwCQYDVR0TBAIw
ADANBgkqhkiG9w0BAQsFAAOCAQEAHQw9poQ6XyT6DJQqiykXM3LU7f1FW46OavnY
v+rim3yF7LomQzoSTSytufhRU6kE1D7iCF9+dGe6gh0UzGgLSI2HisGkizfuJnJ2
SmTuGZw1XqAmOgSL2yz/NRxE/RV8yp0FsQCo1q8iyeSrSvQ+8MW612RH4w239zKc
A89xmCbpc5TVhr9wdnPg5KmYSRDzvuj/d3fle94m0izqsv6H9sOiJ99bj71rDCSZ
+40ubzmbVdHQMu4Y8m4theWYe1/QNv8L796uGxwrHMvbUT3vVGserfxZOYVTArQy
lmKX/agfRaTA5W4GkGZI2c25Le2X7c5yV3Qjmdaw/MW6aGQuSQ==
-----END CERTIFICATE-----`;
const TEST_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQDXP3ECj0oj9lh7
p1kmOE3VqaXvF7rX/qVMGF5bSVBUsypKJ9GC9aJagJSjWO6D9YaNhZ/crNPz0O65
g5IzoxBF1TDMO2LFT4VUkjaQv3GEmB3peRqAxHfXE2u52ftEBX/G77PvFApMNbOc
pz7+gs55YMr3fGdyGiyn2M77hngJANXaNrD1uc+xdEURSWiiz5KDNXntLOuaCV8x
RmYasoAFdOLqJLnEZdwUb9ufrpEXf3Qs+fm6cG5OwYsiS+xcb+etIQaRsDNyaq+x
9WZBAVG1c4UGFd3Lu9/WoLN+fgcDPXaiqxvmVQy5ebwwcfYTTG4zI0tFz3mYA+ll
MwdbLUybAgMBAAECggEATdJPmwPQY+Eoi4htKG7Z4UKFTkTPllEoVTNIRgvjIcRn
KUltK8KAUOVFGCvKjGYkIB2sNx47QV8MOIFTxhySARV7n5Nm+fxusa1tUfcNZUmU
IvnYda7Svy1z2M1xVV4BnRzD+s/Ni1EtH5muIlmLqgGvUDwnsG67L3IpH3I2Ctaa
urq5EQgeWk3gBWJmP1T2iELWxaKJJLR3rtDaF1aLTPsQlVaSvKudUb1gIKH/qq1e
GO7Gp5/D7soe+KEgzvwP+gg9MDsdIyO16+Y7JdlDKJD9O35P2oDWeDw0jGLdpDU6
dRRlzSynkXL7d7OmlzpnKTEerAXektDLVMirk2z0gQKBgQD9pUOrmCKFrWKqcMAU
axtt89uR1gHe742Ws9n4ULH67yFsFt2NKyvnlJaMmdCGSeE0CyqqWEi8ScagTOqi
qPIOCREiQWbOrHnXtABWalU7kEjn1d0bmIQOqU32Gnh2pp+EZybq+vbXZx77hwXO
A6wrPEjucud+EgTFaclNCHG4gQKBgQDZPu7SAU4Qn/XE1haaa7Z6XU1aDa3C0nPT
u+olwWUghYCt1JxToEW3LojNewQQd9Ud3QKTNpaHlHm5LLsalTQUXFNGdZGWtRwI
Z4jClnP68Stv845A++B7T1acLBbfNyTfZFz6gjo6Sl6h10IMpCxHnUyj2V3cUwYc
8pzra/tXGwKBgFdBT/sqtc2IrOV3LgyYH/J+Li2IElKv0+Rg8H3kvKVXOAcoAoU6
sbrTucqaa0qXBbrSkJXTEwp60rJ4Y0sblVFQuy0ulIBKgwu6J1eS8skvxHTEdHC2
0c79XQ1pY8FlZoC0v4WcWegV2GmstEl/p+2jqm8k5g/PgQascoxmeECBAoGBALtC
dwOIYm0MJQItdEBZdmqVgDaOsefMFlE9moA+6teUnC26paGj9lQHBZ7xWbiEQqzC
NBUHKcvmXOIUP5eTYtfmGVYTw5H/vRE1hXoNzB1Twxh1/XngY0iHQ+XMT07LLrps
vYSlumFCd73TWbihzxVP7p8Rn8lpu0w6iK6ZXoZfAoGAScRh4s/ZeIryPWDzS90R
zJ1LRVNMPiLdRra72V0652i0j/A2st3xl97MKBrRVkkzCwGbjA8YAKPJWQMA59CX
ZnRveFUzCuoS/ncHD+HcDYxWerQXjivh4/LFBv2XAezjWlGd4b07U0NzqmWSlJPg
J0YATkeNBEc+RXIXqZmZe5k=
-----END PRIVATE KEY-----`;

describe("a Composio toolkit's logo (Logos.fromUrl)", () => {
  const SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0h8v8z"/></svg>';

  async function secure(
    handler: (req: IncomingMessage, res: ServerResponse) => unknown,
  ) {
    const server = https.createServer(
      { key: TEST_KEY, cert: TEST_CERT },
      (req: IncomingMessage, res: ServerResponse) => {
        void handler(req, res);
      },
    ) as unknown as Server;
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    return `https://localhost:${(server.address() as AddressInfo).port}`;
  }
  const logos = () =>
    new Logos({
      allowPrivate: true,
      ca: TEST_CERT,
      resolve: async () => ["127.0.0.1"],
    });

  it("takes an SVG as it is, with the type image/svg+xml", async () => {
    const base = await secure((_req, res) => {
      res.setHeader("content-type", "image/svg+xml");
      res.end(SVG);
    });
    expect(await logos().fromUrl(`${base}/api/github`)).toEqual({
      type: "image/svg+xml",
      data: Buffer.from(SVG).toString("base64"),
    });
  });

  it("takes an SVG that starts with an xml line and a comment", async () => {
    const base = await secure((_req, res) =>
      res.end(`<?xml version="1.0"?><!-- logo -->${SVG}`),
    );
    expect((await logos().fromUrl(`${base}/a`))?.type).toBe("image/svg+xml");
  });

  it("refuses an SVG with script, a handler or an outside reference", async () => {
    for (const body of [
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/x.png"/></svg>',
    ]) {
      const base = await secure((_req, res) => res.end(body));
      expect(await logos().fromUrl(`${base}/a`)).toBeNull();
    }
  });

  it("refuses what is neither a picture nor an SVG", async () => {
    const page = await secure((_req, res) =>
      res.end("<html><svg></svg></html>"),
    );
    expect(await logos().fromUrl(`${page}/a`)).toBeNull();
    const text = await secure((_req, res) => res.end("hello"));
    expect(await logos().fromUrl(`${text}/a`)).toBeNull();
  });

  it("still refuses plain http, and an SVG too large", async () => {
    const plain = await serve((_req, res) => res.end(SVG));
    expect(await logos().fromUrl(`${plain}/a`)).toBeNull();
    const big = await secure((_req, res) =>
      res.end(SVG.replace("</svg>", `<!--${"x".repeat(300 * 1024)}--></svg>`)),
    );
    expect(await logos().fromUrl(`${big}/a`)).toBeNull();
  });

  it("does not take a redirect from https to http", async () => {
    let taken = 0;
    const plain = await serve((_req, res) => {
      taken++;
      res.end(SVG);
    });
    const hop = await secure((_req, res) =>
      res.writeHead(302, { location: `${plain}/p.svg` }).end(),
    );
    expect(await logos().fromUrl(`${hop}/a`)).toBeNull();
    expect(taken).toBe(0);
    // An https hop to https is followed: it was the http that was refused.
    const safe = await secure((_req, res) => res.end(SVG));
    const onward = await secure((_req, res) =>
      res.writeHead(302, { location: `${safe}/p.svg` }).end(),
    );
    expect((await logos().fromUrl(`${onward}/a`))?.type).toBe("image/svg+xml");
  });

  it("leaves the other ways to a picture as they were: an SVG is still not taken there, and pictureType does not know it", async () => {
    const base = await secure((_req, res) => res.end(SVG));
    expect(await logos().find(`${base}/a.svg`, null)).toBeNull();
    expect(pictureType(Buffer.from(SVG))).toBeNull();
  });
});

describe("a Composio toolkit's logo is kept in the database (Logos.fromUrl)", () => {
  const SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0h8v8z"/></svg>';

  async function secure(
    handler: (req: IncomingMessage, res: ServerResponse) => unknown,
  ) {
    const server = https.createServer(
      { key: TEST_KEY, cert: TEST_CERT },
      (req: IncomingMessage, res: ServerResponse) => {
        void handler(req, res);
      },
    ) as unknown as Server;
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    return `https://localhost:${(server.address() as AddressInfo).port}`;
  }
  function database() {
    const db = openDatabase(":memory:");
    applyMigrations(db, loadMigrations());
    return db;
  }
  const rows = (db: ReturnType<typeof database>) =>
    (db.query("SELECT COUNT(*) AS n FROM plugin_icon").get() as { n: number })
      .n;
  /** A new Logos over the same database: what a restart of the host is. */
  const boot = (db: ReturnType<typeof database>, now?: () => number) =>
    new Logos({
      allowPrivate: true,
      ca: TEST_CERT,
      resolve: async () => ["127.0.0.1"],
      store: new IconCache(db),
      ...(now === undefined ? {} : { now }),
    });

  it("asks the server once, and not again after a restart", async () => {
    let asked = 0;
    const base = await secure((_req, res) => {
      asked++;
      res.end(SVG);
    });
    const db = database();
    const first = await boot(db).fromUrl(`${base}/a`);
    expect(first?.type).toBe("image/svg+xml");
    expect(asked).toBe(1);
    const again = await boot(db).fromUrl(`${base}/a`);
    expect(again).toEqual(first);
    expect(asked).toBe(1);
  });

  it("does not keep a failed ask as no picture: not in the database, not in memory", async () => {
    let asked = 0;
    let up = false;
    const base = await secure((req, res) => {
      asked++;
      if (!up) return void req.socket.destroy();
      res.end(SVG);
    });
    const db = database();
    const logos = boot(db);
    expect(await logos.fromUrl(`${base}/a`)).toBeNull();
    expect(rows(db)).toBe(0);
    up = true;
    expect((await logos.fromUrl(`${base}/a`))?.type).toBe("image/svg+xml");
    expect(asked).toBe(2);
    expect(rows(db)).toBe(1);
  });

  it("does not keep a server error as no picture either", async () => {
    let asked = 0;
    let status = 503;
    const base = await secure((_req, res) => {
      asked++;
      if (status !== 200) return void res.writeHead(status).end();
      res.end(SVG);
    });
    const db = database();
    const logos = boot(db);
    expect(await logos.fromUrl(`${base}/a`)).toBeNull();
    expect(rows(db)).toBe(0);
    status = 200;
    expect((await logos.fromUrl(`${base}/a`))?.type).toBe("image/svg+xml");
    expect(asked).toBe(2);
  });

  it("keeps a confirmed miss for a while, across a restart, then asks again", async () => {
    let asked = 0;
    const base = await secure((_req, res) => {
      asked++;
      res.end("not a picture");
    });
    const db = database();
    let now = 1_000_000;
    expect(await boot(db, () => now).fromUrl(`${base}/a`)).toBeNull();
    expect(asked).toBe(1);
    expect(rows(db)).toBe(1);
    now += 60 * 1000;
    expect(await boot(db, () => now).fromUrl(`${base}/a`)).toBeNull();
    expect(asked).toBe(1);
    now += 2 * 60 * 60 * 1000;
    expect(await boot(db, () => now).fromUrl(`${base}/a`)).toBeNull();
    expect(asked).toBe(2);
  });

  it("checks the kept bytes again: a row that is no longer a safe picture is dropped and asked for", async () => {
    let asked = 0;
    const base = await secure((_req, res) => {
      asked++;
      res.end(SVG);
    });
    const db = database();
    await boot(db).fromUrl(`${base}/a`);
    db.query("UPDATE plugin_icon SET data = ?").run(
      Buffer.from("<svg><script>alert(1)</script></svg>"),
    );
    const got = await boot(db).fromUrl(`${base}/a`);
    expect(got).toEqual({
      type: "image/svg+xml",
      data: Buffer.from(SVG).toString("base64"),
    });
    expect(asked).toBe(2);
    expect(rows(db)).toBe(1);
  });
});
