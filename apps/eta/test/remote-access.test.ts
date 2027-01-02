/**
 * Remote access, host identity probe (`/.well-known/eta/host`), smart multi-route discovery,
 * `machines.setTailscaleServe`, persistence across restarts, and the Token Gate security invariant.
 */
import type { LanFirewallState, MachineResults } from "@eta/client-contracts";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { hostname } from "node:os";
import { describe, expect, it } from "vitest";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import {
  readTailscaleServePreference,
  RemoteAccess,
  TAILSCALE_SERVE_SETTING_KEY,
} from "../src/machines/remote-access";
import { MachineStore } from "../src/machines/store";
import { Tailscale } from "../src/machines/tailscale";
import { SettingStore } from "../src/settings/store";
import { connect } from "./support/client";
import { tempDir, testHost } from "./support/host";
import { world } from "./support/world";

interface FakeTailscaleOptions {
  running?: boolean;
  dnsName?: string;
  httpsCapable?: boolean;
  addresses?: string[];
  serveStatus?: unknown;
  failServeWith?: Error;
  /** `serve --bg` writes the route, then fails (a timeout after tailscaled took the config). */
  failServeAfterApplyWith?: Error;
  failDisableWith?: Error;
  /** Called with every command before it runs. */
  onRun?: (args: readonly string[]) => void | Promise<void>;
}

/** A failed `tailscale` command, as the runner reports one. */
const failure = (stderr: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error("tailscale failed"), {
    exitCode: 1,
    stderr,
    ...extra,
  });

/** A request as Tailscale Serve passes it on: loopback, with the MagicDNS name as its `Host`. */
const viaServe = async (port: number) =>
  (
    await fetch(`http://127.0.0.1:${port}/version`, {
      headers: { host: "box.tail1234.ts.net" },
    })
  ).status;

/** A scripted `tailscale` CLI that tracks every command it runs. */
function fakeTailscale(options: FakeTailscaleOptions = {}) {
  const calls: string[][] = [];
  let serveStatus: unknown = options.serveStatus ?? {};
  const failDisableOn = new Set<string>();
  const webOf = (status: unknown): Record<string, unknown> =>
    typeof status === "object" &&
    status !== null &&
    typeof (status as { Web?: unknown }).Web === "object"
      ? ((status as { Web: Record<string, unknown> }).Web ?? {})
      : {};
  const running = options.running ?? true;
  const dnsName = options.dnsName ?? "box.tail1234.ts.net.";
  const httpsCapable = options.httpsCapable ?? true;
  const addresses = options.addresses ?? ["100.64.0.10"];

  const statusPayload = {
    BackendState: running ? "Running" : "Stopped",
    Self: {
      ID: "nSELF",
      HostName: "box",
      DNSName: dnsName,
      TailscaleIPs: addresses,
      OS: "darwin",
      Online: running,
      UserID: 1,
      CapMap: httpsCapable ? { https: [] } : {},
    },
    Peer: {},
    User: { 1: { LoginName: "me@example.com" } },
  };

  const tailscale = new Tailscale({
    run: async (args) => {
      calls.push([...args]);
      await options.onRun?.(args);
      if (args[0] === "status") return JSON.stringify(statusPayload);
      if (args[0] === "serve" && args[1] === "status") {
        return JSON.stringify(serveStatus);
      }
      if (args[0] === "serve" && args.includes("off")) {
        const httpsArg = args.find((arg) => arg.startsWith("--https="));
        const servePort = httpsArg ? httpsArg.slice("--https=".length) : "443";
        if (failDisableOn.has(servePort)) throw failure("permission denied");
        if (options.failDisableWith !== undefined)
          throw options.failDisableWith;
        const web = { ...webOf(serveStatus) };
        delete web[`${dnsName.replace(/\.$/, "")}:${servePort}`];
        serveStatus = Object.keys(web).length === 0 ? {} : { Web: web };
        return "";
      }
      if (args[0] === "serve" && args.includes("--bg")) {
        if (options.failServeWith !== undefined) throw options.failServeWith;
        const httpsArg = args.find((arg) => arg.startsWith("--https="));
        const servePort = httpsArg ? httpsArg.slice("--https=".length) : "443";
        const target = args.at(-1) ?? "http://127.0.0.1:8787";
        const hostKey = `${dnsName.replace(/\.$/, "")}:${servePort}`;
        serveStatus = {
          Web: {
            ...webOf(serveStatus),
            [hostKey]: {
              Handlers: {
                "/": { Proxy: target },
              },
            },
          },
        };
        if (options.failServeAfterApplyWith !== undefined)
          throw options.failServeAfterApplyWith;
        return "";
      }
      if (args[0] === "ip") return `${addresses[0] ?? ""}\n`;
      throw new Error(`unexpected tailscale ${args.join(" ")}`);
    },
  });

  return {
    tailscale,
    calls,
    setServeStatus(next: unknown) {
      serveStatus = next;
    },
    /** The HTTPS ports whose `serve … off` fails from now on. */
    failDisableOn(ports: readonly number[]) {
      failDisableOn.clear();
      for (const port of ports) failDisableOn.add(String(port));
    },
    /** The HTTPS ports with a root route that forwards to `localPort`. */
    routesTo(localPort: number): number[] {
      return Object.entries(webOf(serveStatus))
        .filter(([, site]) => JSON.stringify(site).includes(`:${localPort}"`))
        .map(([hostPort]) =>
          Number(hostPort.slice(hostPort.lastIndexOf(":") + 1)),
        )
        .sort((a, b) => a - b);
    },
  };
}

/** A port nothing listens on now, for a host that must come back on the same one. */
async function freePort(): Promise<number> {
  const taken = await occupyTcpPort();
  await taken.close();
  return taken.port;
}

