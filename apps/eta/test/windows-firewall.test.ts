import type { FirewallReading } from "../src/machines/windows-firewall";
import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import {
  createWindowsFirewall,
  firewallState,
} from "../src/machines/windows-firewall";

const DOMAIN = 1;
const PRIVATE = 2;
const PUBLIC = 4;
const ANY = 256;

const allow = {
  action: 1,
  profiles: PRIVATE | DOMAIN,
  protocol: ANY,
  ports: null,
};
const reading = (over: Partial<FirewallReading>): FirewallReading => ({
  enabled: PRIVATE,
  session: 1,
  rules: [],
  ...over,
});

describe("what the Windows firewall does with other devices", () => {
  it("lets them in with a rule for this program, or with the firewall off", () => {
    expect(firewallState(reading({ rules: [allow] }))).toBe("open");
    expect(firewallState(reading({ enabled: 0 }))).toBe("open");
  });

  it("needs both the connection and the mDNS queries let through", () => {
    const tcp = { ...allow, protocol: 6, ports: "*" };
    const udp = { ...allow, protocol: 17, ports: "*" };
    expect(firewallState(reading({ rules: [tcp] }))).toBe("blocked");
    expect(firewallState(reading({ rules: [tcp, udp] }))).toBe("open");
  });

  it("is blocked without a rule, with one for other ports, and by a blocking rule beside an allowing one", () => {
    expect(firewallState(reading({}))).toBe("blocked");
    expect(
      firewallState(reading({ rules: [{ ...allow, ports: "5000" }] })),
    ).toBe("blocked");
    expect(
      firewallState(reading({ rules: [allow, { ...allow, action: 0 }] })),
    ).toBe("blocked");
  });

  it("cannot be asked for from a service", () => {
    expect(firewallState(reading({ session: 0 }))).toBe("no-desktop");
  });

  it("keeps a public network closed, unless a private one is open beside it", () => {
    expect(firewallState(reading({ enabled: PUBLIC, rules: [allow] }))).toBe(
      "public-network",
    );
    expect(
      firewallState(reading({ enabled: PUBLIC | PRIVATE, rules: [allow] })),
    ).toBe("open");
  });
});

describe("asking Windows to let the host through", () => {
  const decoded = (script: string) =>
    [...script.matchAll(/FromBase64String\('([^']*)'\)/g)].map((match) =>
      Buffer.from(match[1]!, "base64").toString("utf8"),
    );

  it("asks once for two devices, and answers with what the rules say after", async () => {
    const program = "C:\\Users\\O’Neil '; Remove-Item x\\eta-host.exe";
    const scripts: string[] = [];
    const firewall = createWindowsFirewall(program, async (script) => {
      scripts.push(script);
      return script.includes("RunAs")
        ? ""
        : JSON.stringify(reading({ rules: [allow] }));
    });
    expect(await Promise.all([firewall.allow(), firewall.allow()])).toEqual([
      "open",
      "open",
    ]);
    expect(scripts).toHaveLength(2);
    // The program's path is data in every script, whatever characters it has.
    expect(scripts.join("")).not.toContain("Remove-Item x");
    expect(decoded(scripts[1]!)).toEqual([program]);
  });

  it("is still blocked when the user says no", async () => {
    const firewall = createWindowsFirewall(
      "C:\\eta-host.exe",
      async (script) => {
        if (script.includes("RunAs")) throw new Error("canceled by the user");
        return JSON.stringify(reading({}));
      },
    );
    expect(await firewall.allow()).toBe("blocked");
  });
});
