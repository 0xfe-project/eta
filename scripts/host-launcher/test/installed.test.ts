import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterEach, beforeEach, describe, expect, it } from "xmas:test";
import { recordedHost } from "../installed";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "eta-installed-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("a host already serving the data directory, before there is a host file", () => {
  it("is opened when its record names a live process that answers", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200).end("ok");
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const closeServer = async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    };
    const { port } = server.address() as AddressInfo;
    const data = join(dir, ".eta");
    await mkdir(data, { recursive: true });
    await writeFile(
      join(data, "running-host.json"),
      JSON.stringify({
        pid: process.pid,
        hostname: "127.0.0.1",
        port,
        tokenFile: null,
      }),
    );
    try {
      expect(await recordedHost(data)).toEqual({
        address: `http://127.0.0.1:${String(port)}`,
        token: "",
      });
    } finally {
      await closeServer();
    }
    expect(await recordedHost(data)).toBeUndefined();
  });

  it("is nothing without a record, or with a dead one", async () => {
    const data = join(dir, ".eta");
    expect(await recordedHost(data)).toBeUndefined();
    await mkdir(data, { recursive: true });
    await writeFile(
      join(data, "running-host.json"),
      JSON.stringify({
        pid: 2 ** 22 + 7,
        hostname: "127.0.0.1",
        port: 1,
        tokenFile: null,
      }),
    );
    expect(await recordedHost(data)).toBeUndefined();
  });
});
