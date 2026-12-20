import type { MachineResults } from "@eta/client-contracts";
import type { WireListener } from "@eta/server";
import type { NetworkInterfaceInfo } from "node:os";
import { readFile, writeFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import {
  verifyHostRelocateProof,
  WELL_KNOWN_HOST_PATH,
} from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import { createAccess } from "../src/access";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { RemoteAccess } from "../src/machines/remote-access";
import { MachineStore } from "../src/machines/store";
import { SettingStore } from "../src/settings/store";
import { connect } from "./support/client";
import { tempDir, testHost } from "./support/host";

const NONCE_A =
  "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const NONCE_B =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function memorySettings(): SettingStore {
  const db = openDatabase(":memory:");
  applyMigrations(db, loadMigrations());
  return new SettingStore(db);
}

function iface(address: string, family: "IPv4" | "IPv6"): NetworkInterfaceInfo {
  return family === "IPv4"
    ? {
        address,
        netmask: "255.255.255.0",
        family,
        mac: "00:11:22:33:44:55",
        internal: false,
        cidr: `${address}/24`,
      }
    : {
        address,
        netmask: "ffff:ffff:ffff:ffff::",
        family,
        mac: "00:11:22:33:44:55",
        internal: false,
        cidr: `${address}/64`,
        scopeid: 0,
      };
}

