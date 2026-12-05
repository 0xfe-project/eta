import { expect, test } from "bun:test";
import {
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const entry = fileURLToPath(new URL("./serve.ts", import.meta.url));

const cliCall = z.object({
  command: z.string(),
  home: z.string(),
  config: z.string(),
  pat: z.boolean(),
});

interface CliFixture {
  dir: string;
  invoke: (...args: string[]) => Promise<{ code: number; stderr: string }>;
  calls: () => Promise<z.infer<typeof cliCall>[]>;
}

// Run the real CLI entry and SDK offline; the only Qoder executable on PATH records its invocation.
async function withCli(run: (fixture: CliFixture) => Promise<void>) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "eta-qoder-cli-")));
  try {
    await writeFile(
      join(dir, "qodercli"),
      `#!${process.execPath}
import { appendFileSync } from 'node:fs';
const [command] = process.argv.slice(2), env = process.env;
appendFileSync(env.HOME + '/calls', JSON.stringify({ command, home: env.QODER_CLI_HOME, config: env.QODER_CONFIG_DIR, pat: !!env.QODER_PERSONAL_ACCESS_TOKEN }) + '\\n');
if (command === 'status') console.log(JSON.stringify({ logged_in: true }));
else if (command !== 'login') { console.error('PRIVATE-CLI-DIAGNOSTIC'); process.exit(1); }
`,
      { mode: 0o700 },
    );
    const invoke = async (...args: string[]) => {
      const child = Bun.spawn([process.execPath, entry, ...args], {
        cwd: dir,
        env: {
          PATH: dir,
          HOME: dir,
          QODER_CLI_HOME: "profile",
          QODER_CONFIG_DIR: "config",
          QODER_AGENT_SDK_DEBUG: "1",
          QODER_PERSONAL_ACCESS_TOKEN: "test-must-not-use",
        },
        stdin: "ignore",
        stdout: "ignore",
        stderr: "pipe",
      });
      const [code, stderr] = await Promise.all([
        child.exited,
        new Response(child.stderr).text(),
      ]);
      return { code, stderr };
    };
    const calls = async () =>
      (await readFile(join(dir, "calls"), "utf8"))
        .trimEnd()
        .split("\n")
        .map((line) => cliCall.parse(JSON.parse(line)));
    await run({ invoke, calls, dir });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test.skipIf(process.platform === "win32")(
  "login never asks Eta to probe an occupied port",
  async () => {
    let requests = 0;
    const occupied = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        requests++;
        return new Response(null, { status: 404 });
      },
    });
    try {
      await withCli(async ({ invoke, calls, dir }) => {
        const options = [
          "--port",
          String(occupied.port),
          "--eta",
          occupied.url.origin,
        ];
        expect((await invoke("status", ...options)).code).toBe(0);
        const { code, stderr } = await invoke("login", ...options, "--captain");
        expect(code).toBe(1);
        expect(stderr).toContain("occupied");
        expect(requests).toBe(0);
        const invoked = await calls();
        expect(invoked.map((c) => c.command)).toEqual([
          "status",
          "login",
          "status",
        ]);
        for (const call of invoked) {
          expect(call.home).toBe(join(dir, "profile"));
          expect(call.config).toBe(join(dir, "config"));
          expect(call.pat).toBe(false);
        }
      });
    } finally {
      await occupied.stop(true);
    }
  },
);

test.skipIf(process.platform === "win32")(
  "catalog startup uses the same profile without exposing SDK diagnostics",
  async () => {
    await withCli(async ({ invoke, calls, dir }) => {
      const reserve = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: () => new Response(),
      });
      const port = reserve.port;
      await reserve.stop(true);
      const { code, stderr } = await invoke("serve", "--port", String(port));
      expect(code).toBe(1);
      expect(stderr.trim()).toBe(
        "Could not read the signed-in Qoder account's live model catalog.",
      );
      const invoked = await calls();
      expect(invoked[0].command).toBe("status");
      expect(invoked.length).toBeGreaterThan(1);
      for (const call of invoked) {
        expect(call.home).toBe(join(dir, "profile"));
        expect(call.config).toBe(join(dir, "config"));
        expect(call.pat).toBe(false);
      }
      const logs = await readdir(join(dir, "config", "logs")).catch((error) => {
        if (error.code !== "ENOENT") throw error;
        return [];
      });
      expect(logs.filter((name) => name.startsWith("sdk-daemon-"))).toEqual([]);
    });
  },
);
