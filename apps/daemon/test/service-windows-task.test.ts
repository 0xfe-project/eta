/** The scheduled tasks that stand in for a Windows service, against a Task Scheduler made up here. */
import type { Exec } from "../src/service";
import type { TaskOptions } from "../src/service-windows-task";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { taskManager, taskRunner } from "../src/service-windows-task";

const HOST = "io.eta.host";
const WORKER = "io.eta.host-upgrade";
const SID = "S-1-5-21-1";
const unit = { name: HOST, description: "eta host", args: [] };
const program = {
  program: "C:\\my apps\\eta-host.exe",
  args: ["--port", "8790"],
};

let home: string;
let dir: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "eta-task-"));
  dir = join(home, ".eta", "task");
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** Tasks that run a shell: up, it answers on its pipe and has written its state. */
function scheduler(starts = true) {
  const calls: string[] = [];
  const xml = new Map<string, string>();
  const pipes = new Set<string>();
  const set = (name: string, state: object) =>
    writeFile(join(dir, `${name}.state.json`), JSON.stringify(state));
  const run: Exec = async (_file, args) => {
    const [verb, , task] = args as [string, string, string];
    calls.push(`${verb} ${task}`);
    if (verb === "/Create") xml.set(task, await readFile(args[4]!, "utf16le"));
    else if (!xml.has(task)) throw new Error("no such task");
    if (verb === "/Delete") xml.delete(task);
    if (verb === "/Run" && starts) {
      const name = task.slice(0, -SID.length - 1);
      pipes.add(name);
      if (name === WORKER) await rm(join(dir, `${name}.json`));
      await set(name, { state: "running", pid: 9, control: name });
    }
    return { stdout: "", stderr: "" };
  };
  const options: TaskOptions = {
    worker: { name: WORKER, description: "eta host upgrade" },
    home,
    run,
    sid: () => SID,
    talk: (pipe, line) => {
      const up = pipes.has(pipe);
      if (line === "stop\n") pipes.delete(pipe);
      return Promise.resolve(up);
    },
    waits: { startMs: 60, stopMs: 60, pollMs: 1, startAgainMs: 10 },
  };
  return { calls, options, pipes, set, xml };
}

describe("a host as a scheduled task", () => {
  it("is this user's own, at sign-in, with no more rights than the user has", async () => {
    const { options, xml } = scheduler();
    await taskManager(unit, options).register(program);
    const task = xml.get(`${HOST}-${SID}`)!;
    expect(task).toContain(
      `<LogonTrigger><Enabled>true</Enabled><UserId>${SID}</UserId></LogonTrigger>`,
    );
    expect(task).toContain("<LogonType>InteractiveToken</LogonType>");
    expect(task).toContain("<RunLevel>LeastPrivilege</RunLevel>");
    expect(xml.get(`${WORKER}-${SID}`)).toContain("<Triggers></Triggers>");
  });

  it("starts nothing when it is only registered", async () => {
    const { calls, options } = scheduler();
    await taskManager(unit, options).register(program);
    expect(calls).toEqual([
      `/Create ${HOST}-${SID}`,
      `/Create ${WORKER}-${SID}`,
    ]);
  });

  it("keeps the program's words, and the folder they were given in", async () => {
    const { options } = scheduler();
    const manager = taskManager(unit, { ...options, cwd: "D:\\work" });
    expect(await manager.installed()).toBeUndefined();
    await manager.register(program);
    expect(await manager.installed()).toEqual([
      program.program,
      "--port",
      "8790",
    ]);
    expect(
      JSON.parse(await readFile(join(dir, `${HOST}.json`), "utf8")),
    ).toMatchObject({ cwd: "D:\\work" });
  });

  it("knows the host's pid while the shell answers, and nothing from a file left behind", async () => {
    const { options, pipes } = scheduler();
    const manager = taskManager(unit, options);
    await manager.install(program);
    expect(await manager.status()).toEqual({
      running: true,
      crashed: false,
      restarting: false,
      pid: 9,
    });
    pipes.clear();
    expect(await manager.status()).toMatchObject({
      running: false,
      crashed: true,
      restarting: false,
    });
  });

  it("sees a host the shell is waiting to start again", async () => {
    const { options, set } = scheduler();
    const manager = taskManager(unit, options);
    await manager.install(program);
    await set(HOST, { state: "backoff", pid: 0, control: HOST });
    expect(await manager.status()).toMatchObject({
      running: false,
      crashed: true,
      restarting: true,
    });
  });

  it("stops through the shell, which the Task Scheduler cannot", async () => {
    const { calls, options, pipes } = scheduler();
    const manager = taskManager(unit, options);
    await manager.install(program);
    await manager.stop();
    expect(pipes.size).toBe(0);
    expect(calls.some((call) => call.startsWith("/End"))).toBe(false);
  });

  it("says so when Windows does not start it", async () => {
    const { calls, options } = scheduler(false);
    const manager = taskManager(unit, options);
    await manager.register(program);
    await expect(manager.start()).rejects.toThrow(/signed in to Windows/);
    expect(
      calls.filter((call) => call.startsWith("/Run")).length,
    ).toBeGreaterThan(1);
  });

  it("leaves no task and no file", async () => {
    const { options, xml } = scheduler();
    const manager = taskManager(unit, options);
    await manager.install(program);
    await manager.uninstall(program);
    expect(xml.size).toBe(0);
    expect(existsSync(dir)).toBe(false);
  });
});

describe("a job beside it", () => {
  it("runs from a copy, in the other task, with the environment it was given", async () => {
    const { calls, options } = scheduler();
    const exe = join(home, "eta-host.exe");
    await writeFile(exe, "host");
    await taskManager(unit, options).register(program);
    await taskRunner(options).start({
      name: WORKER,
      argv: [exe, "upgrade"],
      passEnv: [],
    });
    expect(calls.at(-1)).toBe(`/Run ${WORKER}-${SID}`);
    expect(await readdir(dir)).toContain(`${WORKER}.exe`);
  });

  it("leaves no copy and no config behind when it does not start", async () => {
    const { options } = scheduler(false);
    await mkdir(dir, { recursive: true });
    const exe = join(home, "eta-host.exe");
    await writeFile(exe, "host");
    await taskManager(unit, options).register(program);
    await expect(
      taskRunner(options).start({
        name: WORKER,
        argv: [exe, "upgrade"],
        passEnv: [],
      }),
    ).rejects.toThrow(/did not start/);
    expect(await readdir(dir)).toEqual([`${HOST}.json`]);
  });
});
