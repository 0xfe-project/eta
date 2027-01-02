import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  onTestFinished,
} from "vitest";
import { bootstrapBuildArgs } from "../../../scripts/nsh-client-args";

const windows = process.platform === "win32";
const suffix = windows ? ".exe" : "";
let home: string;
let launcher: string;
let program: string;

interface HostLaunch {
  HOME: string;
  USER?: string;
  LOGNAME?: string;
  PATH: string;
  pid: number;
  summary: string;
  service: string;
  token: string;
  phases: string;
}

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "eta bootstrap-"));
  launcher = join(home, `eta-bootstrap${suffix}`);
  program = join(home, ".eta", "desktop", "host", `eta-host${suffix}`);
  await mkdir(dirname(program), { recursive: true });
  const fixture = join(import.meta.dirname, "fixtures", "host.ts");
  for (const args of [
    bootstrapBuildArgs(launcher, "http://127.0.0.1:1/repos/test/eta"),
    ["build", "--compile", fixture, "--outfile", program],
  ]) {
    const build = Bun.spawnSync([process.execPath, ...args], { cwd: home });
    expect(build.exitCode, build.stderr.toString()).toBe(0);
  }
}, 60_000);

afterAll(async () => {
  await rm(home, {
    recursive: true,
    force: true,
    maxRetries: 30,
    retryDelay: 100,
  });
});

async function launch(env: NodeJS.ProcessEnv) {
  const { SystemRoot } = process.env;
  const output = join(home, "bootstrap.out");
  // Bun.file as a subprocess sink overwrites bytes without truncating the old tail.
  await rm(output, { force: true });
  const child = Bun.spawn([launcher, "0.6.4"], {
    cwd: home,
    env: {
      HOME: home,
      PATH: home,
      TMPDIR: home,
      ...(windows
        ? { USERPROFILE: home, SystemRoot, TEMP: home, TMP: home }
        : {}),
      ...env,
    },
    stdin: "ignore",
    stdout: Bun.file(output),
    stderr: "inherit",
  });
  onTestFinished(async () => {
    if (child.exitCode === null) child.kill();
    await child.exited;
  });
  const frames = async () =>
    (await readFile(output, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { address?: string });
  return { child, frames };
}

describe("the launcher the packaged app runs", () => {
  it.each([
    {},
    { USER: "someone-else", LOGNAME: "someone-else" },
    { USER: "", LOGNAME: "someone-else" },
  ])(
    "starts and supervises the host with login names %j",
    async (names) => {
      const { child, frames } = await launch(names);
      await expect.poll(frames, { timeout: 30_000 }).toEqual([
        { phase: "start" },
        { phase: "migrating" },
        {
          address: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+$/),
          token: "test-token",
        },
      ]);
      const address = (await frames())[2]!.address!;
      const env = JSON.parse(
        await readFile(join(home, "launch.json"), "utf8"),
      ) as HostLaunch;
      const login =
        process.platform === "darwin"
          ? Bun.spawnSync(["/usr/bin/id", "-un"]).stdout.toString().trim()
          : "";
      expect(env.HOME).toBe(home);
      expect(env.USER ?? "").toBe(names.USER || login);
      expect(env.LOGNAME ?? "").toBe(names.LOGNAME || login);
      if (!windows)
        expect(env.PATH?.startsWith(join(home, ".local", "bin"))).toBe(true);
      expect(env.phases).toBe("1");
      expect(env.summary).toMatch(/host\.json$/);
      expect(existsSync(dirname(env.summary))).toBe(true);
      expect(env.service).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(env.token).toBeTruthy();
      const service = `${env.service}/service`;
      const headers = { authorization: `Bearer ${env.token}` };
      expect((await fetch(service)).status).toBe(401);
      expect(await (await fetch(service, { headers })).json()).toEqual({
        program,
        pid: env.pid,
        running: true,
        crashed: false,
        port: Number(new URL(address).port),
      });
      const post = (action: string) =>
        fetch(`${service}/${action}`, { method: "POST", headers, body: "{}" });
      expect((await post("stop")).ok).toBe(true);
      expect(await (await fetch(service, { headers })).json()).toMatchObject({
        running: false,
        crashed: false,
      });
      expect((await post("start")).ok).toBe(true);
      const pid = async () =>
        ((await (await fetch(address)).json()) as { pid: number }).pid;
      await expect.poll(pid, { timeout: 15_000 }).toEqual(expect.any(Number));
      expect(await pid()).not.toBe(env.pid);
      // A host that exits by itself ends supervision, including on Windows.
      await fetch(`${address}/exit`).catch(() => {});
      await expect.poll(() => child.exitCode, { timeout: 8_000 }).toBe(0);
      expect(existsSync(dirname(env.summary))).toBe(false);
      await expect(fetch(service, { headers })).rejects.toThrow();
    },
    70_000,
  );

  it("opens an existing host and exits without supervising it", async () => {
    const connection = { address: "http://127.0.0.1:45999", token: "existing" };
    const { child, frames } = await launch({
      TEST_RUNNING: JSON.stringify(connection),
    });
    expect(await child.exited).toBe(0);
    expect(await frames()).toEqual([connection]);
  }, 20_000);

  it("still reads the token file returned by older hosts", async () => {
    const address = "http://127.0.0.1:45999";
    const tokenFile = join(home, "old-token");
    await Bun.write(tokenFile, "legacy\n");
    const { child, frames } = await launch({
      TEST_RUNNING: JSON.stringify({ address, tokenFile }),
    });
    expect(await child.exited).toBe(0);
    expect(await frames()).toEqual([{ address, token: "legacy" }]);
  }, 20_000);
});
