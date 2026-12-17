import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
/**
 * Plugin logos: found by the host, from a public address only, as a picture and nothing else.
 * Local fake servers answer; no real site is asked.
 */
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { loadPlugin } from "@eta/daemon";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { IconCache } from "../src/plugins/icon-cache";
import {
  isPrivateAddress,
  Logos,
  pictureType,
  readOwnLogo,
  siteOf,
} from "../src/plugins/logo";
import { pluginsPlugin } from "../src/plugins/plugin";

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3,
]);
const servers: http.Server[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections?.();
    server.close();
  }
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true });
});

async function serve(handler: http.RequestListener) {
  const server = http.createServer(handler);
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
    const seen: http.IncomingHttpHeaders[] = [];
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

// A certificate made only for these tests (CN and SAN localhost); it signs nothing real.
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

describe("a Composio toolkit's logo (Logos.fromUrl)", () => {
  const SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0h8v8z"/></svg>';

  async function secure(handler: http.RequestListener) {
    const server = https.createServer(
      { key: TEST_KEY, cert: TEST_CERT },
      handler,
    );
    servers.push(server as unknown as http.Server);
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

describe("the loader keeps a foreign manifest's logo and homepage, and readOwnLogo validates local files", () => {
  const OWN_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>';
  async function ownTemp(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "eta-logo-"));
    dirs.push(dir);
    return dir;
  }
  async function put(
    root: string,
    path: string,
    content: string | Buffer,
  ): Promise<void> {
    const file = join(root, path);
    await mkdir(join(file, ".."), { recursive: true });
    await writeFile(file, content);
  }

  it.each([".cursor-plugin", ".claude-plugin"])(
    "keeps logo and homepage from %s/plugin.json",
    async (layout) => {
      const root = await ownTemp();
      await put(
        root,
        `${layout}/plugin.json`,
        JSON.stringify({
          name: "demo",
          logo: "assets/logo.svg",
          homepage: "https://neon.tech/docs",
        }),
      );
      await put(root, "assets/logo.svg", OWN_SVG);
      const loaded = await loadPlugin(root);
      expect(loaded.manifest.logo).toBe("assets/logo.svg");
      expect(loaded.manifest.homepage).toBe("https://neon.tech/docs");
      expect(loaded.reports.join("\n")).not.toMatch(/logo/);
    },
  );

  it("reads svg and png inside the plugin, with a fixed type", async () => {
    const root = await ownTemp();
    await put(root, "assets/logo.svg", OWN_SVG);
    await put(root, "assets/logo.png", PNG);
    expect((await readOwnLogo(root, "assets/logo.svg"))?.type).toBe(
      "image/svg+xml",
    );
    expect(await readOwnLogo(root, "./assets/logo.png")).toEqual({
      type: "image/png",
      data: PNG.toString("base64"),
    });
  });

  it("refuses .. and absolute paths", async () => {
    const root = await ownTemp();
    const outside = await ownTemp();
    await put(outside, "secret.png", PNG);
    await put(root, "ok.png", PNG);
    expect(
      await readOwnLogo(
        join(root, "ok.png", ".."),
        `../${join(outside, "secret.png").split(/[\\/]/).slice(-2).join("/")}`,
      ),
    ).toBeNull();
    expect(await readOwnLogo(root, "../secret.png")).toBeNull();
    expect(await readOwnLogo(root, join(outside, "secret.png"))).toBeNull();
  });

  it("refuses directory and file symlinks that leave the plugin", async () => {
    const root = await ownTemp();
    const outside = await ownTemp();
    await put(outside, "secret.png", PNG);
    await symlink(outside, join(root, "assets"), "junction");
    expect(await readOwnLogo(root, "assets/secret.png")).toBeNull();
    try {
      await symlink(
        join(outside, "secret.png"),
        join(root, "logo.png"),
        "file",
      );
      expect(await readOwnLogo(root, "logo.png")).toBeNull();
    } catch {
      // no right to make a file link here
    }
  });

  it("refuses oversize files, unsupported types, mismatched content, and unsafe SVGs", async () => {
    const root = await ownTemp();
    await put(root, "big.png", Buffer.concat([PNG, Buffer.alloc(300 * 1024)]));
    await put(root, "logo.gif", Buffer.from("GIF89a"));
    await put(root, "fake.png", "<html>not a picture</html>");
    await put(
      root,
      "a.svg",
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    await put(
      root,
      "b.svg",
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>',
    );
    await put(
      root,
      "c.svg",
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="http://evil.example/x.png"/></svg>',
    );
    await put(root, "d.svg", "<div>not svg</div>");
    for (const name of [
      "big.png",
      "logo.gif",
      "fake.png",
      "missing.png",
      "a.svg",
      "b.svg",
      "c.svg",
      "d.svg",
    ])
      expect(await readOwnLogo(root, name)).toBeNull();
  });
});

describe("a market entry's own logo from its repository", () => {
  const REPO = "https://github.com/cursor/plugins.git";
  const OWN_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>';

  async function raw(files: Record<string, string | Buffer>, delay = 0) {
    const seen: string[] = [];
    const state: { now: number; peak: number; fail: number | "hang" | null } = {
      now: 0,
      peak: 0,
      fail: null,
    };
    const server = http.createServer((req, res) => {
      seen.push(String(req.url));
      state.now++;
      state.peak = Math.max(state.peak, state.now);
      setTimeout(() => {
        state.now--;
        if (state.fail === "hang")
          return void setTimeout(() => req.socket.destroy(), 1000);
        if (state.fail !== null) return void res.writeHead(state.fail).end();
        const prefix = "/cursor/plugins/main/";
        const file = req.url?.startsWith(prefix)
          ? files[req.url.slice(prefix.length)]
          : undefined;
        if (file === undefined) res.writeHead(404).end();
        else res.end(file);
      }, delay);
    });
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const clock = { at: 1_000_000 };
    const logos = new Logos({
      allowPrivate: true,
      rawBase: base,
      now: () => clock.at,
      timeoutMs: 300,
    });
    return { base, seen, state, clock, logos };
  }

  it("reads relative logo from .cursor-plugin or falls back to .claude-plugin", async () => {
    const { logos, seen } = await raw({
      "third_party/google-drive/.cursor-plugin/plugin.json": JSON.stringify({
        name: "google-drive",
        logo: "assets/logo.svg",
      }),
      "third_party/google-drive/assets/logo.svg": OWN_SVG,
      "p/.claude-plugin/plugin.json": JSON.stringify({ logo: "./icon.png" }),
      "p/icon.png": PNG,
    });
    const logo = await logos.fromRepo(REPO, "main", "third_party/google-drive");
    expect(logo?.type).toBe("image/svg+xml");
    expect(Buffer.from(logo!.data, "base64").toString()).toBe(OWN_SVG);
    expect(seen).toEqual([
      "/cursor/plugins/main/third_party/google-drive/.cursor-plugin/plugin.json",
      "/cursor/plugins/main/third_party/google-drive/assets/logo.svg",
    ]);
    expect((await logos.fromRepo(REPO, "main", "p"))?.type).toBe("image/png");
  });

  it("returns null without manifest or logo, and refuses oversize, unsafe, escaping, or private URLs", async () => {
    const { base, logos, seen } = await raw({
      "a/.cursor-plugin/plugin.json": JSON.stringify({ name: "a" }),
      "big/.cursor-plugin/plugin.json": JSON.stringify({ logo: "big.png" }),
      "big/big.png": Buffer.concat([PNG, Buffer.alloc(300 * 1024)]),
      "evil/.cursor-plugin/plugin.json": JSON.stringify({ logo: "x.svg" }),
      "evil/x.svg":
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      "up/.cursor-plugin/plugin.json": JSON.stringify({
        logo: "../big/big.png",
      }),
      "abs/.cursor-plugin/plugin.json": JSON.stringify({
        logo: "http://127.0.0.1/x.png",
      }),
      "p/.cursor-plugin/plugin.json": JSON.stringify({ logo: "l.png" }),
      "p/l.png": PNG,
    });
    for (const path of ["a", "none", "big", "evil", "up", "abs"])
      expect(await logos.fromRepo(REPO, "main", path)).toBeNull();
    expect(
      seen.some((one) => one.includes("..") || one.includes("127.0.0.1")),
    ).toBe(false);
    expect(
      await new Logos({ rawBase: base }).fromRepo(REPO, "main", "p"),
    ).toBeNull();
    for (const repo of [
      "https://gitlab.com/a/b.git",
      "ssh://git@github.com/a/b.git",
      "http://github.com/a/b",
    ])
      expect(await logos.fromRepo(repo, "main", "p")).toBeNull();
    expect(await logos.fromRepo(REPO, "../x", "p")).toBeNull();
  });

  it("caches hits and misses in memory and limits concurrent lookups to four", async () => {
    const files: Record<string, string | Buffer> = {};
    for (let i = 0; i < 12; i++) {
      files[`p${i}/.cursor-plugin/plugin.json`] = JSON.stringify({
        logo: "l.png",
      });
      files[`p${i}/l.png`] = PNG;
    }
    const { logos, seen, state } = await raw(files, 30);
    const all = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        logos.fromRepo(REPO, "main", `p${i}`),
      ),
    );
    expect(all.every((one) => one?.type === "image/png")).toBe(true);
    expect(state.peak).toBe(4);
    const before = seen.length;
    await logos.fromRepo(REPO, "main", "p0");
    expect(seen.length).toBe(before);
    await logos.fromRepo(REPO, "main", "q");
    const afterMiss = seen.length;
    await logos.fromRepo(REPO, "main", "q");
    expect(seen.length).toBe(afterMiss);
  });

  it("retries 5xx/hang/429 failures after short backoff, keeps 404 miss for an hour, and never overwrites stale hits", async () => {
    const files = {
      "p/.cursor-plugin/plugin.json": JSON.stringify({ logo: "l.png" }),
      "p/l.png": PNG,
    };
    for (const fail of [500, 503, 429, "hang"] as const) {
      const { logos, state, clock } = await raw(files);
      state.fail = fail;
      expect(await logos.fromRepo(REPO, "main", "p")).toBeNull();
      state.fail = null;
      clock.at += 30_000;
      expect(await logos.fromRepo(REPO, "main", "p")).toBeNull();
      let found = null as Awaited<ReturnType<typeof logos.fromRepo>>;
      for (let tries = 0; tries < 3 && !found; tries++) {
        clock.at += 2 * 60 * 1000 + 1000;
        found = await logos.fromRepo(REPO, "main", "p");
      }
      expect(found?.type, String(fail)).toBe("image/png");
    }

    const { logos, state, clock, seen } = await raw(files);
    expect(await logos.fromRepo(REPO, "main", "none")).toBeNull();
    const asked = seen.length;
    clock.at += 10 * 60 * 1000;
    expect(await logos.fromRepo(REPO, "main", "none")).toBeNull();
    expect(seen.length).toBe(asked);

    const first = await logos.fromRepo(REPO, "main", "p");
    expect(first?.type).toBe("image/png");
    clock.at += 25 * 60 * 60 * 1000;
    state.fail = 500;
    expect((await logos.fromRepo(REPO, "main", "p"))?.data).toBe(first!.data);
  });
});

describe("icon size fitting and compression before storing", () => {
  const MAX_ICON_BYTES = 16 * 1024;
  const REPO = "https://github.com/cursor/plugins.git";
  const OWN_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>';
  let sharedDb: ReturnType<typeof openDatabase>;

  beforeAll(() => {
    sharedDb = openDatabase(":memory:");
    applyMigrations(sharedDb, loadMigrations());
  });
  afterAll(() => {
    sharedDb?.close();
  });

  function ico(entries: [number, number][]): Buffer {
    const head = Buffer.alloc(6 + 16 * entries.length);
    head.writeUInt16LE(1, 2);
    head.writeUInt16LE(entries.length, 4);
    let offset = head.length;
    const payloads = entries.map(([side, size], index) => {
      const at = 6 + 16 * index;
      head[at] = side === 256 ? 0 : side;
      head[at + 1] = side === 256 ? 0 : side;
      head.writeUInt16LE(1, at + 4);
      head.writeUInt16LE(32, at + 6);
      head.writeUInt32LE(size, at + 8);
      head.writeUInt32LE(offset, at + 12);
      offset += size;
      return Buffer.alloc(size, side);
    });
    return Buffer.concat([head, ...payloads]);
  }
  function pictures(bytes: Buffer): [number, Buffer][] {
    const count = bytes.readUInt16LE(4);
    return Array.from({ length: count }, (_, index) => {
      const at = 6 + 16 * index;
      const size = bytes.readUInt32LE(at + 8);
      const offset = bytes.readUInt32LE(at + 12);
      return [bytes[at] || 256, bytes.subarray(offset, offset + size)];
    });
  }

  const CRC = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (bytes: Uint8Array): number => {
    let c = 0xffffffff;
    for (const byte of bytes) c = CRC[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  function chunk(type: string, data: Uint8Array): Buffer {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    Buffer.from(data).copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  }
  function noisePng(size: number): Buffer {
    let seed = 7;
    const rows = Array.from({ length: size }, () => {
      const row = Buffer.alloc(1 + size * 3);
      for (let i = 1; i < row.length; i++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        row[i] = (seed >> 16) & 0xff;
      }
      return row;
    });
    const header = Buffer.alloc(13);
    header.writeUInt32BE(size, 0);
    header.writeUInt32BE(size, 4);
    header[8] = 8;
    header[9] = 2;
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(Buffer.concat(rows))),
      chunk("IEND", Buffer.alloc(0)),
    ]);
  }

  async function bootFiles(files: Record<string, string | Buffer>) {
    sharedDb.exec("DELETE FROM plugin_icon");
    const asked: string[] = [];
    const base = await serve((req, res) => {
      asked.push(String(req.url));
      const file = files[String(req.url)];
      if (file === undefined) res.writeHead(404).end();
      else res.end(file);
    });
    const store = new IconCache(sharedDb);
    const warnings: string[] = [];
    const logos = new Logos({
      allowPrivate: true,
      rawBase: base,
      timeoutMs: 3000,
      store,
      warn: (message) => warnings.push(message),
    });
    return { base, store, logos, warnings, asked };
  }
  const ask = (path: string, homepage: string | null = null) => ({
    repo: REPO,
    ref: "main",
    path,
    homepage,
  });
  const byteLength = (logo: { data: string } | null | undefined) =>
    Buffer.from(logo!.data, "base64").length;
  const repoFile = (name: string, logo: string, bytes: string | Buffer) => ({
    [`/cursor/plugins/main/${name}/.cursor-plugin/plugin.json`]: JSON.stringify(
      { logo },
    ),
    [`/cursor/plugins/main/${name}/${logo}`]: bytes,
  });

  it("cuts an oversize .ico down to the largest fitting frames, and keeps small or unshrinkable .ico with a warning", async () => {
    const big = ico([
      [64, 17000],
      [48, 9000],
      [32, 4000],
      [24, 2500],
      [16, 1000],
    ]);
    const { base, logos, warnings, asked } = await bootFiles({
      "/favicon.ico": big,
    });
    const logo = await logos.forEntry(REPO, "main", "none", `${base}/`);
    expect(logo?.type).toBe("image/x-icon");
    expect(asked.some((url) => url.endsWith("/plugin.json"))).toBe(true);
    const kept = Buffer.from(logo!.data, "base64");
    expect(kept.length).toBeLessThanOrEqual(MAX_ICON_BYTES);
    const sides = pictures(kept).map(([side]) => side);
    expect(sides).toContain(48);
    expect(sides).toContain(32);
    expect(sides).not.toContain(64);
    for (const [side, payload] of pictures(kept))
      expect(payload.equals(pictures(big).find(([s]) => s === side)![1])).toBe(
        true,
      );
    expect(warnings).toEqual([]);

    const small = ico([
      [32, 4000],
      [16, 1000],
    ]);
    const smallBoot = await bootFiles({ "/favicon.ico": small });
    const smallLogo = await smallBoot.logos.forEntry(
      REPO,
      "main",
      "none",
      `${smallBoot.base}/`,
    );
    expect(Buffer.from(smallLogo!.data, "base64").equals(small)).toBe(true);

    const huge = ico([[120, MAX_ICON_BYTES + 4000]]);
    const hugeBoot = await bootFiles({ "/favicon.ico": huge });
    const hugeLogo = await hugeBoot.logos.forEntry(
      REPO,
      "main",
      "none",
      `${hugeBoot.base}/`,
    );
    expect(Buffer.from(hugeLogo!.data, "base64").equals(huge)).toBe(true);
    expect(hugeBoot.warnings[0]).toContain("kept as it was");
  });

  it("shrinks oversize PNG and JPEG, leaves small PNG and SVG untouched, keeps corrupt oversize PNG, and shrinks homepage favicon", async () => {
    const big = noisePng(192);
    expect(big.length).toBeGreaterThan(MAX_ICON_BYTES);
    const a = await bootFiles(repoFile("a", "logo.png", big));
    const shrunkPng = await a.logos.fromRepo(REPO, "main", "a");
    expect(shrunkPng?.type).toBe("image/png");
    expect(byteLength(shrunkPng)).toBeLessThanOrEqual(MAX_ICON_BYTES);
    expect(a.store.peek(REPO, "main", "a")?.bytes?.byteLength).toBe(
      byteLength(shrunkPng),
    );
    expect(new Logos({ store: a.store }).cached([ask("a")])[0]?.status).toBe(
      "hit",
    );

    const jpeg = Buffer.from(
      await new Bun.Image(noisePng(192)).jpeg({ quality: 95 }).buffer(),
    );
    const b = await bootFiles(repoFile("b", "logo.jpg", jpeg));
    const shrunkJpg = await b.logos.fromRepo(REPO, "main", "b");
    expect(shrunkJpg?.type).toBe("image/jpeg");
    expect(byteLength(shrunkJpg)).toBeLessThanOrEqual(MAX_ICON_BYTES);

    const small = noisePng(8);
    const c = await bootFiles({
      ...repoFile("c", "logo.png", small),
      ...repoFile("d", "logo.svg", OWN_SVG),
    });
    expect(
      Buffer.from(
        (await c.logos.fromRepo(REPO, "main", "c"))!.data,
        "base64",
      ).equals(small),
    ).toBe(true);
    expect(
      Buffer.from(
        (await c.logos.fromRepo(REPO, "main", "d"))!.data,
        "base64",
      ).toString(),
    ).toBe(OWN_SVG);
    expect(c.warnings).toEqual([]);

    const broken = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(MAX_ICON_BYTES + 4096, 1),
    ]);
    const e = await bootFiles(repoFile("e", "logo.png", broken));
    expect(
      Buffer.from(
        (await e.logos.fromRepo(REPO, "main", "e"))!.data,
        "base64",
      ).equals(broken),
    ).toBe(true);
    expect(e.warnings[0]).toContain("kept as it was");

    const home = await bootFiles({ "/favicon.ico": big });
    const homepage = `${home.base}/`;
    const homeLogo = await home.logos.forEntry(REPO, "main", "none", homepage);
    expect(homeLogo?.type).toBe("image/png");
    expect(byteLength(homeLogo)).toBeLessThanOrEqual(MAX_ICON_BYTES);
    expect(
      home.store.peek(REPO, "main", `#site:${homepage}`)?.bytes?.byteLength,
    ).toBeLessThanOrEqual(MAX_ICON_BYTES);
  });
});

