/**
 * A service without its password: two scheduled tasks of the user's. Windows registers them for the
 * user who asks, with no Administrator and nothing to type, and runs them in that user's own
 * session, where git, gh, Claude Code and Codex find their logins.
 *
 * What a real service (`service-windows.ts`) has over it: that starts at boot, this one when the
 * user signs in, and it ends when they sign out.
 *
 * The first task runs the program and starts at sign-in. The second runs one detached job at a time
 * (`DetachedRunner`): a task's processes are not the other's, so an upgrade outlives the host it
 * stops. Both run `windows-shell.ts`. The Task Scheduler only starts them: it cannot ask a program
 * to stop, and what it ends is the console, not what runs in it. The shell's own pipe does that.
 */
import type {
  DetachedRunner,
  Exec,
  PlatformServiceAdapter,
  ServiceCommand,
  ServiceDefinition,
  ServiceManager,
  ServiceUnit,
} from "./service";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import {
  alive,
  commandLine,
  configRunner,
  onceReleased,
} from "./service-windows";
import { currentUser } from "./windows-api";
import { TASK_COMMAND } from "./windows-shell";

export interface TaskOptions {
  /** The task that runs detached jobs, registered and removed along with the first. */
  worker: { name: string; description: string };
  /** The folder the program starts in, for the relative paths among its arguments. */
  cwd?: string;
  /** The rest is here for a test. */
  home?: string;
  run?: Exec;
  sid?: () => string;
  /** Whether the pipe answers, with `line` written to it if there is one. */
  talk?: (pipe: string, line?: string) => Promise<boolean>;
  waits?: Partial<typeof WAITS>;
}

export interface TaskManager extends ServiceManager {
  /** What `install` does before it starts anything. */
  register: (command: {
    program: string;
    args: string[];
  }) => Promise<ServiceDefinition>;
}

const WAITS = {
  /** Long enough for a host to get its time to stop and be killed. */
  stopMs: 120_000,
  startMs: 30_000,
  pollMs: 200,
  /** A start is ignored while the last run's console is still closing. */
  startAgainMs: 2000,
};
const CALL_MS = 30_000;
const TALK_MS = 2000;

const windowsDir = (): string => process.env.SystemRoot ?? "C:\\Windows";
const execute: Exec = async (file, args, options) =>
  await promisify(execFile)(file, [...args], {
    windowsHide: true,
    timeout: CALL_MS,
    ...options,
  });

function talkTo(pipe: string, line?: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(pipe);
    const end = (answered: boolean) => {
      socket.destroy();
      resolve(answered);
    };
    socket.setTimeout(TALK_MS, () => end(false));
    socket.on("error", () => end(false));
    socket.on("connect", () => {
      if (line === undefined) end(true);
      else socket.write(line, () => end(true));
    });
  });
}

const xml = (value: string): string =>
  value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** `conhost --headless` gives a console program a console with no window. */
