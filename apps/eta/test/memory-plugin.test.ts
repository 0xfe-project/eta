/**
 * Tests for the `memory` governance product plugin (`settings`, `setSettings`,
 * `inspect`, `consolidate`, `archive`, `restore`).
 */
import type {
  MemoryConsolidateResultView,
  MemoryGovernanceSettings,
  MemoryInspectResult,
} from "@eta/client-contracts";
import type { Database } from "bun:sqlite";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AgentStore } from "../src/agents/store";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";
import { MachineStore } from "../src/machines/store";
import { memoryPlugin } from "../src/memory/plugin";
import { memorySettings } from "../src/memory/settings";
import { ProjectStore } from "../src/projects/store";
import { SettingStore } from "../src/settings/store";
import { until } from "./support/client";
import { tempDir } from "./support/host";

const openDbs: Database[] = [];
afterEach(() => {
  for (const db of openDbs.splice(0)) db.close();
});

function fakeWire() {
  const handlers = new Map<
    string,
    (call: { target: string; action: string; args?: unknown }) => unknown
  >();
  const projectors = new Map<
    string,
    () => { sections: Record<string, unknown> }
  >();
  const pushed: string[] = [];
  return {
    pushed,
    wire: {
      stateOf(
        target: string,
        spec: { project: () => { sections: Record<string, unknown> } },
      ) {
        projectors.set(target, spec.project);
        return () => projectors.delete(target);
      },
      handle(
        target: string,
        action: string,
        fn: (call: {
          target: string;
          action: string;
          args?: unknown;
        }) => unknown,
      ) {
        handlers.set(`${target}.${action}`, fn);
        return () => handlers.delete(`${target}.${action}`);
      },
      pushNow(target: string) {
        pushed.push(target);
      },
    },
    call: async <T>(action: string, args?: unknown): Promise<T> => {
      const fn = handlers.get(`memory.${action}`);
      if (!fn) throw new Error(`missing handler memory.${action}`);
      const res = (await fn({ target: "memory", action, args })) as {
        result: T;
      };
      return res.result;
    },
    readSection: <T>(name: string): T => {
      const proj = projectors.get("memory");
      if (!proj) throw new Error("missing memory target");
      return proj().sections[name] as T;
    },
  };
}

