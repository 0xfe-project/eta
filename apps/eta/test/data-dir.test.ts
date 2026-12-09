import type {
  AgentView,
  ConversationSummary,
  MachineView,
  ProjectView,
} from "@eta/client-contracts";
import type { Subprocess } from "bun";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { FAKE_AGENT } from "@eta/runtime-acp/testing";
import { describe, expect, it } from "vitest";
import { claimHostProfile } from "../src/host-profile";
import { connect, until } from "./support/client";
import { tempDir } from "./support/host";

const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const probe = fileURLToPath(
  new URL("fixtures/task-git-identity.ts", import.meta.url),
);

// POSIX fixture: no inherited Git variables, service manager, external agents or credentials.
async function account() {
  const root = realpathSync(await tempDir("eta-instances-"));
  const home = join(root, "home");
  const bin = join(root, "bin");
  mkdirSync(home);
  mkdirSync(bin);
  for (const name of ["systemctl", "systemd-run", "launchctl", "tailscale"]) {
    writeFileSync(
      join(bin, name),
      name === "tailscale"
        ? "#!/bin/sh\nexit 1\n"
        : '#!/bin/sh\necho invoked >> "$HOME/service-calls"\nexit 1\n',
      { mode: 0o755 },
    );
  }
  const env = {
    HOME: home,
    PATH: [bin, "/usr/bin", "/bin"].join(delimiter),
    XDG_CONFIG_HOME: join(home, ".config"),
    // Source runs use Bun's transpiler; its cache is not part of the simulated account.
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: join(root, "bun-cache"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_DATE: "2000-01-01T00:00:00Z",
    GIT_COMMITTER_DATE: "2000-01-01T00:00:00Z",
  };
  const cli = (args: string[], extra: NodeJS.ProcessEnv = {}) =>
    spawnSync(process.execPath, [main, ...args], {
      env: { ...env, ...extra },
      cwd: root,
      encoding: "utf8",
      timeout: 15000,
    });
  return { root, home, env, cli };
}

describe.skipIf(process.platform === "win32")(
  "selecting a host data directory",
  () => {
    it("does not fall back on an empty selector, or change the account service from an isolated host", async () => {
      const { root, home, cli } = await account();
      expect(cli(["running"], { ETA_DATA_DIR: " " }).status).toBe(2);
      expect(cli(["--data-dir"]).status).toBe(2);
      expect(cli(["--data-dir", "isolated", "running"]).stdout.trim()).toBe(
        "null",
      );
      for (const action of [
        "install-service",
        "uninstall-service",
        "upgrade",
      ]) {
        const refused = cli(["--data-dir", "isolated", action]);
        expect(refused.status).toBe(1);
        expect(refused.stderr).toMatch(
          /default data directory|shared host program/,
        );
      }
      expect(existsSync(join(home, "service-calls"))).toBe(false);
      // A legacy command still discovers the default data, not the isolated instance's.
      const defaultRoot = join(home, ".eta");
      claimHostProfile(join(root, "isolated"));
      for (const [dir, from] of [
        [defaultRoot, "default-version"],
        [join(root, "isolated"), "other-version"],
      ] as const) {
        mkdirSync(dir, { recursive: true });
        writeFileSync(
          join(dir, "upgrade-status.json"),
          JSON.stringify({ id: "past", state: "done", from }),
        );
      }
      expect(cli(["upgrade", "--status"]).stdout).toContain("default-version");
      expect(
        cli(["upgrade", "--status"], { ETA_DATA_DIR: "isolated" }).stdout,
      ).toContain("other-version");
      const selected = join(root, "isolated");
      const env = { ETA_DATA_DIR: selected };
      const config = JSON.stringify({
        providers: [{ id: "isolated-provider" }],
      });
      writeFileSync(join(selected, "config.json"), config);
      writeFileSync(join(defaultRoot, "config.json"), "untouched");
      const bundle = join(root, "diagnostics.json");
      expect(cli(["diagnose", "--bundle", bundle], env).status).toBe(0);
      expect(JSON.parse(readFileSync(bundle, "utf8")).providers).toEqual([
        "isolated-provider",
      ]);
      expect(cli(["reset", "--yes"], env).status).toBe(0);
      expect(existsSync(join(selected, "config.json"))).toBe(false);
      const listed = JSON.parse(cli(["restore", "--json"], env).stdout);
      expect(cli(["restore", listed.resets[0].name, "--yes"], env).status).toBe(
        0,
      );
      expect(readFileSync(join(selected, "config.json"), "utf8")).toBe(config);
      expect(readFileSync(join(defaultRoot, "config.json"), "utf8")).toBe(
        "untouched",
      );
      expect(existsSync(join(home, "service-calls"))).toBe(false);
    }, 60_000);

    it("refuses to initialize or reset an unowned directory without touching its contents", async () => {
      const { root, home, cli, env } = await account();
      const repo = join(root, "existing project");
      const files = join(root, "unrelated data");
      mkdirSync(repo);
      mkdirSync(files);
      execFileSync("git", ["init", "-q", repo], { env });
      writeFileSync(join(files, "eta.sqlite"), "not an Eta database");
      const head = readFileSync(join(repo, ".git", "HEAD"), "utf8");
      for (const dir of [home, repo, files]) {
        writeFileSync(join(dir, "sentinel"), "must stay here");
        const before = readdirSync(dir).sort();
        for (const action of [
          ["--port", "0", "--no-llm", "--no-web"],
          ["reset", "--factory", "--yes"],
        ]) {
          const attempt = cli(["--data-dir", dir, ...action]);
          expect(attempt.status, attempt.stderr).toBe(1);
          expect(attempt.stderr).toContain(
            "Not a dedicated Eta data directory",
          );
          expect(readdirSync(dir).sort()).toEqual(before);
          expect(readFileSync(join(dir, "sentinel"), "utf8")).toBe(
            "must stay here",
          );
        }
      }
      expect(readFileSync(join(repo, ".git", "HEAD"), "utf8")).toBe(head);
    }, 60_000);

    it("runs two hosts with one HOME; group tasks inherit their original repository's Git identity", async () => {
      const { root, home, env, cli } = await account();
      const dirs = [
        join("Library", "Application Support", "Eta", "Jo's team"),
        "instance two",
      ];
      const hosts: Subprocess[] = [];
      const keys: Uint8Array[] = [];
      const tokens: string[] = [];
      const urls: string[] = [];
      const git = (cwd: string, ...args: string[]) =>
        execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
      const skills = join(home, ".agents", "skills");
      mkdirSync(join(skills, "shared"), { recursive: true });
      writeFileSync(
        join(skills, "shared", "SKILL.md"),
        "---\nname: shared\ndescription: shared by both instances\n---\nA shared skill.\n",
      );
      try {
        for (const [index, dir] of dirs.entries()) {
          const name = `team-${index}`;
          const selected = join(root, dir);
          const repo = join(home, name, "project");
          mkdirSync(repo, { recursive: true });
          writeFileSync(
            join(home, `.gitconfig-${name}`),
            `[user]\nname = ${name}\nemail = ${name}@example.invalid\n`,
          );
          git(
            home,
            "config",
            "--global",
            `includeIf.gitdir:~/${name}/.path`,
            `~/.gitconfig-${name}`,
          );
          git(repo, "init", "-q", "-b", "main");
          git(
            repo,
            "-c",
            "user.useConfigOnly=true",
            "commit",
            "--allow-empty",
            "-qm",
            "synthetic project",
          );
          const author = git(
            repo,
            "-c",
            "user.useConfigOnly=true",
            "var",
            "GIT_AUTHOR_IDENT",
          );
          const committer = git(
            repo,
            "-c",
            "user.useConfigOnly=true",
            "var",
            "GIT_COMMITTER_IDENT",
          );
          expect(author).toContain(`${name} <${name}@example.invalid>`);
          expect(committer).toContain(`${name} <${name}@example.invalid>`);
          const flags = index === 0 ? [] : ["--data-dir", dir];
          const selector = { ETA_DATA_DIR: dirs[0]! };
          const child = Bun.spawn(
            [
              process.execPath,
              main,
              ...flags,
              ...(index === 1 ? ["--desktop-owned"] : []),
              "--port",
              "0",
              "--no-web",
              "--no-llm",
              "--token-file",
              join(selected, "access-token"),
            ],
            {
              cwd: root,
              env: {
                ...env,
                ...selector,
                ...(index === 0
                  ? {
                      ETA_DESKTOP_SERVICE: "http://127.0.0.1:1",
                      ETA_DESKTOP_SERVICE_TOKEN: "synthetic",
                    }
                  : {}),
              },
              stdout: "ignore",
              stderr: "inherit",
            },
          );
          hosts.push(child);
          await until(
            () =>
              existsSync(join(selected, "running-host.json")) ||
              child.exitCode !== null,
          );
          expect(child.exitCode).toBeNull();
          mkdirSync(join(selected, "persona"), { recursive: true });
          writeFileSync(
            join(selected, "persona", `${name}.persona.md`),
            `Only for ${name}`,
          );
          const running = cli([...flags, "running", "--connection"], selector);
          expect(running.status, running.stderr).toBe(0);
          const { address, token } = JSON.parse(running.stdout) as {
            address: string;
            token: string;
          };
          expect(token).toBe(
            readFileSync(join(selected, "access-token"), "utf8").trim(),
          );
          tokens.push(token);
          keys.push(readFileSync(join(selected, "secret.key")));
          urls.push(address);
          const client = await connect(
            `${address.replace("http:", "ws:")}/ws`,
            { authorization: `Bearer ${token}` },
          );
          try {
            await client.hello();
            await expect(
              client.call("data", "maintain", { kind: "reset" }),
            ).rejects.toThrow(/Quit the desktop app/);
            expect(existsSync(join(selected, "maintenance-status.json"))).toBe(
              false,
            );
            expect((await fetch(`${address}/up`)).ok).toBe(true);
            const primary = client
              .section<MachineView[]>("machines", "list")!
              .find((m) => m.kind === "primary")!;
            expect(primary.home).toBe(home);
            expect(
              await client.call("skills", "list", {
                target: { machineId: primary.id, home, scope: "personal" },
                input: {},
              }),
            ).toMatchObject({
              result: {
                root: skills,
                entries: [expect.objectContaining({ name: "shared" })],
              },
            });
            const cards = (await client.call("personas", "reload", {
              cwd: home,
            })) as { cards: { id: string }[] };
            expect(cards.cards.map((card) => card.id)).toContain(name);
            expect(cards.cards.map((card) => card.id)).not.toContain(
              `team-${1 - index}`,
            );
            const scope = { kind: "global" };
            await client.call("mcp", "saveServer", {
              scope,
              server: { name, command: "unused" },
            });
            expect(
              await client.call("mcp", "servers", { scope }),
            ).toMatchObject({
              path: join(selected, "mcp.json"),
              servers: [expect.objectContaining({ name })],
            });
            const scratch = join(selected, "probe");
            mkdirSync(scratch);
            await client.call("acp", "save", {
              agent: {
                id: name,
                command: process.execPath,
                args: ["--preload", probe, FAKE_AGENT],
                env: { FAKE_ACP_DIR: scratch },
              },
            });
            expect(
              JSON.parse(readFileSync(join(selected, "acp.json"), "utf8"))
                .agents,
            ).toMatchObject([{ id: name }]);
            const { agent } = (await client.call("agents", "create", {
              name: "Worker",
              runtime: `acp.${name}`,
              machineId: primary.id,
            })) as { agent: AgentView };
            const { project } = (await client.call("projects", "create", {
              path: repo,
            })) as { project: ProjectView };
            const { conversation } = (await client.call(
              "conversations",
              "create",
              { projectId: project.id, agentIds: [agent.id], name },
            )) as { conversation: ConversationSummary };
            // No repeated project, workspace or identity selection. The real task runner on the
            // primary makes the linked checkout and launches this ACP agent there.
            const { tasks } = (await client.call("tasks", "create", {
              conversationId: conversation.id,
              tasks: [{ title: "Inspect identity", assignee: agent.id }],
            })) as { tasks: { number: number }[] };
            const report = join(scratch, "identity.json");
            await until(() => existsSync(report));
            expect(JSON.parse(readFileSync(report, "utf8"))).toEqual({
              cwd: join(
                selected,
                "worktrees",
                project.id,
                `task-${tasks[0]!.number}`,
              ),
              root: selected,
              home,
              author,
              committer,
            });
            expect(existsSync(join(selected, "eta.sqlite"))).toBe(true);
          } finally {
            client.close();
          }
        }
        expect(urls[0]).not.toBe(urls[1]);
        expect(keys[0]).not.toEqual(keys[1]);
        expect(tokens[0]).not.toBe(tokens[1]);
        expect((await fetch(`${urls[0]}/up`)).ok).toBe(true);
        expect(existsSync(join(home, ".eta"))).toBe(false);
      } finally {
        for (const child of hosts) child.kill("SIGTERM");
        await Promise.all(hosts.map((child) => child.exited));
      }
    }, 60_000);
  },
);