function taskXml(task: {
  description: string;
  sid: string;
  command: string;
  atSignIn: boolean;
}): string {
  const sid = xml(task.sid);
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>${xml(task.description)}</Description></RegistrationInfo>
  <Triggers>${task.atSignIn ? `<LogonTrigger><Enabled>true</Enabled><UserId>${sid}</UserId></LogonTrigger>` : ""}</Triggers>
  <Principals><Principal id="Author"><UserId>${sid}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>4</Priority>
  </Settings>
  <Actions Context="Author"><Exec><Command>${xml(`${windowsDir()}\\System32\\conhost.exe`)}</Command><Arguments>${xml(`--headless ${task.command}`)}</Arguments></Exec></Actions>
</Task>
`;
}

interface TaskState {
  state: "starting" | "running" | "backoff" | "stopping" | "stopped";
  pid: number;
  shell?: number;
  control?: string;
}

function tasks(options: TaskOptions) {
  const run = options.run ?? execute;
  const talk = options.talk ?? talkTo;
  const waits = { ...WAITS, ...options.waits };
  const dir = join(options.home ?? homedir(), ".eta", "task");
  let sid: string | undefined;
  /** Task names are the computer's, so each user's has theirs in it. */
  const user = (): string =>
    (sid ??= (options.sid ?? (() => currentUser().sid))());
  const taskName = (name: string): string => `${name}-${user()}`;
  const schtasks = (...args: string[]) =>
    run(`${windowsDir()}\\System32\\schtasks.exe`, args);
  const exists = (name: string): Promise<boolean> =>
    schtasks("/Query", "/TN", taskName(name)).then(
      () => true,
      () => false,
    );
  const read = (name: string): TaskState | undefined => {
    try {
      return JSON.parse(
        readFileSync(join(dir, `${name}.state.json`), "utf8"),
      ) as TaskState;
    } catch {
      return undefined;
    }
  };
  /** The state of a shell that is up; a file one left behind says nothing. */
  const live = async (name: string): Promise<TaskState | undefined> => {
    const state = read(name);
    return state?.control !== undefined && (await talk(state.control))
      ? state
      : undefined;
  };
  /** Starts the task until `begun`: Windows says nothing when it does not. */
  const start = async (
    name: string,
    begun: () => boolean | Promise<boolean>,
  ): Promise<void> => {
    const until = Date.now() + waits.startMs;
    let again = 0;
    while (Date.now() < until) {
      if (Date.now() >= again) {
        await schtasks("/Run", "/TN", taskName(name));
        again = Date.now() + waits.startAgainMs;
      }
      if (await begun()) return;
      await sleep(waits.pollMs);
    }
    throw new Error(
      `Windows did not start the task ${taskName(name)} in ${waits.startMs / 1000}s: it runs only while this user is signed in to Windows`,
    );
  };
  const stop = async (name: string): Promise<void> => {
    const state = read(name);
    if (state?.control === undefined || !(await talk(state.control, "stop\n")))
      return;
    for (const until = Date.now() + waits.stopMs; Date.now() < until; ) {
      // Not only the pipe: until the process is gone its file cannot be replaced.
      const gone = state.shell === undefined || !alive(state.shell);
      if (gone && !(await talk(state.control))) return;
      await sleep(waits.pollMs);
    }
    throw new Error(`${name} did not stop in ${waits.stopMs / 1000}s`);
  };
  return {
    dir,
    exists,
    live,
    read,
    schtasks,
    start,
    stop,
    talk,
    taskName,
    user,
  };
}

function windowsTaskDefinition(
  command: ServiceCommand,
  home: string,
  unit: ServiceUnit,
  cwd?: string,
): ServiceDefinition {
  const { name } = unit;
  const dir = join(home, ".eta", "task");
  const path = join(dir, `${name}.json`);
  const content = JSON.stringify(
    {
      argv: [command.program, ...command.args, ...unit.args],
      env: unit.env ?? {},
      log: join(dir, `${name}.log`),
      state: join(dir, `${name}.state.json`),
      once: false,
      ...(cwd === undefined ? {} : { cwd }),
    },
    null,
    2,
  );
  return { name, path, content };
}

export function taskManager(
  unit: ServiceUnit,
  options: TaskOptions,
): TaskManager {
  const { name } = unit;
  const { worker } = options;
  const home = options.home ?? homedir();
  const { dir, exists, live, schtasks, start, stop, taskName, user } =
    tasks(options);
  const path = join(dir, `${name}.json`);

  const register: TaskManager["register"] = async (command) => {
    const definition = windowsTaskDefinition(command, home, unit, options.cwd);
    await mkdir(dir, { recursive: true });
    await writeFile(definition.path, definition.content, { mode: 0o600 });
    for (const task of [
      { name, description: unit.description, atSignIn: true },
      { ...worker, atSignIn: false },
    ]) {
      const file = join(dir, `${task.name}.xml`);
      const text = taskXml({
        ...task,
        sid: user(),
        command: commandLine([
          command.program,
          TASK_COMMAND,
          "--config",
          join(dir, `${task.name}.json`),
        ]),
      });
      // What `schtasks` reads: UTF-16 with a byte order mark.
      await writeFile(file, `\uFEFF${text}`, "utf16le");
      try {
        await schtasks(
          "/Create",
          "/TN",
          taskName(task.name),
          "/XML",
          file,
          "/F",
        );
      } finally {
        await rm(file, { force: true });
      }
    }
    return definition;
  };
  const startHost = () =>
    start(name, async () => (await live(name)) !== undefined);

  return {
    name,
    get startCommand() {
      return `schtasks.exe /Run /TN ${taskName(name)}`;
    },
    register,
    installed: async () => {
      if (!(await exists(name))) return undefined;
      const { argv } = JSON.parse(readFileSync(path, "utf8")) as {
        argv: string[];
      };
      return argv;
    },
    status: async () => {
      const state = await live(name);
      const running = state?.state === "running" && state.pid > 0;
      return {
        running,
        crashed: state === undefined || state.state === "backoff",
        restarting: state?.state === "backoff" || state?.state === "starting",
        pid: running ? state.pid : (state?.shell ?? 0),
      };
    },
    stop: () => stop(name),
    start: startHost,
    install: async (command) => {
      const definition = await register(command);
      await stop(name);
      await startHost();
      return definition;
    },
    uninstall: async () => {
      if (basename(dir) !== "task" || basename(dirname(dir)) !== ".eta")
        throw new Error(`refusing to remove unexpected task directory: ${dir}`);
      for (const task of [worker.name, name]) {
        await stop(task);
        if (await exists(task))
          await schtasks("/Delete", "/TN", taskName(task), "/F");
      }
      await onceReleased(() => rm(dir, { recursive: true, force: true }));
      return { name, path, content: "" };
    },
  };
}

export function taskRunner(options: TaskOptions): DetachedRunner {
  const { dir, read, start, talk } = tasks(options);
  return configRunner(
    dir,
    // The shell takes the config away as it reads it.
    (name, config) =>
      start(name, () => {
        try {
          readFileSync(config);
          return false;
        } catch {
          return true;
        }
      }),
    async (name) => {
      const control = read(name)?.control;
      if (control !== undefined) await talk(control, "stop\n");
    },
  );
}

export const windowsTaskAdapter: PlatformServiceAdapter<TaskOptions> = {
  id: "windows-task",
  platform: "win32",
  definition: windowsTaskDefinition,
  createManager: (unit, options) =>
    options === undefined ? undefined : taskManager(unit, options),
  createRunner: (options) =>
    options === undefined ? undefined : taskRunner(options),
  detectsProcess: (env) => (env.ETA_STOP_PIPE ?? "") !== "",
};