/** Start a real local TCP listener to simulate another live service occupying a port. */
async function occupyTcpPort(): Promise<{
  port: number;
  close: () => Promise<void>;
}> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port =
    typeof address === "object" && address !== null ? address.port : 0;
  return {
    port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("/.well-known/eta/host", () => {
  it("returns only the stable primary machine hostId across restarts and refuses writes", async () => {
    const dataDir = await tempDir();
    const first = await testHost({ dataDir });
    const expectedId = new MachineStore(first.db).primary()!.id;

    const get = await fetch(
      `http://127.0.0.1:${first.port}/.well-known/eta/host`,
    );
    expect(get.status).toBe(200);
    expect(get.headers.get("cache-control")).toBe("no-store");
    const body = (await get.json()) as Record<string, unknown>;
    expect(body).toEqual({ hostId: expectedId });
    expect(Object.keys(body)).toEqual(["hostId"]);

    const head = await fetch(
      `http://127.0.0.1:${first.port}/.well-known/eta/host`,
      { method: "HEAD" },
    );
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");

    const post = await fetch(
      `http://127.0.0.1:${first.port}/.well-known/eta/host`,
      { method: "POST" },
    );
    expect(post.status).toBe(405);

    await first.close();

    const second = await testHost({ dataDir });
    const getAgain = await fetch(
      `http://127.0.0.1:${second.port}/.well-known/eta/host`,
    );
    expect(await getAgain.json()).toEqual({ hostId: expectedId });
  });
});

describe("machines.addresses & phoneLink route priority", () => {
  it("reports loopback-only host with preferredUrl: null and reachable: false", async () => {
    const w = await world({ onCloudVm: false });
    const addresses = (await w.client.call(
      "machines",
      "addresses",
      {},
    )) as MachineResults["addresses"];
    expect(addresses.preferredUrl).toBeNull();
    expect(addresses.tailnet).toBeNull();
    expect(addresses.listeningHost).toBe("127.0.0.1");
    expect(addresses.port).toBe(w.host.port);
    expect(addresses.routes).toEqual([
      {
        kind: "loopback",
        url: `http://127.0.0.1:${w.host.port}`,
        label: "Localhost",
        reachable: false,
      },
    ]);
    expect(addresses.tailscaleServe).toMatchObject({
      installed: false,
      running: false,
      enabled: false,
      activeUrl: null,
      port: 443,
      diagnostic: "not-installed",
    });
  });

  it("prefers publicUrl over Tailscale HTTPS, and honors explicit phoneLink url", async () => {
    const fake = fakeTailscale();
    const w = await world({
      publicUrl: "https://eta.example.com/app",
      tailscale: fake.tailscale,
      tailscaleProbe: async () => true,
      onCloudVm: false,
    });
    const enabled = (await w.client.call("machines", "setTailscaleServe", {
      enabled: true,
    })) as MachineResults["setTailscaleServe"];
    expect(enabled.ok).toBe(true);
    expect(enabled.routes.map((route) => route.kind)).toEqual([
      "public",
      "tailscale_https",
      "loopback",
    ]);
    expect(enabled.preferredUrl).toBe("https://eta.example.com");

    const autoLink = (await w.client.call(
      "machines",
      "phoneLink",
      {},
    )) as MachineResults["phoneLink"];
    expect(autoLink.url).toBe("https://eta.example.com");
    expect(new URL(autoLink.link).searchParams.get("token")).toBeTruthy();

    const customLink = (await w.client.call("machines", "phoneLink", {
      url: "https://box.tail1234.ts.net/custom",
    })) as MachineResults["phoneLink"];
    expect(customLink.url).toBe("https://box.tail1234.ts.net");
  });
});

describe("machines.setTailscaleServe", () => {
  it("enables Tailscale HTTPS, forces the Token Gate before serving, allows the HTTPS origin, persists across restarts, and disables cleanly", async () => {
    const dataDir = await tempDir();
    const fake = fakeTailscale();
    const probed: Array<{
      baseUrl: string;
      expectedHostId: string;
      tailnetIpv4?: string;
    }> = [];

    const host = await testHost({
      dataDir,
      tailscale: fake.tailscale,
      onCloudVm: false,
      tailscaleProbe: async (input) => {
        probed.push({
          baseUrl: input.baseUrl,
          expectedHostId: input.expectedHostId,
          tailnetIpv4: input.tailnetIpv4,
        });
        // Verify the host's /.well-known/eta/host actually returns this hostId even with Token Gate ON!
        const res = await fetch(
          `http://127.0.0.1:${host.port}/.well-known/eta/host`,
        );
        const json = (await res.json()) as { hostId: string };
        return json.hostId === input.expectedHostId;
      },
    });
    expect(host.tokenFile).toBeUndefined();

    const client = await connect(`ws://127.0.0.1:${host.port}/ws`);
    await client.hello();

    const enabled = (await client.call("machines", "setTailscaleServe", {
      enabled: true,
    })) as MachineResults["setTailscaleServe"];

    expect(enabled.ok).toBe(true);
    expect(enabled.preferredUrl).toBe("https://box.tail1234.ts.net");
    expect(enabled.tailscaleServe).toMatchObject({
      installed: true,
      running: true,
      magicDnsName: "box.tail1234.ts.net",
      httpsCapable: true,
      enabled: true,
      activeUrl: "https://box.tail1234.ts.net",
      port: 443,
      holderStatus: "ours",
    });
    expect(probed).toHaveLength(1);
    expect(probed[0]).toEqual({
      baseUrl: "https://box.tail1234.ts.net",
      expectedHostId: new MachineStore(host.db).primary()!.id,
      tailnetIpv4: "100.64.0.10",
    });

    // Security invariant: Token Gate is now ON for the loopback host!
    expect(host.tokenFile).toBeDefined();
    const token = (await readFile(host.tokenFile!, "utf8")).trim();
    expect(token.length).toBeGreaterThanOrEqual(16);
    expect(enabled.accessToken).toBe(token);
    expect((await fetch(`http://127.0.0.1:${host.port}/version`)).status).toBe(
      401,
    );

    // Tailscale HTTPS Origin is allowed on /ws when authenticated, while other origins are rejected.
    const allowedWs = await connect(`ws://127.0.0.1:${host.port}/ws`, {
      origin: "https://box.tail1234.ts.net",
      "x-eta-token": token,
    });
    allowedWs.close();
    const forbidden = await fetch(`http://127.0.0.1:${host.port}/ws`, {
      headers: {
        origin: "https://evil.tail1234.ts.net",
        authorization: `Bearer ${token}`,
        upgrade: "websocket",
      },
    });
    expect(forbidden.status).toBe(403);

    // phoneLink automatically uses the active Tailscale HTTPS URL AND the live token!
    const phoneLink = (await client.call(
      "machines",
      "phoneLink",
      {},
    )) as MachineResults["phoneLink"];
    expect(phoneLink.url).toBe("https://box.tail1234.ts.net");
    const parsedLink = new URL(phoneLink.link);
    expect(parsedLink.searchParams.get("address")).toBe(
      "https://box.tail1234.ts.net",
    );
    expect(parsedLink.searchParams.get("token")).toBe(token);

    // Persisted in SQLite setting table.
    expect(readTailscaleServePreference(new SettingStore(host.db))).toEqual({
      enabled: true,
      port: 443,
    });

    // Closing the host does NOT tear down Tailscale Serve (survives restarts/upgrades).
    client.close();
    const callsBeforeClose = fake.calls.length;
    await host.close();
    expect(
      fake.calls.slice(callsBeforeClose).some((args) => args.includes("off")),
    ).toBe(false);

    // Restarting with the same dataDir enforces the Token Gate immediately and reconciles Serve!
    const restarted = await testHost({
      dataDir,
      tailscale: fake.tailscale,
      onCloudVm: false,
      tailscaleProbe: async () => true,
    });
    await restarted.product.remoteAccess.idle();
    expect(restarted.tokenFile).toBeDefined();
    expect(
      (await fetch(`http://127.0.0.1:${restarted.port}/version`)).status,
    ).toBe(401);

    const client2 = await connect(`ws://127.0.0.1:${restarted.port}/ws`, {
      "x-eta-token": token,
    });
    await client2.hello();
    const afterRestart = (await client2.call(
      "machines",
      "addresses",
      {},
    )) as MachineResults["addresses"];
    expect(afterRestart.preferredUrl).toBe("https://box.tail1234.ts.net");
    expect(afterRestart.tailscaleServe.enabled).toBe(true);
    expect(afterRestart.tailscaleServe.activeUrl).toBe(
      "https://box.tail1234.ts.net",
    );

    // Disabling calls `tailscale serve --https=443 --set-path=/ off`, clears persistence, and unlocks loopback.
    const disabled = (await client2.call("machines", "setTailscaleServe", {
      enabled: false,
    })) as MachineResults["setTailscaleServe"];
    expect(disabled.ok).toBe(true);
    expect(disabled.accessToken).toBeUndefined();
    expect(disabled.preferredUrl).toBeNull();
    expect(disabled.tailscaleServe.enabled).toBe(false);
    expect(disabled.tailscaleServe.activeUrl).toBeNull();
    expect(
      fake.calls.some(
        (args) =>
          args[0] === "serve" &&
          args.includes("--https=443") &&
          args.includes("--set-path=/") &&
          args.includes("off"),
      ),
    ).toBe(true);
    expect(
      new SettingStore(restarted.db).get(TAILSCALE_SERVE_SETTING_KEY),
    ).toBeUndefined();
    expect(restarted.tokenFile).toBeUndefined();
    client2.close();
  });

  it("refuses when HTTPS is not enabled on the tailnet and keeps loopback unlocked", async () => {
    const fake = fakeTailscale({ httpsCapable: false });
    const w = await world({ tailscale: fake.tailscale, onCloudVm: false });
    const result = (await w.client.call("machines", "setTailscaleServe", {
      enabled: true,
    })) as MachineResults["setTailscaleServe"];
    expect(result.ok).toBe(false);
    expect(result.accessToken).toBeUndefined();
    expect(result.tailscaleServe.diagnostic).toBe("https-disabled");
    expect(result.tailscaleServe.httpsCapable).toBe(false);
    expect(result.tailscaleServe.error).toContain(
      "login.tailscale.com/admin/dns",
    );
    expect(w.host.tokenFile).toBeUndefined();
    expect(fake.calls.some((args) => args.includes("--bg"))).toBe(false);
  });

  it("refuses to clobber another live service on port 443 and allows succeeding on port 8443", async () => {
    const other = await occupyTcpPort();
    try {
      const fake = fakeTailscale({
        serveStatus: {
          Web: {
            "box.tail1234.ts.net:443": {
              Handlers: {
                "/": { Proxy: `http://127.0.0.1:${other.port}` },
              },
            },
          },
        },
      });
      const w = await world({
        tailscale: fake.tailscale,
        tailscaleProbe: async () => true,
        onCloudVm: false,
      });

      const conflict = (await w.client.call("machines", "setTailscaleServe", {
        enabled: true,
        port: 443,
      })) as MachineResults["setTailscaleServe"];
      expect(conflict.ok).toBe(false);
      expect(conflict.tailscaleServe.holderStatus).toBe("other");
      expect(conflict.tailscaleServe.diagnostic).toBe("port-occupied");
      expect(conflict.tailscaleServe.error).toMatch(/443/);
      expect(w.host.tokenFile).toBeUndefined();
      expect(fake.calls.some((args) => args.includes("--bg"))).toBe(false);

      // Retrying on port 8443 succeeds cleanly!
      const alt = (await w.client.call("machines", "setTailscaleServe", {
        enabled: true,
        port: 8443,
      })) as MachineResults["setTailscaleServe"];
      expect(alt.ok).toBe(true);
      expect(alt.preferredUrl).toBe("https://box.tail1234.ts.net:8443");
      expect(alt.tailscaleServe.port).toBe(8443);
      expect(w.host.tokenFile).toBeDefined();
    } finally {
      await other.close();
    }
  });

  it("omits tailnetIpv4 when Tailscale status has only IPv6 addresses", async () => {
    const fakeIpv6Only = fakeTailscale({ addresses: ["fd7a:115c:a1e0::1"] });
    const seen: Array<{ tailnetIpv4?: string }> = [];
    const w = await world({
      tailscale: fakeIpv6Only.tailscale,
      tailscaleProbe: async (input) => {
        seen.push({ tailnetIpv4: input.tailnetIpv4 });
        return true;
      },
      onCloudVm: false,
    });

    const result = (await w.client.call("machines", "setTailscaleServe", {
      enabled: true,
    })) as MachineResults["setTailscaleServe"];
    expect(result.ok).toBe(true);
    expect(seen).toEqual([{ tailnetIpv4: undefined }]);
  });

  it("rolls back Serve with holderStatus 'none' and unlocks loopback when probe fails, but reports holderStatus 'ours' and stays fail-closed if rollback fails", async () => {
    const closed = await occupyTcpPort();
    await closed.close();
    const fakeOkRollback = fakeTailscale({
      // Simulate a stale dead route before Serve so we verify post-rollback holderStatus is "none", not "dead".
      serveStatus: {
        Web: {
          "box.tail1234.ts.net:443": {
            Handlers: { "/": { Proxy: `http://127.0.0.1:${closed.port}` } },
          },
        },
      },
    });
    const w1 = await world({
      tailscale: fakeOkRollback.tailscale,
      tailscaleProbe: async () => false,
      onCloudVm: false,
    });
    const res1 = (await w1.client.call("machines", "setTailscaleServe", {
      enabled: true,
    })) as MachineResults["setTailscaleServe"];
    expect(res1.ok).toBe(false);
    expect(res1.tailscaleServe).toMatchObject({
      enabled: false,
      activeUrl: null,
      holderStatus: "none",
      diagnostic: "probe-failed",
    });
    expect(res1.tailscaleServe.error).toContain("rolled back");
    expect(res1.tailscaleServe.error).not.toContain("was configured");
    expect(fakeOkRollback.calls.some((args) => args.includes("off"))).toBe(
      true,
    );
    expect(w1.host.tokenFile).toBeUndefined();

    // Rollback fails -> Serve stays active pointing to us ("ours"), Token Gate stays ON, error says still active.
    const fakeBadRollback = fakeTailscale({
      failDisableWith: new Error("permission denied"),
    });
    const w2 = await world({
      tailscale: fakeBadRollback.tailscale,
      tailscaleProbe: async () => false,
      onCloudVm: false,
    });
    const res2 = (await w2.client.call("machines", "setTailscaleServe", {
      enabled: true,
    })) as MachineResults["setTailscaleServe"];
    expect(res2.ok).toBe(false);
    expect(res2.tailscaleServe).toMatchObject({
      enabled: false,
      activeUrl: null,
      holderStatus: "ours",
      diagnostic: "probe-failed",
    });
    expect(res2.tailscaleServe.error).toContain("still active");
    expect(res2.tailscaleServe.error).toContain("rollback failed");
    // Rollback failed -> Serve might still be forwarding -> Token Gate MUST stay ON!
    expect(w2.host.tokenFile).toBeDefined();
    expect(res2.accessToken).toBe(
      (await readFile(w2.host.tokenFile!, "utf8")).trim(),
    );

    // Subsequent addresses() call also reflects the active un-rolled-back route.
    const afterBadRollback = (await w2.client.call(
      "machines",
      "addresses",
      {},
    )) as MachineResults["addresses"];
    expect(afterBadRollback.tailscaleServe).toMatchObject({
      enabled: false,
      activeUrl: null,
      holderStatus: "ours",
      diagnostic: "probe-failed",
    });
  });

  it("keeps holderStatus 'ours' and stays fail-closed when Serve already pointed to us and probe fails", async () => {
    const fakeAlreadyOurs = fakeTailscale();
    const host = await testHost({
      tailscale: fakeAlreadyOurs.tailscale,
      tailscaleProbe: async () => false,
      onCloudVm: false,
    });
    // Pre-populate Serve route pointing to this exact host.
    fakeAlreadyOurs.setServeStatus({
      Web: {
        "box.tail1234.ts.net:443": {
          Handlers: { "/": { Proxy: `http://127.0.0.1:${host.port}` } },
        },
      },
    });

    const client = await connect(`ws://127.0.0.1:${host.port}/ws`);
    await client.hello();
    const res = (await client.call("machines", "setTailscaleServe", {
      enabled: true,
    })) as MachineResults["setTailscaleServe"];

    expect(res.ok).toBe(false);
    expect(res.tailscaleServe).toMatchObject({
      enabled: false,
      activeUrl: null,
      holderStatus: "ours",
      diagnostic: "probe-failed",
    });
    expect(res.tailscaleServe.error).toContain("is active");
    expect(res.tailscaleServe.error).not.toContain("rolled back");
    expect(res.tailscaleServe.error).not.toContain("rollback failed");
    expect(fakeAlreadyOurs.calls.some((args) => args.includes("off"))).toBe(
      false,
    );
    expect(host.tokenFile).toBeDefined();
    client.close();
  });

  it("reports holderStatus 'none' and rolled-back message on keepIntentOnFailure startup probe failure while keeping Token Gate ON", async () => {
    const warnings: string[] = [];
    const fake = fakeTailscale();
    const host = await testHost({
      tailscale: fake.tailscale,
      tailscaleServe: true,
      tailscaleServePort: 8443,
      tailscaleProbe: async () => false,
      onCloudVm: false,
      warn: (message) => warnings.push(message),
    });
    await host.product.remoteAccess.idle();

    expect(host.tokenFile).toBeDefined();
    expect(fake.calls.some((args) => args.includes("off"))).toBe(true);
    expect(warnings.some((w) => w.includes("rolled back"))).toBe(true);

    const token = (await readFile(host.tokenFile!, "utf8")).trim();
    const client = await connect(`ws://127.0.0.1:${host.port}/ws`, {
      "x-eta-token": token,
    });
    await client.hello();
    const addresses = (await client.call(
      "machines",
      "addresses",
      {},
    )) as MachineResults["addresses"];
    expect(addresses.tailscaleServe).toMatchObject({
      enabled: true,
      activeUrl: null,
      port: 8443,
      holderStatus: "none",
      diagnostic: "probe-failed",
    });
    expect(addresses.tailscaleServe.error).toContain("rolled back");
    expect(addresses.tailscaleServe.error).not.toContain("was configured");
    client.close();
  });

  it("keeps the Token Gate on fail-closed when started with --tailscale-serve even if Tailscale is down", async () => {
    const warnings: string[] = [];
    const fake = fakeTailscale({ running: false });
    const host = await testHost({
      tailscale: fake.tailscale,
      tailscaleServe: true,
      tailscaleServePort: 8443,
      onCloudVm: false,
      warn: (message) => warnings.push(message),
    });
    await host.product.remoteAccess.idle();
    expect(host.tokenFile).toBeDefined();
    expect((await fetch(`http://127.0.0.1:${host.port}/version`)).status).toBe(
      401,
    );
    expect(warnings.some((w) => w.includes("Tailscale HTTPS"))).toBe(true);
  });

  it("never calls disableServe on port 443 held by another live service after a startup conflict (both on retry to 8443 and on disable)", async () => {
    const other = await occupyTcpPort();
    try {
      const otherRoute = {
        Web: {
          "box.tail1234.ts.net:443": {
            Handlers: {
              "/": { Proxy: `http://127.0.0.1:${other.port}` },
            },
          },
        },
      };

      // Case 1: Startup fails on port 443 (held by "other"), user retries on port 8443.
      const fakeRetry = fakeTailscale({ serveStatus: otherRoute });
      const host1 = await testHost({
        tailscale: fakeRetry.tailscale,
        tailscaleServe: true,
        tailscaleServePort: 443,
        tailscaleProbe: async () => true,
        onCloudVm: false,
        warn: () => undefined,
      });
      await host1.product.remoteAccess.idle();
      const token1 = (await readFile(host1.tokenFile!, "utf8")).trim();
      const client1 = await connect(`ws://127.0.0.1:${host1.port}/ws`, {
        "x-eta-token": token1,
      });
      await client1.hello();
      const retried = (await client1.call("machines", "setTailscaleServe", {
        enabled: true,
        port: 8443,
      })) as MachineResults["setTailscaleServe"];
      expect(retried.ok).toBe(true);
      expect(retried.preferredUrl).toBe("https://box.tail1234.ts.net:8443");
      // Must NEVER run `tailscale serve --https=443 ... off`!
      expect(
        fakeRetry.calls.some(
          (args) => args.includes("--https=443") && args.includes("off"),
        ),
      ).toBe(false);
      client1.close();

      // Case 2: Startup fails on port 443 (held by "other"), user toggles Tailscale HTTPS off.
      const fakeDisable = fakeTailscale({ serveStatus: otherRoute });
      const host2 = await testHost({
        tailscale: fakeDisable.tailscale,
        tailscaleServe: true,
        tailscaleServePort: 443,
        tailscaleProbe: async () => true,
        onCloudVm: false,
        warn: () => undefined,
      });
      await host2.product.remoteAccess.idle();
      const token2 = (await readFile(host2.tokenFile!, "utf8")).trim();
      const client2 = await connect(`ws://127.0.0.1:${host2.port}/ws`, {
        "x-eta-token": token2,
      });
      await client2.hello();
      const disabled = (await client2.call("machines", "setTailscaleServe", {
        enabled: false,
      })) as MachineResults["setTailscaleServe"];
      expect(disabled.ok).toBe(true);
      expect(disabled.tailscaleServe.enabled).toBe(false);
      expect(disabled.tailscaleServe.holderStatus).toBe("other");
      expect(host2.tokenFile).toBeUndefined();
      // Must NEVER run `tailscale serve ... off` against another live service's route!
      expect(fakeDisable.calls.some((args) => args.includes("off"))).toBe(
        false,
      );
      client2.close();
    } finally {
      await other.close();
    }
  });
});

describe("the token gate never opens while a Serve route forwards here", () => {
  it("turns the gate on before `tailscale serve` publishes the port", async () => {
    let gatedAtServe: number | undefined;
    let port = 0;
    const fake = fakeTailscale({
      onRun: async (args) => {
        if (args.includes("--bg")) gatedAtServe = await viaServe(port);
      },
    });
    const w = await world({
      tailscale: fake.tailscale,
      tailscaleProbe: async () => true,
      onCloudVm: false,
    });
    port = w.host.port;
    await w.client.call("machines", "setTailscaleServe", { enabled: true });
    expect(gatedAtServe).toBe(401);
  });

  it("stays gated across a restart when a failed rollback left the route in place", async () => {
    const dataDir = await tempDir();
    const fake = fakeTailscale({
      failDisableWith: failure("permission denied"),
    });
    const port = await freePort();
    const first = await testHost({
      dataDir,
      port,
      tailscale: fake.tailscale,
      tailscaleProbe: async () => false,
      onCloudVm: false,
    });
    const client = await connect(`ws://127.0.0.1:${port}/ws`);
    await client.hello();
    const result = (await client.call("machines", "setTailscaleServe", {
      enabled: true,
    })) as MachineResults["setTailscaleServe"];
    expect(result.tailscaleServe.holderStatus).toBe("ours");
    client.close();
    await first.close();

    const again = await testHost({
      dataDir,
      port,
      tailscale: fake.tailscale,
      tailscaleProbe: async () => false,
      onCloudVm: false,
    });
    await again.product.remoteAccess.idle();
    expect(fake.routesTo(port)).toEqual([443]);
    expect(again.tokenFile).toBeDefined();
    expect(await viaServe(port)).toBe(401);
  });

  it("stays gated when `tailscale serve` fails after taking the config, until a disable removes it", async () => {
    const fake = fakeTailscale({
      failServeAfterApplyWith: failure("", { timedOut: true }),
    });
    const w = await world({
      tailscale: fake.tailscale,
      tailscaleProbe: async () => true,
      onCloudVm: false,
    });
    const result = (await w.client.call("machines", "setTailscaleServe", {
      enabled: true,
    })) as MachineResults["setTailscaleServe"];
    expect(result.ok).toBe(false);
    expect(fake.routesTo(w.host.port)).toEqual([443]);
    expect(await viaServe(w.host.port)).toBe(401);

    const off = (await w.client.call("machines", "setTailscaleServe", {
      enabled: false,
    })) as MachineResults["setTailscaleServe"];
    expect(off.ok).toBe(true);
    expect(fake.routesTo(w.host.port)).toEqual([]);
    expect(w.host.tokenFile).toBeUndefined();
  });

  it("turns the gate on even when `tailscale serve` fails before taking the config, then off again", async () => {
    const fake = fakeTailscale({ failServeWith: failure("permission denied") });
    const w = await world({
      tailscale: fake.tailscale,
      tailscaleProbe: async () => true,
      onCloudVm: false,
    });
    await w.client.call("machines", "setTailscaleServe", { enabled: true });
    expect(fake.routesTo(w.host.port)).toEqual([]);
    expect(w.host.tokenFile).toBeUndefined();
  });

  it("keeps the old port published when moving ports fails to remove it, and removes it on turn-off", async () => {
    const fake = fakeTailscale();
    const w = await world({
      tailscale: fake.tailscale,
      tailscaleProbe: async () => true,
      onCloudVm: false,
    });
    await w.client.call("machines", "setTailscaleServe", { enabled: true });
    fake.failDisableOn([443]);
    const moved = (await w.client.call("machines", "setTailscaleServe", {
      enabled: true,
      port: 8443,
    })) as MachineResults["setTailscaleServe"];
    expect(moved.ok).toBe(true);
    expect(fake.routesTo(w.host.port)).toEqual([443, 8443]);

    // The old route still cannot be removed: the turn-off fails and the gate stays.
    const stuck = (await w.client.call("machines", "setTailscaleServe", {
      enabled: false,
    })) as MachineResults["setTailscaleServe"];
    expect(stuck.ok).toBe(false);
    expect(fake.routesTo(w.host.port)).toEqual([443]);
    expect(await viaServe(w.host.port)).toBe(401);

    fake.failDisableOn([]);
    const off = (await w.client.call("machines", "setTailscaleServe", {
      enabled: false,
    })) as MachineResults["setTailscaleServe"];
    expect(off.ok).toBe(true);
    expect(fake.routesTo(w.host.port)).toEqual([]);
    expect(w.host.tokenFile).toBeUndefined();
  });

  it("removes the active route even when the turn-off names another port", async () => {
    const fake = fakeTailscale();
    const w = await world({
      tailscale: fake.tailscale,
      tailscaleProbe: async () => true,
      onCloudVm: false,
    });
    await w.client.call("machines", "setTailscaleServe", { enabled: true });
    const off = (await w.client.call("machines", "setTailscaleServe", {
      enabled: false,
      port: 8443,
    })) as MachineResults["setTailscaleServe"];
    expect(off.ok).toBe(true);
    expect(fake.routesTo(w.host.port)).toEqual([]);
    expect(w.host.tokenFile).toBeUndefined();
  });

  it("starts without waiting for the reconcile, gated from the first request", async () => {
    const dataDir = await tempDir();
    const fake = fakeTailscale();
    const first = await testHost({
      dataDir,
      tailscale: fake.tailscale,
      tailscaleProbe: async () => true,
      onCloudVm: false,
    });
    const client = await connect(`ws://127.0.0.1:${first.port}/ws`);
    await client.hello();
    await client.call("machines", "setTailscaleServe", { enabled: true });
    client.close();
    await first.close();

    let release: (ok: boolean) => void = () => undefined;
    let probing: () => void = () => undefined;
    const probed = new Promise<void>((resolve) => {
      probing = resolve;
    });
    const again = await testHost({
      dataDir,
      tailscale: fake.tailscale,
      tailscaleProbe: () =>
        new Promise<boolean>((resolve) => {
          release = resolve;
          probing();
        }),
      onCloudVm: false,
    });
    await probed;
    // The probe has not answered, yet the host is up and gated.
    expect(await viaServe(again.port)).toBe(401);
    release(true);
    await again.product.remoteAccess.idle();
    const token = (await readFile(again.tokenFile!, "utf8")).trim();
    const client2 = await connect(`ws://127.0.0.1:${again.port}/ws`, {
      "x-eta-token": token,
    });
    await client2.hello();
    const addresses = (await client2.call(
      "machines",
      "addresses",
      {},
    )) as MachineResults["addresses"];
    expect(addresses.tailscaleServe.activeUrl).toBe(
      "https://box.tail1234.ts.net",
    );
    client2.close();
  });
});

describe("defaultDaemonUrl vs defaultPhoneUrl and fail() port reporting", () => {
  const memorySettings = (): SettingStore => {
    const db = openDatabase(":memory:");
    applyMigrations(db, loadMigrations());
    return new SettingStore(db);
  };

  it("preserves direct tailnet / bound URLs for daemons on non-loopback binds while phones prefer HTTPS", async () => {
    const fake = fakeTailscale();
    const ra = new RemoteAccess({
      settings: memorySettings(),
      hostname: "0.0.0.0",
      port: () => 8787,
      hostId: () => "host-1",
      publicUrl: "https://eta.example.com",
      tailscale: fake.tailscale,
      probe: async () => true,
      onCloudVm: false,
      changed: () => undefined,
      warn: () => undefined,
    });
    const enabled = await ra.setTailscaleServe({ enabled: true });
    expect(enabled.ok).toBe(true);

    // 0.0.0.0 + Tailscale Serve: daemon uses direct tailnet HTTP (preserves whois), phone uses preferredUrl.
    expect(await ra.defaultDaemonUrl()).toBe("http://box.tail1234.ts.net:8787");
    expect(await ra.defaultPhoneUrl()).toBe("https://eta.example.com");

    // 0.0.0.0 without Tailscale: daemon falls back to OS hostname.
    const noTs = new RemoteAccess({
      settings: memorySettings(),
      hostname: "0.0.0.0",
      port: () => 8787,
      hostId: () => "host-1",
      publicUrl: "https://eta.example.com",
      onCloudVm: false,
      changed: () => undefined,
      warn: () => undefined,
    });
    expect(await noTs.defaultDaemonUrl()).toBe(`http://${hostname()}:8787`);
    expect(await noTs.defaultPhoneUrl()).toBe("https://eta.example.com");

    // Specific tailnet IP with IPv6-only Tailscale (no dnsName): brackets IPv6.
    const ipv6Only = fakeTailscale({
      dnsName: "",
      addresses: ["fd7a:115c:a1e0::1"],
    });
    const raIpv6 = new RemoteAccess({
      settings: memorySettings(),
      hostname: "fd7a:115c:a1e0::1",
      port: () => 8787,
      hostId: () => "host-1",
      tailscale: ipv6Only.tailscale,
      onCloudVm: false,
      changed: () => undefined,
      warn: () => undefined,
    });
    expect(await raIpv6.defaultDaemonUrl()).toBe(
      "http://[fd7a:115c:a1e0::1]:8787",
    );
  });

  it("falls back to publicUrl or active Tailscale Serve for daemons on loopback binds", async () => {
    const fake = fakeTailscale();
    const w = await world({
      tailscale: fake.tailscale,
      tailscaleProbe: async () => true,
      onCloudVm: false,
    });

    // Loopback with no publicUrl and no active Serve -> loopback fallback.
    const before = (await w.client.call(
      "machines",
      "enroll",
      {},
    )) as MachineResults["enroll"];
    expect(before.url).toBe(`http://127.0.0.1:${w.host.port}`);

    // Loopback with active Tailscale Serve -> both enroll and phoneLink use Tailscale HTTPS.
    await w.client.call("machines", "setTailscaleServe", { enabled: true });
    const withServe = (await w.client.call(
      "machines",
      "enroll",
      {},
    )) as MachineResults["enroll"];
    expect(withServe.url).toBe("https://box.tail1234.ts.net");
    const phoneWithServe = (await w.client.call(
      "machines",
      "phoneLink",
      {},
    )) as MachineResults["phoneLink"];
    expect(phoneWithServe.url).toBe("https://box.tail1234.ts.net");

    // Loopback with explicit --public-url -> prefers --public-url over Tailscale Serve.
    const wPub = await world({
      publicUrl: "https://eta.example.com/sub",
      tailscale: fake.tailscale,
      tailscaleProbe: async () => true,
      onCloudVm: false,
    });
    await wPub.client.call("machines", "setTailscaleServe", { enabled: true });
    const withPub = (await wPub.client.call(
      "machines",
      "enroll",
      {},
    )) as MachineResults["enroll"];
    expect(withPub.url).toBe("https://eta.example.com");
  });

  it("reports configured port and attemptedPort on fail() and failDisable(), with accessToken when fail-closed", async () => {
    const other = await occupyTcpPort();
    try {
      const fake = fakeTailscale({
        serveStatus: {
          Web: {
            "box.tail1234.ts.net:8443": {
              Handlers: {
                "/": { Proxy: `http://127.0.0.1:${other.port}` },
              },
            },
          },
        },
      });
      const w = await world({
        tailscale: fake.tailscale,
        tailscaleProbe: async () => true,
        onCloudVm: false,
      });

      // Enable on port 443 first.
      const enabled = (await w.client.call("machines", "setTailscaleServe", {
        enabled: true,
        port: 443,
      })) as MachineResults["setTailscaleServe"];
      expect(enabled.ok).toBe(true);
      expect(enabled.tailscaleServe.port).toBe(443);
      expect(enabled.tailscaleServe.attemptedPort).toBeUndefined();
      const token = (await readFile(w.host.tokenFile!, "utf8")).trim();
      expect(enabled.accessToken).toBe(token);

      // Attempt to switch to occupied port 8443 -> port remains 443, attemptedPort is 8443, accessToken included.
      const conflict = (await w.client.call("machines", "setTailscaleServe", {
        enabled: true,
        port: 8443,
      })) as MachineResults["setTailscaleServe"];
      expect(conflict.ok).toBe(false);
      expect(conflict.tailscaleServe.port).toBe(443);
      expect(conflict.tailscaleServe.attemptedPort).toBe(8443);
      expect(conflict.tailscaleServe.diagnostic).toBe("port-occupied");
      expect(conflict.accessToken).toBe(token);

      // Fail disable targeting another port -> port remains 443, attemptedPort is 8443, accessToken included.
      fake.failDisableOn([443]);
      const failedDisable = (await w.client.call(
        "machines",
        "setTailscaleServe",
        {
          enabled: false,
          port: 8443,
        },
      )) as MachineResults["setTailscaleServe"];
      expect(failedDisable.ok).toBe(false);
      expect(failedDisable.tailscaleServe.port).toBe(443);
      expect(failedDisable.tailscaleServe.attemptedPort).toBe(8443);
      expect(failedDisable.accessToken).toBe(token);
    } finally {
      await other.close();
    }
  });
});

describe("machines.setLanAccess", () => {
  const lanOf = (result: unknown) =>
    (result as MachineResults["setLanAccess"]).lan;

  it("listens on every interface with the gate on, keeps the port across a restart, and closes it when off", async () => {
    const dataDir = await tempDir();
    const first = await testHost({ dataDir });
    const client = await connect(`ws://127.0.0.1:${first.port}/ws`);
    const before = (await client.call(
      "machines",
      "addresses",
    )) as MachineResults["addresses"];
    expect(before.lan).toMatchObject({ available: true, enabled: false });

    const on = (await client.call("machines", "setLanAccess", {
      enabled: true,
    })) as MachineResults["setLanAccess"];
    const port = on.lan.port!;
    expect(on.lan).toMatchObject({ available: true, enabled: true });
    expect(port).not.toBe(first.port);
    expect(on.accessToken).toBeTruthy();
    // Its LAN address is the reachable default for a daemon once the listener is open.
    const lanRoute = on.routes.find(
      (route) => route.kind === "lan" && route.reachable,
    );
    expect(lanRoute?.url).toMatch(/^http:\/\/(?!127\.)/);
    const enrolled = (await client.call(
      "machines",
      "enroll",
      {},
    )) as MachineResults["enroll"];
    expect(enrolled.url).toBe(lanRoute?.url);
    client.close();
    const lan = `http://127.0.0.1:${port}`;
    expect(await (await fetch(`${lan}/up`)).text()).toBe("ok");
    // Reachable beyond this computer, so it asks for the token: on both ports.
    expect((await fetch(`${lan}/version`)).status).toBe(401);
    expect((await fetch(`http://127.0.0.1:${first.port}/version`)).status).toBe(
      401,
    );
    const bearer = { authorization: `Bearer ${on.accessToken}` };
    expect((await fetch(`${lan}/nope`, { headers: bearer })).status).toBe(404);

    await first.close();
    const second = await testHost({ dataDir });
    expect(await (await fetch(`${lan}/up`)).text()).toBe("ok");
    const again = await connect(`ws://127.0.0.1:${second.port}/ws`, bearer);
    const off = lanOf(
      await again.call("machines", "setLanAccess", { enabled: false }),
    );
    again.close();
    expect(off).toMatchObject({ enabled: false, port });
    await expect(fetch(`${lan}/up`)).rejects.toThrow();
    expect(
      (await fetch(`http://127.0.0.1:${second.port}/version`)).status,
    ).not.toBe(401);
  });

  it("starts the host when its LAN port is taken, says so, and opens another port when turned on", async () => {
    const dataDir = await tempDir();
    const first = await testHost({ dataDir });
    const taken = createServer();
    await new Promise<void>((resolve) => taken.listen(0, "0.0.0.0", resolve));
    const takenPort = (taken.address() as { port: number }).port;
    new SettingStore(first.db).set("remote.lan", {
      enabled: true,
      port: takenPort,
    });
    await first.close();
    try {
      const second = await testHost({ dataDir });
      const client = await connect(`ws://127.0.0.1:${second.port}/ws`);
      const addresses = (await client.call(
        "machines",
        "addresses",
      )) as MachineResults["addresses"];
      expect(addresses.lan).toMatchObject({ enabled: true, port: takenPort });
      expect(addresses.lan?.error).toMatch(String(takenPort));

      const on = lanOf(
        await client.call("machines", "setLanAccess", { enabled: true }),
      );
      client.close();
      expect(on.enabled).toBe(true);
      expect(on.error).toBeUndefined();
      expect(on.port).not.toBe(takenPort);
      expect(await (await fetch(`http://127.0.0.1:${on.port}/up`)).text()).toBe(
        "ok",
      );
    } finally {
      await new Promise<void>((resolve) => taken.close(() => resolve()));
    }
  });
});

describe("the gate with LAN access and Tailscale HTTPS both on", () => {
  it("keeps the gate on while the LAN port is open, after Tailscale HTTPS is turned off", async () => {
    const fake = fakeTailscale();
    const host = await testHost({
      dataDir: await tempDir(),
      tailscale: fake.tailscale,
      onCloudVm: false,
      tailscaleProbe: async () => true,
    });
    const client = await connect(`ws://127.0.0.1:${host.port}/ws`);
    await client.call("machines", "setTailscaleServe", { enabled: true });
    const { lan } = (await client.call("machines", "setLanAccess", {
      enabled: true,
    })) as MachineResults["setLanAccess"];
    await client.call("machines", "setTailscaleServe", { enabled: false });
    client.close();

    expect(lan.enabled).toBe(true);
    expect((await fetch(`http://127.0.0.1:${lan.port}/version`)).status).toBe(
      401,
    );
  });
});

describe("advertising LAN access", () => {
  it("advertises the LAN port with the host's id while it is on, and withdraws it when off", async () => {
    const advertised: {
      name: string;
      host: string;
      port: number;
      txt: Record<string, string>;
    }[] = [];
    let stopped = 0;
    const host = await testHost({
      advertise: (service) => {
        advertised.push(service);
        return { stop: () => (stopped += 1) };
      },
    });
    const client = await connect(`ws://127.0.0.1:${host.port}/ws`);
    const { lan } = (await client.call("machines", "setLanAccess", {
      enabled: true,
    })) as MachineResults["setLanAccess"];
    const hostId = new MachineStore(host.db).primary()!.id;
    expect(advertised).toEqual([
      {
        name: hostname().replace(/\.local$/i, ""),
        host: `eta-${hostId.replaceAll("-", "").slice(0, 8)}.local`,
        port: lan.port,
        txt: { hostId },
      },
    ]);
    // Never the computer's own host name: the system answers for that one.
    expect(advertised[0]!.host).not.toBe(hostname());
    expect(stopped).toBe(0);

    await client.call("machines", "setLanAccess", { enabled: false });
    client.close();
    expect(stopped).toBe(1);
  });
});

describe("the Windows firewall in front of LAN access", () => {
  const behind = (answers: LanFirewallState[], held = false) => {
    const answered = Promise.withResolvers<void>();
    if (!held) answered.resolve();
    const calls: string[] = [];
    let current = answers[0]!;
    const db = openDatabase(":memory:");
    applyMigrations(db, loadMigrations());
    const access = new RemoteAccess({
      settings: new SettingStore(db),
      hostname: "127.0.0.1",
      port: () => 8787,
      hostId: () => "host-1",
      listen: ({ port }) => {
        calls.push("listen");
        return { port, stop: () => {} };
      },
      firewall: {
        state: async () => current,
        allow: async () => {
          calls.push("ask");
          await answered.promise;
          return (current = answers[1]!);
        },
      },
      changed: () => {},
      warn: () => {},
    });
    return { access, calls, answer: answered.resolve };
  };

  it("asks before the port opens, and opens it after a yes", async () => {
    const { access, calls } = behind(["blocked", "open"]);
    const { lan } = await access.setLanAccess({ enabled: true });
    expect(calls).toEqual(["ask", "listen"]);
    expect(lan).toMatchObject({ enabled: true, firewall: "open" });
  });

  it("stays off after a no", async () => {
    const { access, calls } = behind(["blocked", "blocked"]);
    const { lan } = await access.setLanAccess({ enabled: true });
    expect(calls).toEqual(["ask"]);
    expect(lan).toMatchObject({ enabled: false, firewall: "blocked" });
  });

  it("stays off when it was turned off while Windows was asking", async () => {
    const { access, calls, answer } = behind(["blocked", "open"], true);
    const on = access.setLanAccess({ enabled: true });
    await expect.poll(() => calls).toEqual(["ask"]);
    await access.setLanAccess({ enabled: false });
    answer();
    expect((await on).lan).toMatchObject({ enabled: false });
    expect(calls).toEqual(["ask"]);
  });

  it("turns on without asking where it cannot ask, and says why nothing gets in", async () => {
    const { access, calls } = behind(["no-desktop"]);
    const { lan } = await access.setLanAccess({ enabled: true });
    expect(calls).toEqual(["listen"]);
    expect(lan).toMatchObject({ enabled: true, firewall: "no-desktop" });
  });
});
