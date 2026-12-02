/** Probes against real hosts: one open on loopback, one behind the token gate. */
import { describe, expect, it } from "xmas:test";
import { checkAddress, probeToken, probeUp } from "../../src/connection/probe";
import { baseUrl, closedPort, testHost } from "../support/host";
import { startTestServer } from "../support/http-server";

const TOKEN = "tok-0123456789abcdef";
const TIMEOUT = 1_500;

/** A loopback server that accepts connections and never answers. */
async function silentServer(): Promise<{
  url: string;
  stop: () => Promise<void>;
}> {
  const server = await startTestServer(
    () => new Promise<Response>(() => undefined),
  );
  return {
    url: `http://127.0.0.1:${server.port}`,
    stop: () => server.stop(true),
  };
}

/** A loopback server that answers every path with one status and body. */
async function fixedServer(
  status: number,
  body: string,
): Promise<{ url: string; stop: () => Promise<void> }> {
  const server = await startTestServer(() => new Response(body, { status }));
  return {
    url: `http://127.0.0.1:${server.port}`,
    stop: () => server.stop(true),
  };
}

describe("probeUp", () => {
  it("is true for a live host, gated or not", async () => {
    expect(await probeUp(baseUrl(await testHost()), TIMEOUT)).toBe(true);
    expect(
      await probeUp(baseUrl(await testHost({ token: TOKEN })), TIMEOUT),
    ).toBe(true);
  });

  it("is false for a 200 that does not say ok, and for an ok that is not 200", async () => {
    const wrongBody = await fixedServer(200, "hello");
    const wrongStatus = await fixedServer(503, "ok");
    try {
      expect(await probeUp(wrongBody.url, TIMEOUT)).toBe(false);
      expect(await probeUp(wrongStatus.url, TIMEOUT)).toBe(false);
    } finally {
      await wrongBody.stop();
      await wrongStatus.stop();
    }
  });

  it("gives up after its timeout on a server that never answers", async () => {
    const silent = await silentServer();
    try {
      const started = Date.now();
      expect(await probeUp(silent.url, 200)).toBe(false);
      expect(Date.now() - started).toBeLessThan(3_000);
    } finally {
      await silent.stop();
    }
  });
});

describe("probeToken", () => {
  it("is unreachable where nothing listens or nothing answers in time", async () => {
    expect(
      await probeToken(
        `http://127.0.0.1:${await closedPort()}`,
        undefined,
        TIMEOUT,
      ),
    ).toBe("unreachable");
    const silent = await silentServer();
    try {
      expect(await probeToken(silent.url, undefined, 200)).toBe("unreachable");
    } finally {
      await silent.stop();
    }
  });

  it("passes on any status other than 401", async () => {
    for (const status of [200, 403, 404, 500]) {
      const server = await fixedServer(status, "x");
      try {
        expect(await probeToken(server.url, undefined, TIMEOUT)).toBe("pass");
      } finally {
        await server.stop();
      }
    }
  });
});

describe("checkAddress", () => {
  it("is invalid for what is not an address", async () => {
    expect(await checkAddress("ftp://h", undefined, TIMEOUT)).toEqual({
      result: "invalid",
    });
  });

  it("is ok for an open host, with the normalised address", async () => {
    const host = await testHost();
    expect(
      await checkAddress(`ws://127.0.0.1:${host.port}/ws `, undefined, TIMEOUT),
    ).toEqual({ result: "ok", url: baseUrl(host) });
  });

  it("asks for a token, refuses a wrong one and takes the right one", async () => {
    const host = await testHost({ token: TOKEN });
    const url = baseUrl(host);
    expect(
      await checkAddress(`127.0.0.1:${host.port}`, undefined, TIMEOUT),
    ).toEqual({
      result: "needs-token",
      url,
    });
    expect(await checkAddress(url, "wrong-token-000000", TIMEOUT)).toEqual({
      result: "bad-token",
      url,
    });
    expect(await checkAddress(url, TOKEN, TIMEOUT)).toEqual({
      result: "ok",
      url,
    });
  });

  it("is unreachable where nothing listens", async () => {
    const url = `http://127.0.0.1:${await closedPort()}`;
    expect(await checkAddress(`${url}/`, undefined, TIMEOUT)).toEqual({
      result: "unreachable",
      url,
    });
  });
});
