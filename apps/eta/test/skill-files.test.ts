import type {
  MachineView,
  SkillFileArgs,
  SkillFileResults,
  SkillTarget,
} from "@eta/client-contracts";
import type { MachineRecord } from "../src/machines/store";
import type { ProjectRecord } from "../src/projects/store";
import { readFile, realpath, stat } from "node:fs/promises";
import { platform } from "node:os";
import { join } from "node:path";
import { Places } from "@eta/places";
import { describe, expect, it } from "vitest";
import { SkillFileService } from "../src/skills/service";
import { until } from "./support/client";
import { approve, dropLink, machineView, startDaemon } from "./support/daemon";
import { tempDir } from "./support/host";
import { world } from "./support/world";

const text = "---\ndescription: fixture only\n---\n";
it("routes primary and real daemon svc into distinct isolated project files and rejects stale epochs/offline targets", async () => {
  const w = await world();
  const primary = w.client
    .section<MachineView[]>("machines", "list")!
    .find((m) => m.kind === "primary")!;
  const daemonHome = await realpath(await tempDir("skill-daemon-home-"));
  const daemon = await startDaemon(w.host, w.client, {
    node: { places: new Places({ home: daemonHome, os: platform() }) },
  });
  await approve(w.client, daemon);
  await until(
    () => machineView(w.client, daemon.machineId)?.home === daemonHome,
  );
  const remote = machineView(w.client, daemon.machineId)!;
  const a = await w.project({
    path: await tempDir("skill-primary-"),
    machineId: primary.id,
  });
  const b = await w.project({
    path: await tempDir("skill-daemon-"),
    machineId: remote.id,
  });
  const call = async <A extends keyof SkillFileArgs>(
    action: A,
    target: SkillTarget,
    input: SkillFileArgs[A],
  ) =>
    (await w.client.call("skills", action, { target, input })) as {
      target: SkillTarget;
      result: SkillFileResults[A];
    };
  const target = (m: MachineView, p: typeof a): SkillTarget => ({
    machineId: m.id,
    home: m.home!,
    scope: "project",
    projectId: p.id,
  });
  const ta = (await call("list", target(primary, a), {})).target;
  const tb = (await call("list", target(remote, b), {})).target;
  await call("create", ta, { skill: "demo", text: `${text}PRIMARY` });
  await call("create", tb, { skill: "demo", text: `${text}DAEMON` });
  expect(
    await readFile(join(a.path, ".agents/skills/demo/SKILL.md"), "utf8"),
  ).toContain("PRIMARY");
  expect(
    await readFile(join(b.path, ".agents/skills/demo/SKILL.md"), "utf8"),
  ).toContain("DAEMON");
  const opened = await call("open", tb, { skill: "demo" });
  expect(
    await call("read", tb, { detail: opened.result.detail, path: "SKILL.md" }),
  ).toMatchObject({ result: { kind: "text", text: `${text}DAEMON` } });
  await expect(
    call("open", { ...tb, projectId: a.id }, { skill: "demo" }),
  ).rejects.toThrow("project_machine_mismatch");
  await expect(
    call("open", { ...tb, projectPath: a.path }, { skill: "demo" }),
  ).rejects.toThrow("project_changed");
  await expect(
    call("list", { ...tb, home: "/not-the-daemon-home" }, {}),
  ).rejects.toThrow("home_changed");
  await dropLink(w.host, w.client, daemon);
  await expect(
    call("save", tb, { skill: "demo", text, version: "old" }),
  ).rejects.toThrow("target_changed");
  const fresh = (await call("list", tb, {})).target;
  const plan = await call("planDelete", fresh, { skill: "demo" });
  await call("delete", fresh, { skill: "demo", version: plan.result.version });
  expect(
    await stat(join(a.path, ".agents/skills/demo/SKILL.md")),
  ).toBeDefined();
  await daemon.link.stop();
  await expect(call("create", fresh, { skill: "never", text })).rejects.toThrow(
    /offline/,
  );
}, 30_000);

describe("skill target errors do not fall back", () => {
  it("distinguishes missing, pending, offline, unknown home and project errors before I/O", async () => {
    const machine = {
      id: "box",
      kind: "daemon",
      status: "online",
      home: "/fixture",
    } as MachineRecord;
    let present = true;
    let project: ProjectRecord | undefined;
    const service = new SkillFileService({
      machines: { get: () => (present ? machine : undefined) },
      projects: { get: () => project },
      hub: { link: () => undefined },
    });
    const target = {
      machineId: "box",
      home: "/fixture",
      scope: "personal" as const,
    };
    for (const status of ["pending", "offline"] as const) {
      machine.status = status;
      await expect(service.call("list", target, {})).rejects.toThrow(
        `machine_${status}`,
      );
    }
    machine.status = "online";
    present = false;
    await expect(service.call("list", target, {})).rejects.toThrow(
      "machine_removed",
    );
    present = true;
    machine.home = null;
    await expect(service.call("list", target, {})).rejects.toThrow(
      "home_unknown",
    );
    machine.home = "/fixture";
    await expect(
      service.call("list", { ...target, scope: "project" }, {}),
    ).rejects.toThrow("project_required");
    await expect(
      service.call(
        "list",
        { ...target, scope: "project", projectId: "gone" },
        {},
      ),
    ).rejects.toThrow("project_removed");
    project = {
      id: "p",
      machineId: "else",
      path: "/fixture/p",
      archived: false,
    } as ProjectRecord;
    await expect(
      service.call("list", { ...target, scope: "project", projectId: "p" }, {}),
    ).rejects.toThrow("project_machine_mismatch");
    await expect(service.call("list", target, {})).rejects.toThrow(
      "machine_offline",
    );
  });
});
