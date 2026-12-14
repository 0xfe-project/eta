/**
 * Check that a compiled host opens a project terminal: start the file on loopback with a home of
 * its own, make a project, open its terminal over the wire, type a command and read its output
 * back, resize, and close it. On Windows the shell runs in ConPTY through `node-pty`, which the
 * executable carries and unpacks (`src/projects/windows-pty.ts`); nothing run from source, with
 * `node_modules` beside it, can see whether a build forgot it.
 *
 *   bun run --cwd apps/eta check:terminal <eta-host>   (an absolute path, or one from apps/eta)
 *
 * Exits non-zero, with what the shell printed and what the host logged, when it does not work.
 */
import type { ServerFrame } from "@eta/client-contracts";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";

/**
 * Call a host op, retrying while the host is still mounting its plugins.
 * `/up` and `hello` can answer before `product.mount(server)` finishes registering `projects`,
 * so early calls fail with `unknown op: <target>.<action>` (see `scripts/upgrade-e2e/seed.ts`).
 * An op that is not mounted has not run, so retrying is safe.
 */
export async function callUntilMounted<T>(
  call: (target: string, action: string, args: unknown) => Promise<T>,
  target: string,
  action: string,
  args: unknown,
  options: {
    timeoutMs?: number;
    intervalMs?: number;
    hostExitCode?: () => number | null | undefined;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const intervalMs = options.intervalMs ?? 100;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
  const missing = `unknown op: ${target}.${action}`;
  const deadline = now() + timeoutMs;

  const checkHostExited = (): void => {
    const code = options.hostExitCode?.();
    if (code !== null && code !== undefined) {
      throw new Error(
        `host exited with code ${code} before ${target}.${action} mounted`,
      );
    }
  };

  for (;;) {
    checkHostExited();
    try {
      return await call(target, action, args);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes(missing)) throw error;
      checkHostExited();
      const remaining = deadline - now();
      if (remaining <= 0) {
        throw new Error(
          `timed out waiting for ${target}.${action} to mount after ${timeoutMs}ms: ${message}`,
        );
      }
      await sleep(Math.min(intervalMs, remaining));
    }
  }
}

