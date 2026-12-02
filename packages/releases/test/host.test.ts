/**
 * A host for the desktop app: which release it may take, and a download that is either the
 * published file or nothing.
 */
import type { AddressInfo } from "node:net";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "xmas:test";
import { downloadChecked, hostAsset, hostForDesktop } from "../src/host";
import { ReleaseError, Releases } from "../src/releases";

const NAME = hostAsset("linux", "x64");
const BODY = "a host ".repeat(10_000);
const sha256 = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

interface Fake {
  /** `eta-host.json`'s minDesktop; absent for a release from before it. */
  minDesktop?: string;
  sums?: string;
  /** Send this many bytes of the file, then drop the connection. */
  cutAt?: number;
}

const closers: (() => Promise<void>)[] = [];
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "eta-releases-"));
});
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
  await rm(dir, { recursive: true, force: true });
});

/** GitHub's release API over `releases`, by version, newest last; 404 without `token` when set. */
async function fakeApi(
  releases: Record<string, Fake>,
  token?: string,
): Promise<string> {
  const cutOrigins = new Map<string, string>();
  for (const [version, release] of Object.entries(releases)) {
    if (release.cutAt === undefined) continue;
    const cutAt = release.cutAt;
    const raw = createNetServer((socket) => {
      socket.once("data", () => {
        socket.end(
          `HTTP/1.1 200 OK\r\nContent-Length: ${String(BODY.length)}\r\nConnection: close\r\n\r\n${BODY.slice(0, cutAt)}`,
        );
      });
    });
    await new Promise<void>((resolve) => raw.listen(0, "127.0.0.1", resolve));
    closers.push(
      () => new Promise<void>((resolve) => raw.close(() => resolve())),
    );
    const { port } = raw.address() as AddressInfo;
    cutOrigins.set(version, `http://127.0.0.1:${String(port)}`);
  }

  let origin = "";
  const server = createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", origin).pathname;
    if (
      token !== undefined &&
      request.headers.authorization !== `Bearer ${token}`
    ) {
      response.writeHead(404).end("not found");
      return;
    }
    const describe = (version: string) => ({
      tag_name: `v${version}`,
      assets: [
        NAME,
        "SHA256SUMS",
        ...(releases[version]?.minDesktop === undefined
          ? []
          : ["eta-host.json"]),
      ].map((name) => ({
        name,
        url: `${name === NAME && cutOrigins.has(version) ? cutOrigins.get(version)! : origin}/files/${version}/${name}`,
      })),
    });
    if (pathname === "/repo/releases") {
      response.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify(
          [
            {
              tag_name: "desktop-v9.0.0",
              assets: [] as { name: string; url: string }[],
            },
          ].concat(Object.keys(releases).reverse().map(describe)),
        ),
      );
      return;
    }
    const [, , version, name] = pathname.split("/");
    const release = version === undefined ? undefined : releases[version];
    if (release === undefined) {
      response.writeHead(404).end("no");
      return;
    }
    if (name === "eta-host.json") {
      response
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ version, minDesktop: release.minDesktop }));
      return;
    }
    if (name === "SHA256SUMS") {
      response.writeHead(200).end(release.sums ?? `${sha256(BODY)}  ${NAME}\n`);
      return;
    }
    response.writeHead(200).end(BODY);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  origin = `http://127.0.0.1:${String(port)}`;
  closers.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return `${origin}/repo`;
}

const releasesOf = (upstream: string) =>
  new Releases({ upstream, token: () => Promise.resolve({}) });

const caught = async (promise: Promise<unknown>): Promise<ReleaseError> => {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ReleaseError);
  return error as ReleaseError;
};

describe("the host an app may take", () => {
  it("is the newest whose page works in this app", async () => {
    const releases = releasesOf(
      await fakeApi({
        "0.3.0": { minDesktop: "0.1.0" },
        "0.4.0": { minDesktop: "0.1.0" },
        "0.5.0": { minDesktop: "0.2.0" },
      }),
    );
    expect((await hostForDesktop(releases, "0.1.5", NAME)).version).toBe(
      "0.4.0",
    );
    expect((await hostForDesktop(releases, "0.2.0", NAME)).version).toBe(
      "0.5.0",
    );
  });

  it("is never one from before releases said", async () => {
    const releases = releasesOf(
      await fakeApi({ "0.2.0": {}, "0.3.0": { minDesktop: "0.3.0" } }),
    );
    const error = await caught(hostForDesktop(releases, "0.2.0", NAME));
    expect(error.kind).toBe("none");
    expect(error.message).toContain("0.3.0 needs the app 0.3.0");
  });
});

describe("a download", () => {
  it("is the published file, with its progress", async () => {
    const releases = releasesOf(
      await fakeApi({ "0.3.0": { minDesktop: "0.1.0" } }),
    );
    const file = await hostForDesktop(releases, "0.1.0", NAME);
    const seen: number[] = [];
    const path = join(dir, "eta-host");
    await downloadChecked(releases, file, path, (received, total) => {
      expect(total).toBe(BODY.length);
      seen.push(received);
    });
    expect(await readFile(path, "utf8")).toBe(BODY);
    expect(seen.at(-1)).toBe(BODY.length);
  });

  it("leaves nothing when it is not what was published", async () => {
    const releases = releasesOf(
      await fakeApi({
        "0.3.0": { minDesktop: "0.1.0", sums: `${"0".repeat(64)}  ${NAME}\n` },
      }),
    );
    const file = await hostForDesktop(releases, "0.1.0", NAME);
    const path = join(dir, "eta-host");
    expect((await caught(downloadChecked(releases, file, path))).kind).toBe(
      "checksum",
    );
    expect(existsSync(path)).toBe(false);
  });

  it("leaves nothing when it stops partway", async () => {
    const releases = releasesOf(
      await fakeApi({ "0.3.0": { minDesktop: "0.1.0", cutAt: 1000 } }),
    );
    const file = await hostForDesktop(releases, "0.1.0", NAME);
    const path = join(dir, "eta-host");
    expect((await caught(downloadChecked(releases, file, path))).kind).toBe(
      "interrupted",
    );
    expect(await readdir(dir)).toEqual([]);
  });
});

describe("a failure", () => {
  it("says nothing answered", async () => {
    const server = createServer((_request, response) =>
      response.writeHead(200).end(""),
    );
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as AddressInfo;
    const upstream = `http://127.0.0.1:${String(port)}/repo`;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const error = await caught(hostForDesktop(releasesOf(upstream), "0.1.0"));
    expect(error.kind).toBe("offline");
  });

  it("says there was no token to ask a private repository with", async () => {
    const upstream = await fakeApi(
      { "0.3.0": { minDesktop: "0.1.0" } },
      "secret",
    );
    const error = await caught(hostForDesktop(releasesOf(upstream), "0.1.0"));
    expect(error.kind).toBe("refused");
  });
});