describe("plugins.logo RPC homepage argument handling", () => {
  it("accepts null, string, or omitted homepage and rejects non-string values", async () => {
    const db = openDatabase(":memory:");
    applyMigrations(db, loadMigrations());
    const store = new IconCache(db);
    const later = Date.now() + 3_600_000;
    const REPO = "https://github.com/cursor/plugins";
    store.put(
      REPO,
      "abc",
      "plugins/teaching",
      { mime: "image/png", bytes: PNG },
      later,
      Date.now(),
    );
    store.put(REPO, "abc", "p", null, later, Date.now());
    store.put(
      REPO,
      "abc",
      "#site:https://a.test/",
      { mime: "image/png", bytes: PNG },
      later,
      Date.now(),
    );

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
        icons: store,
      },
      () => {},
    ).apply({
      wire,
      sessions: {},
      effect: (run: () => unknown) => run(),
    } as never);
    const run = (args: Record<string, unknown>) =>
      handlers.get("plugins.logo")!({
        target: "plugins",
        action: "logo",
        args,
      });

    await expect(
      run({
        repo: REPO,
        ref: "abc",
        path: "plugins/teaching",
        homepage: null,
      }),
    ).resolves.toEqual({
      result: { type: "image/png", data: PNG.toString("base64") },
    });
    await expect(
      run({
        repo: REPO,
        ref: "abc",
        path: "p",
        homepage: "https://a.test/",
      }),
    ).resolves.toEqual({
      result: { type: "image/png", data: PNG.toString("base64") },
    });
    await expect(
      run({ repo: "https://gitlab.com/a/b", path: "p" }),
    ).resolves.toEqual({ result: null });
    await expect(
      Promise.resolve().then(() => run({ repo: REPO, path: "p", homepage: 3 })),
    ).rejects.toThrow("homepage must be a string");
    db.close();
  });
});