async function main(): Promise<void> {
  const binary = process.argv[2];
  if (binary === undefined) {
    console.error("Usage: bun apps/eta/scripts/check-terminal.ts <eta-host>");
    process.exit(2);
  }

  const windows = process.platform === "win32";
  // Typed as the person would, with Enter; `term-ok` is the output, not the echo of the line.
  const LINE = windows
    ? `Write-Output ("term-" + "ok")\r`
    : `printf 'term-%s\\n' ok\r`;

  const free = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(),
  });
  const port = free.port;
  await free.stop(true);
  if (port === undefined) throw new Error("failed to allocate loopback port");

  const home = mkdtempSync(join(tmpdir(), "eta-terminal-"));
  const project = join(home, "project");
  mkdirSync(project);
  // The shell is the runner's login shell, in this home: zsh with no `.zshrc` at all stops at its
  // first-run menu, which would take the line as an answer.
  writeFileSync(join(home, ".zshrc"), "");
  const host = Bun.spawn(
    [resolve(binary), "--port", String(port), "--no-llm", "--no-web"],
    {
      env: { ...process.env, HOME: home, USERPROFILE: home },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  let hostExitCode: number | null = null;
  void host.exited.then((code) => {
    hostExitCode = code;
  });
  const currentHostExitCode = (): number | null =>
    host.exitCode ?? hostExitCode;
  const logs: string[] = [];
  for (const stream of [host.stdout, host.stderr]) {
    void (async () => {
      for await (const chunk of stream)
        logs.push(new TextDecoder().decode(chunk));
    })();
  }

  function fail(message: string, output = ""): never {
    console.error(`--- what the shell printed ---\n${output}`);
    console.error(`--- what the host logged ---\n${logs.join("")}`);
    console.error(message);
    host.kill();
    process.exit(1);
  }

  async function up(): Promise<void> {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      const code = currentHostExitCode();
      if (code !== null)
        fail(`the host exited with code ${code} before coming up`);
      try {
        if ((await fetch(`http://127.0.0.1:${port}/up`)).ok) return;
      } catch {
        // Not listening yet.
      }
      await Bun.sleep(250);
    }
    fail("the host did not come up");
  }

  try {
    await up();
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const pending = new Map<
      string,
      { resolve: (value: unknown) => void; reject: (error: Error) => void }
    >();
    let output = "";
    let exited = false;
    let next = 0;
    const hello = Promise.withResolvers<void>();
    socket.addEventListener("message", (event) => {
      const frame = JSON.parse(String(event.data)) as ServerFrame;
      if (frame.type === "hello") hello.resolve();
      else if (frame.type === "reply") {
        const waiting = pending.get(frame.requestId);
        pending.delete(frame.requestId);
        if (frame.ok) waiting?.resolve(frame.result);
        else waiting?.reject(new Error(frame.error));
      } else if (
        frame.type === "event" &&
        frame.target.startsWith("projects.terminals.")
      ) {
        if (frame.name === "data")
          output += (frame.data as { text: string }).text;
        if (frame.name === "exit") exited = true;
      }
    });
    socket.addEventListener("close", () => {
      const error = new Error("host socket closed");
      hello.reject(error);
      for (const waiting of pending.values()) waiting.reject(error);
      pending.clear();
    });
    const call = <T>(target: string, action: string, args: unknown) =>
      new Promise<T>((resolve, reject) => {
        const requestId = String(++next);
        pending.set(requestId, {
          resolve: resolve as (value: unknown) => void,
          reject,
        });
        socket.send(
          JSON.stringify({ op: "call", requestId, target, action, args }),
        );
      });
    const until = async (done: () => boolean, what: string) => {
      const deadline = Date.now() + 60_000;
      while (!done()) {
        if (Date.now() > deadline)
          fail(`timed out waiting for ${what}`, output);
        await Bun.sleep(50);
      }
    };
    await hello.promise.catch((error: unknown) =>
      fail(`hello failed: ${String(error)}`),
    );

    const { project: made } = await callUntilMounted<{
      project: { id: string };
    }>(
      call,
      "projects",
      "create",
      { path: project },
      {
        hostExitCode: currentHostExitCode,
      },
    ).catch((error: unknown) =>
      fail(`projects.create failed: ${String(error)}`),
    );
    const { terminalId } = await call<{ terminalId: string }>(
      "projects",
      "terminalOpen",
      { projectId: made.id, cols: 100, rows: 30 },
    ).catch((error: unknown) => fail(`terminalOpen failed: ${String(error)}`));
    socket.send(
      JSON.stringify({
        op: "subscribe",
        target: `projects.terminals.${terminalId}`,
      }),
    );
    await call("projects", "terminalInput", { terminalId, data: LINE });
    await until(() => output.includes("term-ok"), "the command's output");
    const resized = await call<{ ok: boolean }>("projects", "terminalResize", {
      terminalId,
      cols: 120,
      rows: 40,
    });
    if (!resized.ok) fail("terminalResize did not take", output);
    const replay = await call<{ text: string; open: boolean }>(
      "projects",
      "terminalAttach",
      { terminalId },
    );
    if (!replay.open || !replay.text.includes("term-ok"))
      fail("terminalAttach did not give back what the shell printed", output);
    const closed = await call<{ closed: boolean }>(
      "projects",
      "terminalClose",
      {
        terminalId,
      },
    );
    if (!closed.closed) fail("terminalClose did not close it", output);
    const { terminals } = await call<{ terminals: unknown[] }>(
      "projects",
      "terminalList",
      { projectId: made.id },
    );
    if (terminals.length !== 0)
      fail("the closed terminal is still listed", output);
    socket.close();

    console.log(output);
    if (windows) {
      const unpacked = readdirSync(join(home, ".eta", "unpacked")).filter(
        (entry) => entry.startsWith("pty-"),
      );
      if (unpacked.length !== 1)
        fail("node-pty was not unpacked from the file", output);
      console.log(`node-pty unpacked to ${unpacked[0]}`);
    }
    console.log(
      `the terminal opened, ran a command, resized, and closed${exited ? " (the shell exited)" : ""}`,
    );
  } finally {
    host.kill();
    await host.exited;
    try {
      rmSync(home, { recursive: true, force: true });
    } catch {
      // Windows may still hold a file the host had open; the runner's temp goes anyway.
    }
  }
}

if (import.meta.main) {
  await main();
}