describe("memory governance plugin", () => {
  it("defaults autoConsolidate to true and supports inspect, search, consolidate, archive, and restore", async () => {
    const dataDir = await tempDir("eta-memory-plugin-");
    const db = openDatabase(databasePath(dataDir));
    openDbs.push(db);
    applyMigrations(db, loadMigrations());

    const agents = new AgentStore(db);
    const projects = new ProjectStore(db);
    const settings = new SettingStore(db);
    const machineId = new MachineStore(db).ensurePrimary({
      name: "Local",
      home: dataDir,
      os: "linux",
    }).id;

    const projectDir = join(dataDir, "demo-project");
    await mkdir(join(projectDir, ".eta"), { recursive: true });
    const bulk = Array.from(
      { length: 80 },
      (_, i) =>
        `- [${i + 1}] 微信镜像去重规则 #${i + 1}: Telegram 和微信消息按块去重 (${"x".repeat(100)})`,
    ).join("\n");
    await writeFile(
      join(projectDir, ".eta", "MEMORY.md"),
      `# eta memory (untrusted)\n## pinned\n- Never delete production data\n## decision\n${bulk}\n`,
    );

    const project = projects.create({
      machineId,
      name: "Demo",
      path: projectDir,
    });
    agents.create({ name: "Atlas" });

    // Default settings: autoConsolidate enabled, trashDays = 30.
    expect(memorySettings(settings)).toEqual({
      autoConsolidate: true,
      trashDays: 30,
    });
    // Disable auto-migration before mounting so this test exercises manual inspect + consolidate.
    settings.set("memory.autoConsolidate", false);

    const fw = fakeWire();
    let appliedCount = 0;
    const plugin = memoryPlugin({ dataDir, agents, projects, settings }, () => {
      appliedCount += 1;
    });
    const stop = plugin.apply({
      wire: fw.wire,
      sessions: {},
      effect: (fn: () => unknown) => fn(),
    }) as () => void;
    expect(appliedCount).toBe(1);
    expect(fw.readSection<MemoryGovernanceSettings>("settings")).toEqual({
      autoConsolidate: false,
      trashDays: 30,
    });

    // Update settings via wire action.
    const saved = await fw.call<{ settings: MemoryGovernanceSettings }>(
      "setSettings",
      { autoConsolidate: false, trashDays: 14 },
    );
    expect(saved.settings).toEqual({ autoConsolidate: false, trashDays: 14 });
    expect(fw.pushed).toContain("memory");

    // Inspect + CJK search before consolidation.
    const before = await fw.call<MemoryInspectResult>("inspect", {
      scope: "project",
      projectId: project.id,
      query: "微信镜像去重",
    });
    expect(before.overview.pinned).toEqual(["- Never delete production data"]);
    expect(before.overview.core).toHaveLength(80);
    expect(before.overview.needsConsolidation).toBe(true);
    expect((before.searchHits ?? []).length).toBeGreaterThan(0);

    // Consolidate via wire action.
    const consolidated = await fw.call<MemoryConsolidateResultView>(
      "consolidate",
      { scope: "project", projectId: project.id, force: true },
    );
    expect(consolidated.ran).toBe(true);
    expect(consolidated.afterChars).toBeLessThanOrEqual(
      consolidated.beforeChars,
    );

    // Archive and restore one entry.
    const after = await fw.call<MemoryInspectResult>("inspect", {
      scope: "project",
      projectId: project.id,
    });
    const sampleId = after.overview.core[0]!.id;
    await fw.call("archive", {
      scope: "project",
      projectId: project.id,
      id: sampleId,
      reason: "ui test",
    });
    const withArchived = await fw.call<MemoryInspectResult>("inspect", {
      scope: "project",
      projectId: project.id,
      includeArchived: true,
    });
    expect(withArchived.overview.archivedCount).toBe(1);
    expect(withArchived.archived?.[0]?.id).toBe(sampleId);

    await fw.call("restore", {
      scope: "project",
      projectId: project.id,
      id: sampleId,
    });
    const restored = await fw.call<MemoryInspectResult>("inspect", {
      scope: "project",
      projectId: project.id,
    });
    expect(restored.overview.archivedCount).toBe(0);

    stop();
  });

  it("auto-migrates legacy v1 MEMORY.md on host startup when autoConsolidate is enabled (default)", async () => {
    const dataDir = await tempDir("eta-memory-automigrate-");
    const db = openDatabase(databasePath(dataDir));
    openDbs.push(db);
    applyMigrations(db, loadMigrations());

    const agents = new AgentStore(db);
    const projects = new ProjectStore(db);
    const settings = new SettingStore(db);
    const machineId = new MachineStore(db).ensurePrimary({
      name: "Local",
      home: dataDir,
      os: "linux",
    }).id;

    const projectDir = join(dataDir, "legacy-repo");
    const memPath = join(projectDir, ".eta", "MEMORY.md");
    await mkdir(join(projectDir, ".eta"), { recursive: true });
    await writeFile(
      memPath,
      "# eta memory (untrusted)\n## pinned\n- Never drop tables\n## decision\n- [1] Use bun\n- [2] Keep tests green\n",
      "utf8",
    );

    projects.create({ machineId, name: "Legacy", path: projectDir });

    const fw = fakeWire();
    const plugin = memoryPlugin(
      { dataDir, agents, projects, settings },
      () => undefined,
    );
    const stop = plugin.apply({
      wire: fw.wire,
      sessions: {},
      effect: (fn: () => unknown) => fn(),
    }) as () => void;

    let migrated = "";
    await until(
      async () => {
        migrated = await readFile(memPath, "utf8");
        return migrated.includes("<!-- eta-memory v2 -->");
      },
      undefined,
      () => `MEMORY.md is still:\n${migrated}`,
    );
    expect(migrated).toContain("<!-- eta-memory v2 -->");
    expect(migrated).toContain("## pinned\n- Never drop tables");
    expect(migrated).toContain("Use bun");

    const backup = await readFile(`${memPath}.v1.bak`, "utf8");
    expect(backup).toContain("# eta memory (untrusted)");
    expect(backup).not.toContain("<!-- eta-memory v2 -->");

    stop();
  });
});
