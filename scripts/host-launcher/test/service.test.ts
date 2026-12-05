/**
 * The app as its host's service, with a script standing in for the host: it prints a summary
 * line, answers `/up` on the port it was given, and writes down what it was started with.
 */
import type { ProcessEnv } from "node:process";
import type { ServiceServer } from "../service";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "xmas:test";
import {
  LocalHost,
  SERVICE_ENV,
  SERVICE_TOKEN_ENV,
  startServiceServer,
} from "../service";

let dir: string;
let host: LocalHost | undefined;
let server: ServiceServer | undefined;
let jobDir: string | undefined;
let jobExe: string | undefined;

const FAKE_HOST = String.raw`
import type { AddressInfo } from "node:net";
import { writeFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import process from "node:process";

const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
const server = createHttpServer((_req, res) => {
  res.writeHead(200).end("ok");
});
await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
const bound = (server.address() as AddressInfo).port;
await writeFile(process.env.STARTS + "/" + Date.now() + "-" + process.pid, JSON.stringify({
  service: process.env.ETA_DESKTOP_SERVICE ?? null,
  hasToken: (process.env.ETA_DESKTOP_SERVICE_TOKEN ?? "") !== "",
}));
const stop = () => {
  server.closeAllConnections();
  server.close(() => process.exit(0));
};
process.on("SIGTERM", stop);
if (process.env.ETA_STOP_PIPE) {
  const pipe = createNetServer((conn) => {
    conn.once("data", () => {
      pipe.close();
      stop();
    });
  });
  pipe.listen(process.env.ETA_STOP_PIPE, () => {
    process.stdout.write(JSON.stringify({ port: bound }) + "\n");
  });
} else {
  process.stdout.write(JSON.stringify({ port: bound }) + "\n");
}
setInterval(() => {}, 1000);
`;

/** A job that writes its argv and environment where the test can read them, then waits. */
const FAKE_JOB = String.raw`
import { renameSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import process from "node:process";
const out = process.env.JOB_OUT ?? "";
const payload = JSON.stringify({
  argv: process.argv.slice(2),
  passed: process.env.PASSED ?? null,
  service: process.env.ETA_DESKTOP_SERVICE ?? null,
});
// Whole or not there: the test reads the file as soon as it exists.
const write = async () => {
  await writeFile(out + ".part", payload);
  renameSync(out + ".part", out);
};
process.on("SIGTERM", () => process.exit(130));
if (process.env.ETA_STOP_PIPE) {
  const pipe = createServer((conn) => {
    conn.once("data", () => {
      pipe.close();
      process.exit(130);
    });
  });
  pipe.listen(process.env.ETA_STOP_PIPE, write);
} else {
  await write();
}
setInterval(() => {}, 1000);
`;

async function removeWithRetry(target: string): Promise<void> {
  const retryable = new Set(["EBUSY", "EPERM", "ENOTEMPTY"]);
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rm(target, { recursive: true, force: true });
      return;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (
        process.platform !== "win32" ||
        !code ||
        !retryable.has(code) ||
        attempt >= 20
      ) {
        throw error;
      }
      await sleep(100);
    }
  }
}

function killPid(pid: number, signal: "SIGKILL" | "SIGTERM"): void {
  try {
    (process.kill as (pid: number, signal?: string | number) => void)(
      pid,
      signal,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.includes("not supported")) throw error;
    spawnSync("kill", [signal === "SIGKILL" ? "-9" : "-15", String(pid)]);
  }
}

beforeAll(async () => {
  if (process.platform !== "win32") return;
  jobDir = await mkdtemp(join(tmpdir(), "eta-service-job-"));
  const src = join(jobDir, "job.ts");
  jobExe = join(jobDir, "eta-host.exe");
  await writeFile(src, FAKE_JOB);
  const built = spawnSync(
    process.execPath,
    ["build", "--compile", src, "--outfile", jobExe],
    { encoding: "utf8" },
  );
  if (built.status !== 0) {
    throw new Error(`failed to compile Windows fake job: ${built.stderr}`);
  }
}, 60_000);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "eta-service-"));
});
afterEach(async () => {
  server?.close();
  await host?.stop();
  [host, server] = [undefined, undefined];
  await removeWithRetry(dir);
});

afterAll(async () => {
  if (jobDir) {
    await removeWithRetry(jobDir);
  }
});

async function setUp() {
  const fake = join(dir, "host.ts");
  const starts = join(dir, "starts");
  await writeFile(fake, FAKE_HOST);
  const env: ProcessEnv = { ...process.env, STARTS: starts };
  await mkdir(starts, { recursive: true });
  await writeFile(join(starts, ".keep"), "");
  host = new LocalHost({
    command: [process.execPath, fake],
    cwd: dir,
    env,
    summary: join(dir, "summary"),
  });
  // The job's program is the host's file; on POSIX a script bun/xmas runs, on Windows a compiled exe.
  let program: string;
  if (process.platform === "win32") {
    program = join(dir, "eta-host.exe");
    await copyFile(jobExe!, program);
  } else {
    program = join(dir, "eta-host");
    await writeFile(
      program,
      `#!/bin/sh\nexec "${process.execPath}" "${join(dir, "job.ts")}" "$@"\n`,
    );
    await chmod(program, 0o755);
    await writeFile(join(dir, "job.ts"), FAKE_JOB);
  }
  server = await startServiceServer({ host, program, dir, env });
  Object.assign(env, server.env);
  await host.spawn();
  const port = await host.ready();
  return { env: server.env, port, program, starts };
}

