/**
 * An interactive shell in a project directory on this machine. Keys go in as
 * they are (a newline is a key, not a blank field), and what the shell prints
 * comes back as events. A project on another machine is refused.
 */
import type { World } from "./support/world";
import { Buffer } from "node:buffer";
import { realpathSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TERMINAL_LIMITS } from "../src/projects/terminals";
import { until } from "./support/client";
import { world } from "./support/world";

function output(w: World, terminalId: string): string {
  const target = `projects.terminals.${terminalId}`;
  let text = "";
  for (const frame of w.client.frames) {
    if (
      frame.type === "event" &&
      frame.target === target &&
      frame.name === "data" &&
      typeof frame.data === "string"
    )
      text += frame.data;
  }
  return text;
}

async function open(w: World, projectId: string, ids: string[]) {
  const { terminalId } = (await w.client.call("projects", "terminalOpen", {
    projectId,
  })) as { terminalId: string };
  ids.push(terminalId);
  w.client.subscribe(`projects.terminals.${terminalId}`);
  return terminalId;
}

async function send(w: World, terminalId: string, data: string) {
  return (await w.client.call("projects", "terminalInput", {
    terminalId,
    data,
  })) as { ok: boolean };
}

async function closeAll(w: World, ids: string[]) {
  for (const terminalId of ids)
    await w.client.call("projects", "terminalClose", { terminalId });
}

describe("projects terminal", () => {
  it("runs a line, stays in the project, resizes, and takes a Ctrl-C", async () => {
    const w = await world();
    const project = await w.project();
    const ids: string[] = [];
    try {
      const id = await open(w, project.id, ids);
      // Enter is a newline. `string` would reject it as blank; this must not.
      expect(await send(w, id, "\n")).toEqual({ ok: true });

      await send(w, id, "printf 'hello-%s\\n' pty\n");
      await until(() => output(w, id).includes("hello-pty"));

      const cwd = realpathSync(project.path);
      await send(w, id, "printf 'cwd:%s\\n' \"$PWD\"\n");
      await until(() => {
        const text = output(w, id);
        return (
          text.includes(`cwd:${project.path}`) || text.includes(`cwd:${cwd}`)
        );
      });

      expect(
        await w.client.call("projects", "terminalResize", {
          terminalId: id,
          cols: 100,
          rows: 40,
        }),
      ).toEqual({ ok: true });
      await send(w, id, "stty size\n");
      await until(() => output(w, id).includes("40 100"));

      // `ready-go` is the command's output, not the echo of what was typed.
      await send(w, id, "printf 'ready-%s\\n' go; sleep 30\n");
      await until(() => output(w, id).includes("ready-go"));
      const started = Date.now();
      await send(w, id, "\x03");
      await send(w, id, "printf 'marker-%s\\n' ok\n");
      await until(() => output(w, id).includes("marker-ok"));
      expect(Date.now() - started).toBeLessThan(10_000);
    } finally {
      await closeAll(w, ids);
    }
  });

  it("kills the shell when the terminal closes", async () => {
    const w = await world();
    const project = await w.project();
    const ids: string[] = [];
    try {
      const id = await open(w, project.id, ids);
      await send(w, id, "printf 'pid:%s\\n' \"$$\"\n");
      let pid = 0;
      await until(() => {
        const found = /pid:(\d+)/.exec(output(w, id));
        if (found === null) return false;
        pid = Number(found[1]);
        return true;
      });
      expect(
        await w.client.call("projects", "terminalClose", { terminalId: id }),
      ).toEqual({ closed: true });
      ids.pop();
      await until(() => {
        try {
          process.kill(pid, 0);
          return false;
        } catch {
          return true;
        }
      });
    } finally {
      await closeAll(w, ids);
    }
  });

  it("refuses a project that is not on this machine", async () => {
    const w = await world();
    const machineId = crypto.randomUUID();
    const projectId = crypto.randomUUID();
    const now = Date.now();
    w.host.db
      .query(
        "INSERT INTO machine (id, kind, name, created_at) VALUES (?, 'daemon', 'gpu-box', ?)",
      )
      .run(machineId, now);
    w.host.db
      .query(
        `INSERT INTO project (id, machine_id, path, name, kind, archived, created_at, updated_at)
         VALUES (?, ?, '/no/such', 'remote', 'project', 0, ?, ?)`,
      )
      .run(projectId, machineId, now, now);
    await expect(
      w.client.call("projects", "terminalOpen", { projectId }),
    ).rejects.toThrow(/no terminal/);
  });

  it("refuses a ninth terminal, an unknown id, and a paste that is too large", async () => {
    const w = await world();
    const project = await w.project();
    const ids: string[] = [];
    try {
      expect(await send(w, "missing", "\n")).toEqual({ ok: false });
      expect(
        await w.client.call("projects", "terminalClose", {
          terminalId: "missing",
        }),
      ).toEqual({ closed: false });

      for (let i = 0; i < TERMINAL_LIMITS.maxOpen; i += 1)
        await open(w, project.id, ids);
      await expect(
        w.client.call("projects", "terminalOpen", { projectId: project.id }),
      ).rejects.toThrow(/too many/);

      const huge = "x".repeat(TERMINAL_LIMITS.maxInputBytes + 1);
      await expect(send(w, ids[0]!, huge)).rejects.toThrow(/too large/);
      expect(Buffer.byteLength(huge)).toBeGreaterThan(
        TERMINAL_LIMITS.maxInputBytes,
      );
    } finally {
      await closeAll(w, ids);
    }
  });
});