describe("/.well-known/eta/host relocation proof endpoint", () => {
  it("returns strictly { hostId } without nonce and on ungated hosts even with a valid nonce", async () => {
    const host = await testHost();
    const origin = `http://127.0.0.1:${host.port}`;
    const hostId = new MachineStore(host.db).primary()!.id;

    const noNonce = (await (
      await fetch(`${origin}${WELL_KNOWN_HOST_PATH}`)
    ).json()) as Record<string, unknown>;
    expect(noNonce).toEqual({ hostId });
    expect(Object.keys(noNonce)).toEqual(["hostId"]);

    const head = await fetch(
      `${origin}${WELL_KNOWN_HOST_PATH}?nonce=${NONCE_A}`,
      {
        method: "HEAD",
      },
    );
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");

    const ungatedWithNonce = (await (
      await fetch(`${origin}${WELL_KNOWN_HOST_PATH}?nonce=${NONCE_A}`)
    ).json()) as Record<string, unknown>;
    expect(ungatedWithNonce).toEqual({ hostId });
    expect(Object.keys(ungatedWithNonce)).toEqual(["hostId"]);
  });

  it("emits an origin-bound proof for valid local Hosts on a gated host, updates on rotation, and refuses invalid inputs", async () => {
    const dir = await tempDir("eta-relocate-");
    const tokenFile = join(dir, "token");
    const initialToken = "initial-relocate-token-123456";
    await writeFile(tokenFile, `${initialToken}\n`, { mode: 0o600 });

    const host = await testHost({
      dataDir: dir,
      tokenFile,
      publicUrl: "https://eta.example.com",
    });
    const hostId = new MachineStore(host.db).primary()!.id;
    const primaryOrigin = `http://127.0.0.1:${host.port}`;

    // Without nonce on gated host: strictly { hostId }.
    const plain = (await (
      await fetch(`${primaryOrigin}${WELL_KNOWN_HOST_PATH}`)
    ).json()) as Record<string, unknown>;
    expect(Object.keys(plain)).toEqual(["hostId"]);

    // Valid nonce on 127.0.0.1 and localhost.
    for (const hostHeader of [
      `127.0.0.1:${host.port}`,
      `localhost:${host.port}`,
    ]) {
      const body = (await (
        await fetch(
          `${primaryOrigin}${WELL_KNOWN_HOST_PATH}?nonce=${NONCE_A}`,
          {
            headers: { host: hostHeader },
          },
        )
      ).json()) as { hostId: string; proof?: string };
      expect(body.hostId).toBe(hostId);
      expect(
        verifyHostRelocateProof({
          token: initialToken,
          hostId,
          origin: `http://${hostHeader}`,
          nonce: NONCE_A,
          proof: body.proof,
        }),
      ).toBe(true);
    }

    // Valid nonce via configured --public-url and x-forwarded-proto: https.
    const pubBody = (await (
      await fetch(`${primaryOrigin}${WELL_KNOWN_HOST_PATH}?nonce=${NONCE_A}`, {
        headers: {
          host: "eta.example.com",
          "x-forwarded-proto": "https",
        },
      })
    ).json()) as { hostId: string; proof?: string };
    expect(
      verifyHostRelocateProof({
        token: initialToken,
        hostId,
        origin: "https://eta.example.com",
        nonce: NONCE_A,
        proof: pubBody.proof,
      }),
    ).toBe(true);

    // Enable LAN access and verify LAN port accepts local interface IP and eta-<id8>.local.
    const client = await connect(`ws://127.0.0.1:${host.port}/ws`, {
      "x-eta-token": initialToken,
    });
    try {
      const { lan } = (await client.call("machines", "setLanAccess", {
        enabled: true,
      })) as MachineResults["setLanAccess"];
      const lanPort = lan.port!;
      const lanHostName = `eta-${hostId
        .replace(/[^a-z0-9]/gi, "")
        .slice(0, 8)
        .toLowerCase()}.local`;
      const ipv4 = Object.values(networkInterfaces())
        .flatMap((entries) => entries ?? [])
        .find((entry) => !entry.internal && entry.family === "IPv4")?.address;
      const validLanHosts = [
        `${lanHostName}:${lanPort}`,
        ...(ipv4 === undefined ? [] : [`${ipv4}:${lanPort}`]),
      ];

      for (const hostHeader of validLanHosts) {
        const res = await fetch(
          `http://127.0.0.1:${lanPort}${WELL_KNOWN_HOST_PATH}?nonce=${NONCE_B}`,
          { headers: { host: hostHeader } },
        );
        const body = (await res.json()) as { hostId: string; proof?: string };
        expect(body.hostId).toBe(hostId);
        expect(
          verifyHostRelocateProof({
            token: initialToken,
            hostId,
            origin: `http://${hostHeader}`,
            nonce: NONCE_B,
            proof: body.proof,
          }),
        ).toBe(true);
      }

      // Forged Host headers and wrong ports never receive proof.
      for (const forgedHost of [
        `192.0.2.99:${lanPort}`,
        `evil.example:${lanPort}`,
        `127.0.0.1:${lanPort + 1}`,
      ]) {
        const res = await fetch(
          `http://127.0.0.1:${lanPort}${WELL_KNOWN_HOST_PATH}?nonce=${NONCE_B}`,
          { headers: { host: forgedHost } },
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as Record<string, unknown>;
        expect(Object.keys(body)).toEqual(["hostId"]);
      }

      // Invalid, short, non-hex, and duplicate nonces never receive proof.
      for (const query of [
        "?nonce=short",
        `?nonce=${"z".repeat(64)}`,
        `?nonce=${NONCE_A}&nonce=${NONCE_B}`,
      ]) {
        const res = await fetch(
          `http://127.0.0.1:${lanPort}${WELL_KNOWN_HOST_PATH}${query}`,
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as Record<string, unknown>;
        expect(Object.keys(body)).toEqual(["hostId"]);
      }

      // Token rotation updates subsequent proofs immediately.
      const rotated = (await client.call(
        "machines",
        "rotateAccessToken",
        {},
      )) as MachineResults["rotateAccessToken"];
      const diskToken = (await readFile(tokenFile, "utf8")).trim();
      expect(rotated.accessToken).toBe(diskToken);
      const afterRotate = (await (
        await fetch(
          `http://127.0.0.1:${lanPort}${WELL_KNOWN_HOST_PATH}?nonce=${NONCE_A}`,
        )
      ).json()) as { hostId: string; proof?: string };
      expect(
        verifyHostRelocateProof({
          token: initialToken,
          hostId,
          origin: `http://127.0.0.1:${lanPort}`,
          nonce: NONCE_A,
          proof: afterRotate.proof,
        }),
      ).toBe(false);
      expect(
        verifyHostRelocateProof({
          token: diskToken,
          hostId,
          origin: `http://127.0.0.1:${lanPort}`,
          nonce: NONCE_A,
          proof: afterRotate.proof,
        }),
      ).toBe(true);
    } finally {
      client.close();
    }
  });
});

describe("remoteAccess.resolveProofOrigin and gate-before-listen ordering", () => {
  it("validates IPv4, IPv6, cross-port loopback, wildcard, and forwarded proto rules", async () => {
    const interfaces = {
      en0: [
        iface("192.168.1.7", "IPv4"),
        iface("fe80::1", "IPv6"),
        iface("fd7a:115c:a1e0::1", "IPv6"),
      ],
    };
    const ra = new RemoteAccess({
      settings: memorySettings(),
      hostname: "127.0.0.1",
      port: () => 8787,
      hostId: () => "host-1",
      listen: () => ({ port: 8788, stop: () => {} }) satisfies WireListener,
      changed: () => {},
      warn: () => {},
    });
    await ra.setLanAccess({ enabled: true });

    const req = (url: string, headers?: Record<string, string>) =>
      new Request(url, headers === undefined ? undefined : { headers });

    // LAN listener (port 8788, 0.0.0.0) accepts local IPv4, IPv6, and loopback.
    expect(
      ra.resolveProofOrigin(
        req(`http://192.168.1.7:8788${WELL_KNOWN_HOST_PATH}`),
        interfaces,
      ),
    ).toBe("http://192.168.1.7:8788");
    expect(
      ra.resolveProofOrigin(
        req(`http://[fd7a:115c:a1e0::1]:8788${WELL_KNOWN_HOST_PATH}`),
        interfaces,
      ),
    ).toBe("http://[fd7a:115c:a1e0::1]:8788");
    expect(
      ra.resolveProofOrigin(
        req(`http://[fe80::1]:8788${WELL_KNOWN_HOST_PATH}`),
        interfaces,
      ),
    ).toBe("http://[fe80::1]:8788");
    expect(
      ra.resolveProofOrigin(
        req(`http://127.0.0.1:8788${WELL_KNOWN_HOST_PATH}`, {
          host: "[FD7A:115C:A1E0:0:0:0:0:1]:8788",
        }),
        interfaces,
      ),
    ).toBe("http://[fd7a:115c:a1e0::1]:8788");

    // Loopback-only primary port (8787) refuses LAN IP (prevents cross-port signing).
    expect(
      ra.resolveProofOrigin(
        req(`http://192.168.1.7:8787${WELL_KNOWN_HOST_PATH}`),
        interfaces,
      ),
    ).toBeUndefined();
    expect(
      ra.resolveProofOrigin(
        req(`http://127.0.0.1:8787${WELL_KNOWN_HOST_PATH}`),
        interfaces,
      ),
    ).toBe("http://127.0.0.1:8787");

    // Non-listening port, wildcard Host, forged X-Forwarded-Proto, and attacker IP rejected.
    expect(
      ra.resolveProofOrigin(
        req(`http://192.168.1.7:9999${WELL_KNOWN_HOST_PATH}`),
        interfaces,
      ),
    ).toBeUndefined();
    expect(
      ra.resolveProofOrigin(
        req(`http://0.0.0.0:8788${WELL_KNOWN_HOST_PATH}`),
        interfaces,
      ),
    ).toBeUndefined();
    expect(
      ra.resolveProofOrigin(
        req(`http://[::]:8788${WELL_KNOWN_HOST_PATH}`),
        interfaces,
      ),
    ).toBeUndefined();
    expect(
      ra.resolveProofOrigin(
        req(`http://192.168.1.7:8788${WELL_KNOWN_HOST_PATH}`, {
          "x-forwarded-proto": "https",
        }),
        interfaces,
      ),
    ).toBeUndefined();
    expect(
      ra.resolveProofOrigin(
        req(`http://192.168.1.99:8788${WELL_KNOWN_HOST_PATH}`),
        interfaces,
      ),
    ).toBeUndefined();
  });

  it("arms the token gate before binding 0.0.0.0 in setLanAccess and restoreLanAccess, and rolls back on bind failure", async () => {
    const settings = memorySettings();
    const dataDir = await tempDir("eta-gate-order-");
    const access = createAccess({ hostname: "127.0.0.1", dataDir });
    const observed: { gated: boolean; hasToken: boolean }[] = [];
    let shouldFail = true;

    const ra = new RemoteAccess({
      settings,
      hostname: "127.0.0.1",
      port: () => 8787,
      hostId: () => "host-1",
      access,
      listen: () => {
        observed.push({
          gated: access.gated,
          hasToken: access.token !== undefined,
        });
        if (shouldFail) throw new Error("EADDRINUSE");
        return { port: 8788, stop: () => {} };
      },
      changed: () => {},
      warn: () => {},
    });

    // setLanAccess bind failure: gate was armed during bind attempt, then rolled back.
    expect(access.gated).toBe(false);
    const failed = await ra.setLanAccess({ enabled: true });
    expect(failed.lan.enabled).toBe(false);
    expect(observed[0]).toEqual({ gated: true, hasToken: true });
    expect(access.gated).toBe(false);

    // setLanAccess bind success: gate was armed during bind attempt and stays on.
    shouldFail = false;
    const enabled = await ra.setLanAccess({ enabled: true });
    expect(enabled.lan.enabled).toBe(true);
    expect(observed[1]).toEqual({ gated: true, hasToken: true });
    expect(access.gated).toBe(true);

    // restoreLanAccess bind failure: gate was armed during bind attempt, then rolled back.
    const restoreFailSettings = memorySettings();
    restoreFailSettings.set("remote.lan", { enabled: true, port: 8788 });
    const restoreFailAccess = createAccess({
      hostname: "127.0.0.1",
      dataDir: await tempDir("eta-restore-fail-"),
    });
    const restoreFailEvents: { gated: boolean; hasToken: boolean }[] = [];
    const raRestoreFail = new RemoteAccess({
      settings: restoreFailSettings,
      hostname: "127.0.0.1",
      port: () => 8787,
      hostId: () => "host-1",
      access: restoreFailAccess,
      listen: () => {
        restoreFailEvents.push({
          gated: restoreFailAccess.gated,
          hasToken: restoreFailAccess.token !== undefined,
        });
        throw new Error("EADDRINUSE");
      },
      changed: () => {},
      warn: () => {},
    });
    raRestoreFail.restoreLanAccess();
    expect(restoreFailEvents).toEqual([{ gated: true, hasToken: true }]);
    expect(restoreFailAccess.gated).toBe(false);

    // restoreLanAccess bind success: gate was armed during bind attempt and stays on.
    const restoreOkSettings = memorySettings();
    restoreOkSettings.set("remote.lan", { enabled: true, port: 8788 });
    const restoreOkAccess = createAccess({
      hostname: "127.0.0.1",
      dataDir: await tempDir("eta-restore-ok-"),
    });
    const restoreOkEvents: { gated: boolean; hasToken: boolean }[] = [];
    const raRestoreOk = new RemoteAccess({
      settings: restoreOkSettings,
      hostname: "127.0.0.1",
      port: () => 8787,
      hostId: () => "host-1",
      access: restoreOkAccess,
      listen: () => {
        restoreOkEvents.push({
          gated: restoreOkAccess.gated,
          hasToken: restoreOkAccess.token !== undefined,
        });
        return { port: 8788, stop: () => {} };
      },
      changed: () => {},
      warn: () => {},
    });
    raRestoreOk.restoreLanAccess();
    expect(restoreOkEvents).toEqual([{ gated: true, hasToken: true }]);
    expect(restoreOkAccess.gated).toBe(true);
  });
});
