import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { tempDir } from "./support/host";
import { world } from "./support/world";

const PLUGIN = "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";

async function writeSkill(dir: string, name: string, body: string) {
  await mkdir(join(dir, name), { recursive: true });
  await writeFile(join(dir, name, "SKILL.md"), body);
}

it("conversations.skills exposes project, user, and enabled plugin skills for the conversation", async () => {
  const homeDir = await tempDir("skills-home-");
  const w = await world({ home: homeDir });
  const projectDir = await tempDir("skills-project-");
  await writeSkill(
    join(projectDir, ".agents", "skills"),
    "deploy-check",
    "---\nname: deploy-check\ndescription: Verify deployment readiness.\n---\n\nRun checks.\n",
  );
  await writeSkill(
    join(projectDir, ".agents", "skills"),
    "manual-only",
    "---\nname: manual-only\ndescription: Explicit user-only procedure.\ndisable-model-invocation: true\n---\n\nManual.\n",
  );

  await writeSkill(
    join(homeDir, ".agents", "skills"),
    "personal-notes",
    "---\nname: personal-notes\ndescription: Capture personal notes.\n---\n\nNotes.\n",
  );

  const enabledPluginDir = join(w.host.dataDir, "plugins", "enabled-pack");
  await mkdir(enabledPluginDir, { recursive: true });
  await writeFile(
    join(enabledPluginDir, "plugin.json"),
    JSON.stringify({ $schema: PLUGIN, name: "enabled-pack" }),
  );
  await writeSkill(
    join(enabledPluginDir, "skills"),
    "plugin-helper",
    "---\nname: plugin-helper\ndescription: Help from an enabled plugin.\n---\n\nPlugin.\n",
  );

  const disabledPluginDir = join(w.host.dataDir, "plugins", "disabled-pack");
  await mkdir(disabledPluginDir, { recursive: true });
  await writeFile(
    join(disabledPluginDir, "plugin.json"),
    JSON.stringify({ $schema: PLUGIN, name: "disabled-pack" }),
  );
  await writeSkill(
    join(disabledPluginDir, "skills"),
    "unused-plugin-skill",
    "---\nname: unused-plugin-skill\ndescription: Should not appear.\n---\n\nUnused.\n",
  );

  await w.client.call("plugins", "recheck", {});
  const agent = await w.agent("Ada");
  await w.client.call("agents", "update", {
    agentId: agent.id,
    plugins: ["enabled-pack"],
  });

  const project = await w.project({ path: projectDir });
  const conversation = await w.group(project.id, [agent.id]);

  const result = (await w.client.call("conversations", "skills", {
    conversationId: conversation.id,
  })) as {
    skills: Array<{ name: string; description: string; source?: string }>;
  };

  expect(result.skills).toEqual(
    expect.arrayContaining([
      {
        name: "deploy-check",
        description: "Verify deployment readiness.",
        source: "project",
      },
      {
        name: "manual-only",
        description: "Explicit user-only procedure.",
        source: "project",
      },
      {
        name: "personal-notes",
        description: "Capture personal notes.",
        source: "user",
      },
      {
        name: "plugin-helper",
        description: "Help from an enabled plugin.",
        source: "plugin",
      },
      expect.objectContaining({
        name: "artifact-report",
        source: "plugin",
      }),
    ]),
  );
  expect(result.skills.some((s) => s.name === "unused-plugin-skill")).toBe(
    false,
  );
});