async function ask(
  env: Record<string, string>,
  path: string,
  body?: unknown,
  token = env[SERVICE_TOKEN_ENV],
): Promise<Response> {
  return await fetch(`${env[SERVICE_ENV]}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token ?? ""}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const up = async (port: number): Promise<boolean> =>
  await fetch(`http://127.0.0.1:${String(port)}/up`).then(
    (answer) => answer.ok,
    () => false,
  );

const until = async (ready: () => Promise<boolean>, ms = 10_000) => {
  const deadline = Date.now() + ms;
  while (!(await ready())) {
    if (Date.now() > deadline) throw new Error("timed out");
    await sleep(50);
  }
};

describe("the app as the host's service", () => {
  it("tells the host where to find it, and only with the token", async () => {
    const { env, program, starts } = await setUp();
    const [first] = (await readdir(starts)).filter((entry) =>
      entry.includes("-"),
    );
    const told = JSON.parse(
      await readFile(join(starts, first ?? ""), "utf8"),
    ) as {
      service: string;
      hasToken: boolean;
    };
    expect(told).toEqual({ service: env[SERVICE_ENV], hasToken: true });

    expect((await ask(env, "/service", undefined, "wrong")).status).toBe(401);
    const state = (await (await ask(env, "/service")).json()) as Record<
      string,
      unknown
    >;
    expect(state).toMatchObject({
      program,
      running: true,
      crashed: false,
    });
  });

  it("refuses a page: a browser says where it comes from", async () => {
    const { env } = await setUp();
    const answer = await fetch(`${env[SERVICE_ENV]}/service`, {
      headers: {
        authorization: `Bearer ${env[SERVICE_TOKEN_ENV] ?? ""}`,
        origin: "http://127.0.0.1:1234",
      },
    });
    expect(answer.status).toBe(403);
  });

  it("restarts on the same port", async () => {
    const { env, port } = await setUp();
    await ask(env, "/service/stop", {});
    expect(await up(port)).toBe(false);
    const stopped = (await (await ask(env, "/service")).json()) as {
      running: boolean;
      crashed: boolean;
    };
    // Stopped on purpose is not a crash: the upgrade's watch tells the two apart.
    expect(stopped).toMatchObject({ running: false, crashed: false });

    await ask(env, "/service/start", {});
    await until(() => up(port));
    expect(host?.port).toBe(port);
  });

  it("says a host that exited by itself crashed", async () => {
    const { env, starts } = await setUp();
    const [name] = (await readdir(starts)).filter((entry) =>
      entry.includes("-"),
    );
    // The fake host's file is named <time>-<pid>.
    killPid(Number(name?.split("-")[1]), "SIGKILL");
    await until(async () => {
      const state = (await (await ask(env, "/service")).json()) as {
        crashed: boolean;
      };
      return state.crashed;
    });
  });

  it("runs the host's own upgrade as its child, with what the host passed and how to find the app", async () => {
    const { env, program } = await setUp();
    const out = join(dir, "job.json");
    const answer = await ask(env, "/worker/start", {
      name: "io.eta.host-upgrade",
      argv: [program, "upgrade", "--worker", "abc", "--target", program],
      env: { PASSED: "yes", JOB_OUT: out },
    });
    expect(answer.status).toBe(200);
    await until(async () => existsSync(out));
    const job = JSON.parse(await readFile(out, "utf8")) as Record<
      string,
      unknown
    >;
    expect(job).toEqual({
      argv: ["upgrade", "--worker", "abc", "--target", program],
      passed: "yes",
      service: env[SERVICE_ENV],
    });
    expect(server?.busy()).toBe(true);

    await ask(env, "/worker/stop", { name: "io.eta.host-upgrade" });
    await until(async () => server?.busy() === false);
  });

  it("runs nothing but that", async () => {
    const { env, program } = await setUp();
    for (const argv of [
      ["/bin/sh", "-c", "true"],
      [program, "install-service"],
    ]) {
      const answer = await ask(env, "/worker/start", {
        name: "io.eta.host-upgrade",
        argv,
        env: {},
      });
      expect(answer.status).toBe(403);
    }
    expect(server?.busy()).toBe(false);
  });
});

describe("a host whose migrations run", () => {
  /** A host that says its migrations run, and is ready `after` ms later. */
  const migrating = (after: number) => String.raw`
import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";

const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
console.log(JSON.stringify({ phase: "migrating" }));
await sleep(${after});
const server = createServer((_req, res) => {
  res.writeHead(200).end("ok");
});
await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
console.log(JSON.stringify({ port: (server.address() as AddressInfo).port }));
process.on("SIGTERM", () => process.exit(0));
setInterval(() => {}, 1000);
`;

  async function start(after: number, migratingMs: number) {
    const fake = join(dir, "migrating.ts");
    await writeFile(fake, migrating(after));
    let told = 0;
    host = new LocalHost({
      command: [process.execPath, fake],
      cwd: dir,
      env: process.env,
      summary: join(dir, "summary"),
      onMigrating: () => (told += 1),
      readyMs: 200,
      migratingMs,
    });
    await host.spawn();
    return { told: () => told };
  }

  it("is waited for past the usual time, and says so", async () => {
    const { told } = await start(800, 10_000);
    expect(await host!.ready()).toBeGreaterThan(0);
    expect(told()).toBe(1);
  });

  it("is given up on when they take longer than they may", async () => {
    await start(5000, 300);
    await expect(host!.ready()).rejects.toThrow(
      "the host's migrations did not end in time",
    );
  });
});
