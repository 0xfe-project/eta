/**
 * Reading `~/.ssh/config` for deployment targets: aliases, inherited parameters, Includes, and
 * the things that must never be offered to `ssh` as a target.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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
          `Include ../config\nHost laptop\n  User alice\n  HostName laptop.local\n`,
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
});
