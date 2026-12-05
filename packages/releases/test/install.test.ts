/**
 * The app's first host: downloaded beside where it goes, run once, and only then the host.
 */
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "xmas:test";
import { downloadHost } from "../src/install";

const BODY = "#!/bin/sh\necho eta-host 0.3.0\n";
const ASSET = "eta-host-windows-x64.exe";

let dir: string;
let server: Server;
let port: number;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "eta-download-"));
  let origin = "";
  server = createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", origin).pathname;
    if (pathname === "/repo/releases") {
      response.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify([
          {
            tag_name: "v0.3.0",
            assets: [ASSET, "SHA256SUMS", "eta-host.json"].map((name) => ({
              name,
              url: `${origin}/files/${name}`,
            })),
          },
        ]),
      );
      return;
    }
    if (pathname === "/files/eta-host.json") {
      response
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ version: "0.3.0", minDesktop: "0.1.0" }));
      return;
    }
    if (pathname === "/files/SHA256SUMS") {
      response
        .writeHead(200)
        .end(`${createHash("sha256").update(BODY).digest("hex")}  ${ASSET}\n`);
      return;
    }
    if (pathname === `/files/${ASSET}`) {
      response.writeHead(200).end(BODY);
      return;
    }
    response.writeHead(404).end("not found");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
  origin = `http://127.0.0.1:${String(port)}`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(dir, { recursive: true, force: true });
});

const options = (tryBuild: (file: string) => Promise<string>) => ({
  dir,
  name: "eta-host.exe",
  appVersion: "0.2.0",
  env: { ETA_RELEASES_URL: `http://127.0.0.1:${String(port)}/repo` },
  // The Windows names, wherever this runs: the asset is chosen by the release, not by this computer.
  asset: ASSET,
  onProgress: () => {},
  tryBuild,
});

describe("the app's first host", () => {
  it("is tried under a name Windows will run, then becomes the host", async () => {
    const tried: string[] = [];
    const file = await downloadHost(
      options(async (path) => {
        tried.push(path);
        return "eta-host 0.3.0 (abc)";
      }),
    );
    expect(tried[0]).toMatch(/eta-host\.\d+\.download\.exe$/);
    expect(file).toBe(join(dir, "eta-host.exe"));
    expect(await readdir(dir)).toEqual(["eta-host.exe"]);
  });

  it("leaves nothing when it does not run", async () => {
    await expect(
      downloadHost(
        options(async () => {
          throw new Error("not a program");
        }),
      ),
    ).rejects.toMatchObject({ failure: { kind: "broken" } });
    expect(await readdir(dir)).toEqual([]);
  });

  it("leaves nothing when it says another version", async () => {
    await expect(
      downloadHost(options(async () => "eta-host 9.9.9")),
    ).rejects.toMatchObject({ failure: { kind: "broken" } });
    expect(await readdir(dir)).toEqual([]);
  });
});
