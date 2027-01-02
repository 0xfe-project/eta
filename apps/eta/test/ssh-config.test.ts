/**
 * Reading `~/.ssh/config` for deployment targets: aliases, inherited parameters, Includes, and
 * the things that must never be offered to `ssh` as a target.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { readSshConfigHosts } from "../src/machines/ssh-config";
import { tempDir } from "./support/host";

async function withConfig(text: string, extra?: (dir: string) => void) {
  const home = await tempDir("eta-ssh-home-");
  const dir = join(home, ".ssh");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "config"), text);
  extra?.(dir);
  return await readSshConfigHosts(home);
}

describe("reading ~/.ssh/config", () => {
  it("is unavailable with a reason when there is no config", async () => {
    const home = await tempDir("eta-ssh-home-");
    const found = await readSshConfigHosts(home);
    expect(found.available).toBe(false);
    expect(found.reason).toMatch(/No ~\/\.ssh\/config/);
    expect(found.hosts).toEqual([]);
  });

  it("lists concrete aliases with their effective HostName, User and Port", async () => {
    const found = await withConfig(`
# a comment
Host build-box
  HostName 10.0.0.7
  IdentityFile ~/.ssh/id_ed25519

Host gpu = gpu.internal
  User cuda
  Port = 2200
  HostName %h.example.org

Host *
  User deploy
  Port 2222
`);
    expect(found.available).toBe(true);
    expect(found.hosts).toEqual([
      {
        alias: "build-box",
        hostname: "10.0.0.7",
        user: "deploy",
        port: 2222,
      },
      {
        alias: "gpu",
        hostname: "gpu.example.org",
        user: "cuda",
        port: 2200,
      },
      {
        alias: "gpu.internal",
        hostname: "gpu.internal.example.org",
        user: "cuda",
        port: 2200,
      },
    ]);
  });

  it("follows OpenSSH's first-value-wins rule and negated Host patterns", async () => {
    const found = await withConfig(`
Host dev
  User first
  Port 2022

Host *
  User second
  Port 22

Host dev
  User third
  Port 2222

Host !dev dev*
  IdentityFile ~/.ssh/dev-key
`);
    expect(found.hosts).toEqual([
      { alias: "dev", hostname: null, user: "first", port: 2022 },
    ]);
  });

  it("resolves Include relative to the config directory, ignores duplicates and cycles", async () => {
    const found = await withConfig(
      `
Include conf.d/*.conf
Host main
  User main-user
`,
      (dir) => {
        const included = join(dir, "conf.d");
        mkdirSync(included, { recursive: true });
        writeFileSync(
          join(included, "a.conf"),
          `Include config\nHost laptop\n  User alice\n  HostName laptop.local\n`,
        );
        writeFileSync(join(included, "b.conf"), `Host edge\n  Port 4422\n`);
      },
    );
    expect(found.hosts.map((host) => host.alias)).toEqual([
      "laptop",
      "edge",
      "main",
    ]);
    expect(found.hosts[0]).toEqual({
      alias: "laptop",
      hostname: "laptop.local",
      user: "alice",
      port: null,
    });
  });

  it("skips Match blocks and anything ssh could read as an option", async () => {
    const found = await withConfig(`
Host safe
  User alice
Match host unsafe
  HostName injected.example
Host -oProxyCommand=calc
  User bob
Host *
  HostName shared.example
`);
    expect(found.hosts).toEqual([
      { alias: "safe", hostname: "shared.example", user: "alice", port: null },
    ]);
  });

  it("only offers valid aliases and never evaluates Match or imports its targets", async () => {
    const found = await withConfig(
      `
Host *.lab !excluded.lab
  User runner
Host "build.lab" excluded.lab build.lab # repeated
  User fallback
Match exec "exit 0"
  Include hidden
  Port 2222
Host -oProxyCommand=calc !ignored ? [ab] "two words" user@box
Host = after
  Port 65536
`,
      (dir) => writeFileSync(join(dir, "hidden"), "Host hidden\n"),
    );
    expect(found.hosts).toEqual([
      { alias: "build.lab", hostname: null, user: "runner", port: null },
      { alias: "excluded.lab", hostname: null, user: "fallback", port: null },
      { alias: "after", hostname: null, user: null, port: null },
    ]);
  });

  it("resolves quoted and nested Includes from ~/.ssh and scopes per-host defaults", async () => {
    const found = await withConfig(
      `
Include "conf.d/shared hosts"
Host local
  Include defaults
Host another
  User someone
`,
      (dir) => {
        mkdirSync(join(dir, "conf.d"));
        writeFileSync(join(dir, "conf.d", "shared hosts"), "Include common\n");
        writeFileSync(
          join(dir, "common"),
          'hOsT "test"\n  HostName = %h.example\n',
        );
        writeFileSync(join(dir, "defaults"), "User deploy\nHost hidden\n");
      },
    );
    expect(found.hosts).toEqual([
      { alias: "test", hostname: "test.example", user: null, port: null },
      { alias: "local", hostname: null, user: "deploy", port: null },
      { alias: "another", hostname: null, user: "someone", port: null },
    ]);
  });

  it("limits the include depth, number of files and number of unique hosts", async () => {
    const nested = await withConfig("Include file1\n", (dir) => {
      for (let i = 1; i <= 6; i++)
        writeFileSync(
          join(dir, `file${i}`),
          `Include file${i + 1}\nHost box${i}\n`,
        );
    });
    expect(nested.hosts.map((h) => h.alias)).toEqual([
      "box5",
      "box4",
      "box3",
      "box2",
      "box1",
    ]);
    const many = await withConfig("Include *.conf\n", (dir) => {
      for (let i = 0; i < 66; i++)
        writeFileSync(join(dir, `${i}.conf`), `Host node${i}\n`);
    });
    expect(many.hosts).toHaveLength(64);
    const hosts = await withConfig(
      Array.from({ length: 501 }, (_, i) => `Host node${i}\n`).join(""),
    );
    expect(hosts.hosts).toHaveLength(500);
    expect(hosts.hosts.at(-1)?.alias).toBe("node499");
  });

  it("skips oversized includes and returns no targets for oversized or malformed configs", async () => {
    const large = "#".repeat(1024 * 1024 + 1);
    const found = await withConfig("Include large\nHost local\n", (dir) =>
      writeFileSync(join(dir, "large"), large),
    );
    expect(found.hosts.map((h) => h.alias)).toEqual(["local"]);
    expect(await withConfig(large)).toMatchObject({
      available: false,
      hosts: [],
    });
    expect(await withConfig('Host "unclosed\n')).toMatchObject({
      available: false,
      hosts: [],
    });
  });

  it("falls back to manual entry when the host has no ssh executable", async () => {
    vi.stubEnv("PATH", await tempDir("eta-empty-path-"));
    try {
      expect(await withConfig("Host dev\n")).toMatchObject({
        available: false,
        reason: expect.stringContaining("SSH"),
        hosts: [],
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
