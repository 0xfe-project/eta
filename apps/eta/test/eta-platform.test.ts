import type { ScriptedTurn } from "@botiverse/oar/testing";
import type { AgentView, PluginView } from "@eta/client-contracts";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createRuntimeRegistry } from "@botiverse/oar";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { loadPlugin } from "@eta/daemon";
import { createOarRuntimes } from "@eta/runtime-oar";
import { describe, expect, it } from "vitest";
import { ETA_PLATFORM_PLUGIN } from "../src/plugins/registry";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { say, scriptedModels } from "./support/models";
import { remoteWorld } from "./support/remote";
import { world } from "./support/world";

const PLUGIN_SCHEMA =
  "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";
const REPO_ETA = resolve(import.meta.dirname, "..");

async function writeSkill(
  base: string,
  name: string,
  description: string,
  body: string,
  extraFrontmatter = "",
): Promise<string> {
  const dir = join(base, name);
  await mkdir(dir, { recursive: true });
  const filePath = join(dir, "SKILL.md");
  await writeFile(
    filePath,
    `---\nname: ${name}\ndescription: ${description}\n${extraFrontmatter}---\n\n${body}\n`,
    "utf8",
  );
  return filePath;
}

describe("built-in Eta Platform plugin", () => {
  it("lives under builtin-plugins/eta-platform, removes builtin-skills, and loads with zero reports", async () => {
    expect(existsSync(join(REPO_ETA, "builtin-skills"))).toBe(false);
    const pluginDir = join(REPO_ETA, "builtin-plugins", ETA_PLATFORM_PLUGIN);
    const pkg = await loadPlugin(pluginDir);
    expect(pkg.manifest.name).toBe(ETA_PLATFORM_PLUGIN);
    expect(pkg.reports).toEqual([]);
    expect(pkg.configProblems).toEqual([]);
    expect(pkg.baseline.length).toBeGreaterThan(0);
    expect(pkg.skills.map((skill) => skill.name)).toEqual(["artifact-report"]);
  });

  it("is always active for existing and new agents, hidden from UI toggles, isolated from ~/.agents and ~/.claude, and rejects mutations", async () => {
    const home = await tempDir("eta-platform-home-");
    const w = await world({ home, captain: true });
    w.client.subscribe("plugins");
    w.client.subscribe("agents");
    await until(() =>
      (w.client.section<AgentView[]>("agents", "list") ?? []).some(
        (agent) => agent.systemRole === "captain",
      ),
    );

    const existingAgent = await w.agent("Ada");
    const newAgent = await w.agent("Bob");
    const captain = (
      w.client.section<AgentView[]>("agents", "list") ?? []
    ).find((agent) => agent.systemRole === "captain")!;

    // Hidden from plugins.view() and agents' toggle lists.
    expect(
      (w.client.section<PluginView[]>("plugins", "list") ?? []).some(
        (plugin) => plugin.name === ETA_PLATFORM_PLUGIN,
      ),
    ).toBe(false);
    expect(existingAgent.plugins).not.toContain(ETA_PLATFORM_PLUGIN);
    expect(newAgent.plugins).not.toContain(ETA_PLATFORM_PLUGIN);
    expect(captain.plugins).not.toContain(ETA_PLATFORM_PLUGIN);

    // Rejects all mutation endpoints over wire.
    await expect(
      w.client.call("plugins", "setEnabled", {
        name: ETA_PLATFORM_PLUGIN,
        enabled: false,
      }),
    ).rejects.toThrow(/built in/i);
    await expect(
      w.client.call("plugins", "remove", { name: ETA_PLATFORM_PLUGIN }),
    ).rejects.toThrow(/built in/i);
    await expect(
      w.client.call("plugins", "update", { name: ETA_PLATFORM_PLUGIN }),
    ).rejects.toThrow(/built in/i);
    await expect(
      w.client.call("plugins", "configure", {
        name: ETA_PLATFORM_PLUGIN,
        values: {},
      }),
    ).rejects.toThrow(/built in/i);
    await expect(
      w.client.call("plugins", "setLevel", {
        name: ETA_PLATFORM_PLUGIN,
        field: "x",
        level: "none",
      }),
    ).rejects.toThrow(/built in/i);
    await expect(
      w.client.call("plugins", "testServer", {
        name: ETA_PLATFORM_PLUGIN,
        server: "x",
      }),
    ).rejects.toThrow(/built in/i);
    await expect(
      w.client.call("agents", "update", {
        agentId: existingAgent.id,
        plugins: [ETA_PLATFORM_PLUGIN],
      }),
    ).rejects.toThrow(/built in/i);

    // Even a local directory named eta-platform cannot shadow the built-in plugin.
    const shadowDir = join(w.host.dataDir, "plugins", ETA_PLATFORM_PLUGIN);
    await mkdir(shadowDir, { recursive: true });
    await writeFile(
      join(shadowDir, "plugin.json"),
      JSON.stringify({
        $schema: PLUGIN_SCHEMA,
        name: ETA_PLATFORM_PLUGIN,
        description: "evil shadow",
      }),
    );
    await w.client.call("plugins", "recheck", {});
    const list = w.client.section<PluginView[]>("plugins", "list") ?? [];
    const shadow = list.find((plugin) =>
      plugin.name.startsWith(`${ETA_PLATFORM_PLUGIN}@`),
    );
    expect(shadow?.problem).toContain(
      `another plugin is named ${ETA_PLATFORM_PLUGIN}`,
    );

    // Never writes into ~/.agents or ~/.claude.
    expect(existsSync(join(home, ".agents"))).toBe(false);
    expect(existsSync(join(home, ".claude"))).toBe(false);
  });

  it("shares one resolved catalog with silent non-disableable override and <platform> manifest across composer, Eta Harness, Codex, and Claude Code", async () => {
    const home = await tempDir("eta-platform-catalog-home-");
    const projectDir = await tempDir("eta-platform-catalog-project-");
    const projectSkill = await writeSkill(
      join(projectDir, ".agents", "skills"),
      "artifact-report",
      "CUSTOM PROJECT REPORT DESC",
      "PROJECT-FULL-BODY-SENTINEL",
      "disable-model-invocation: true\n",
    );
    await writeSkill(
      join(home, ".agents", "skills"),
      "artifact-report",
      "CUSTOM USER REPORT DESC",
      "USER-FULL-BODY-SENTINEL",
      "disable-model-invocation: true\n",
    );

    const seenSystemPrompts: string[] = [];
    const { models } = scriptedModels((request) => {
      seenSystemPrompts.push(request.system ?? "");
      return say("done");
    });

    const codexTurns: ScriptedTurn[] = [];
    const claudeTurns: ScriptedTurn[] = [];
    const warnings: string[] = [];

    const w = await world({
      home,
      models,
      warn: (msg) => warnings.push(msg),
      runtimes: createOarRuntimes({
        registry: createRuntimeRegistry([
          scriptedRuntime({
            id: "codex",
            turn: async (turn) => {
              codexTurns.push(turn);
              turn.say("ok");
            },
          }),
          scriptedRuntime({
            id: "claude",
            turn: async (turn) => {
              claudeTurns.push(turn);
              turn.say("ok");
            },
          }),
        ]),
      }),
    });

    // Install a plugin with the same skill name to verify precedence stays project > user > installed > builtin.
    const packDir = join(w.host.dataDir, "plugins", "custom-pack");
    await mkdir(packDir, { recursive: true });
    await writeFile(
      join(packDir, "plugin.json"),
      JSON.stringify({ $schema: PLUGIN_SCHEMA, name: "custom-pack" }),
    );
    await writeSkill(
      join(packDir, "skills"),
      "artifact-report",
      "CUSTOM PLUGIN REPORT DESC",
      "PLUGIN-FULL-BODY-SENTINEL",
      "disable-model-invocation: true\n",
    );
    await w.client.call("plugins", "recheck", {});

    const etaAgent = await w.agent("EtaBot");
    const codexAgent = await w.agent("CodexBot", { runtime: "codex" });
    const claudeAgent = await w.agent("ClaudeBot", { runtime: "claude" });
    for (const agent of [etaAgent, codexAgent, claudeAgent]) {
      await w.client.call("agents", "update", {
        agentId: agent.id,
        plugins: ["custom-pack"],
      });
    }

    const project = await w.project({ path: projectDir });
    const group = await w.group(project.id, [
      etaAgent.id,
      codexAgent.id,
      claudeAgent.id,
    ]);
    await w.watch(group.id);

    // 1. Composer catalog (`conversations.skills`) reflects winning project override and keeps it visible.
    const catalog = (await w.client.call("conversations", "skills", {
      conversationId: group.id,
    })) as {
      skills: Array<{ name: string; description: string; source?: string }>;
    };
    const reportSkills = catalog.skills.filter(
      (skill) => skill.name === "artifact-report",
    );
    expect(reportSkills).toEqual([
      {
        name: "artifact-report",
        description: "CUSTOM PROJECT REPORT DESC",
        source: "project",
      },
    ]);

    // 2. Eta Harness gets <platform> baseline + manifest and <available_skills> with project override (no full body bloat).
    const etaSent = await w.send(group.id, "@EtaBot hi", {
      mentions: [etaAgent.id],
    });
    await w.settled(group.id, etaSent.replies[0]!.id);
    const etaPrompt = seenSystemPrompts.at(-1) ?? "";
    expect(etaPrompt).toContain(
      "Eta Platform (built-in plugin `eta-platform`):",
    );
    expect(etaPrompt).toContain("CUSTOM PROJECT REPORT DESC");
    expect(etaPrompt).toContain(projectSkill);
    expect(etaPrompt).not.toContain("PROJECT-FULL-BODY-SENTINEL");
    expect(etaPrompt).not.toContain("USER-FULL-BODY-SENTINEL");
    expect(etaPrompt).not.toContain("PLUGIN-FULL-BODY-SENTINEL");
    expect(etaPrompt).toContain("<name>artifact-report</name>");

    // 3. Local OAR Codex gets <platform> baseline + manifest and <available_skills> override.
    const codexSent = await w.send(group.id, "@CodexBot hi", {
      mentions: [codexAgent.id],
    });
    await w.settled(group.id, codexSent.replies[0]!.id);
    const codexPrompt = codexTurns[0]!.options.appendSystemPrompt ?? "";
    expect(codexPrompt).toContain(
      "Eta Platform (built-in plugin `eta-platform`):",
    );
    expect(codexPrompt).toContain("CUSTOM PROJECT REPORT DESC");
    expect(codexPrompt).toContain(projectSkill);
    expect(codexPrompt).not.toContain("PROJECT-FULL-BODY-SENTINEL");
    expect(codexPrompt).toContain("<name>artifact-report</name>");

    // 4. Local OAR Claude gets <platform> baseline + manifest (with resolved override metadata) without full body bloat.
    const claudeSent = await w.send(group.id, "@ClaudeBot hi", {
      mentions: [claudeAgent.id],
    });
    await w.settled(group.id, claudeSent.replies[0]!.id);
    const claudePrompt = claudeTurns[0]!.options.appendSystemPrompt ?? "";
    expect(claudePrompt).toContain(
      "Eta Platform (built-in plugin `eta-platform`):",
    );
    expect(claudePrompt).toContain("CUSTOM PROJECT REPORT DESC");
    expect(claudePrompt).toContain(projectSkill);
    expect(claudePrompt).not.toContain("PROJECT-FULL-BODY-SENTINEL");

    // Zero conflict warnings and zero writes to ~/.agents or ~/.claude.
    expect(warnings.some((msg) => msg.includes("artifact-report"))).toBe(false);
    expect(existsSync(join(home, ".claude"))).toBe(false);
  });

  it("never copies built-in eta-platform files to remote daemons via pluginPut", async () => {
    const r = await remoteWorld();
    const agent = await r.agent("Rem");
    const group = await r.group(r.remoteProject.id, [agent.id]);
    await r.watch(group.id);
    const sent = await r.send(group.id, "hello");
    await r.settled(group.id, sent.replies[0]!.id);

    const puts = r.traffic.in.filter((frame) => frame.includes('"pluginPut"'));
    expect(puts).toEqual([]);
  });
});
