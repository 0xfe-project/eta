/**
 * An interactive shell in a project directory, on the project's machine: this host's, or a
 * daemon's over the link. Keys go in as they are (a newline is a key, not a blank field), and what
 * the shell prints comes back as events. The shell is the machine's, not the client's: a client
 * that leaves finds it again, with what it printed meanwhile.
 */
import type { ProjectTerminalData } from "@eta/client-contracts";
import type { Client } from "./support/client";
import type { World } from "./support/world";
import { Buffer } from "node:buffer";
import { realpathSync } from "node:fs";
import process from "node:process";
import { stripVTControlCharacters } from "node:util";
import { TERMINAL_LIMITS } from "@eta/daemon";
import { localWindowsProbe, windowsShell } from "@eta/ssh";
import { afterAll, beforeAll, describe, expect, it } from "xmas:test";
import { connect, until } from "./support/client";
import { approve, dropLink, startDaemon } from "./support/daemon";
import { world } from "./support/world";

const OSC = new RegExp(
  `${String.fromCharCode(0x1b)}\\][^${String.fromCharCode(0x07)}]*${String.fromCharCode(0x07)}`,
  "g",
);
const plain = (text: string): string =>
  stripVTControlCharacters(text).replace(OSC, "");

// The shell is the person's login shell. Here it is `/bin/sh` (Git's `sh.exe` on Windows), so a
// profile on the machine that runs the tests (a slow prompt, a banner) or PowerShell's syntax is
// not part of them; which shell is found is `apps/daemon/test/terminal-shell.test.ts`.
let chosen: string | undefined;
beforeAll(() => {
  chosen = process.env.ETA_TERMINAL_SHELL;
  process.env.ETA_TERMINAL_SHELL =
    process.platform === "win32" ? windowsShell(localWindowsProbe) : "/bin/sh";
});
afterAll(() => {
  if (chosen === undefined) delete process.env.ETA_TERMINAL_SHELL;
  else process.env.ETA_TERMINAL_SHELL = chosen;
});

/** What the client was shown of a terminal, joined by `end` the way the app joins it. */
function output(client: Client, terminalId: string): string {
  const target = `projects.terminals.${terminalId}`;
  let text = "";
  let shown = 0;
  for (const frame of client.frames) {
    if (
      frame.type !== "event" ||
      frame.target !== target ||
      frame.name !== "data"
    )
      continue;
    const data = frame.data as ProjectTerminalData;
    if (data.end <= shown) continue;
    const start = data.end - data.text.length;
    text += data.text.slice(Math.max(0, shown - start));
    shown = data.end;
  }
  return plain(text);
}

async function open(client: Client, projectId: string) {
  const { terminalId } = (await client.call("projects", "terminalOpen", {
    projectId,
  })) as { terminalId: string };
  client.subscribe(`projects.terminals.${terminalId}`);
  return terminalId;
}

async function send(client: Client, terminalId: string, data: string) {
  return (await client.call("projects", "terminalInput", {
    terminalId,
    data,
  })) as { ok: boolean };
}

/** Lets the terminal settle: nothing new in its output for a beat, so what a line is about to
 * meet is a shell at its prompt rather than a burst still being drawn. */
async function drain(client: Client, terminalId: string): Promise<void> {
  const deadline = Date.now() + (process.platform === "win32" ? 10_000 : 5_000);
  let seen = output(client, terminalId).length;
  while (Date.now() < deadline) {
    await new Promise<void>((resolve) => setTimeout(resolve, 200));
    const now = output(client, terminalId).length;
    if (now === seen) return;
    seen = now;
  }
}

/** Types one line the way a person does: small chunks, each waited for in the terminal's own echo
 * before the next goes in, and the Enter key last. A missing echo only ends the gating: the rest
 * of the line goes in ungated, the single write the test made before this, and nothing already
 * sent goes again — so a console too loaded to answer (or one that ate the line at a Ctrl-C)
 * cannot turn a slow echo into a lost line, and the marker's retype below stays the recovery for
 * a line whose output never came. The gate is Windows' 20 s; elsewhere it is short, and one
 * stalled echo at most per line, so a slow console cannot crowd the marker step's answer budget.
 * Echoes match with newlines dropped, because a console answers the Enter key with `\r\n` and
 * breaks a wrapped line the same way. */
async function typeLine(
  client: Client,
  terminalId: string,
  line: string,
): Promise<void> {
  const body = line.endsWith("\n") ? line.slice(0, -1) : line;
  const flat = (text: string): string =>
    text.replaceAll("\r", "").replaceAll("\n", "");
  let consumed = flat(output(client, terminalId)).length;
  let gated = true;
  for (const chunk of body.match(/.{1,12}/gs) ?? []) {
    await send(client, terminalId, chunk);
    if (gated) {
      gated = await until(
        () => {
          const shown = flat(output(client, terminalId));
          const at = shown.indexOf(chunk, consumed);
          if (at < 0) return false;
          consumed = at + chunk.length;
          return true;
        },
        process.platform === "win32" ? 20_000 : 5_000,
      ).then(
        () => true,
        () => false,
      );
    }
  }
  await send(client, terminalId, "\n");
}

const gone = (pid: number) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
};

/** The shell's process id: Git's sh on Windows says its own (MSYS) one, and Windows' in `/proc`. */
const PID_LINE =
  process.platform === "win32"
    ? "read -r p < /proc/$$/winpid; printf 'pid:%s\\n' \"$p\"\n"
    : "printf 'pid:%s\\n' \"$$\"\n";

async function pidOf(client: Client, terminalId: string): Promise<number> {
  await typeLine(client, terminalId, PID_LINE);
  let pid = 0;
  await until(() => {
    const found = /pid:(\d+)/.exec(output(client, terminalId));
    if (found === null) return false;
    pid = Number(found[1]);
    return true;
  });
  return pid;
}

async function expectOutput(
  client: Client,
  id: string,
  label: string,
  check: (text: string) => boolean,
  timeoutMs?: number,
): Promise<void> {
  let last = "";
  await until(() => {
    last = output(client, id);
    return check(last);
  }, timeoutMs).catch((error: unknown) => {
    throw new Error(
      `${error instanceof Error ? error.message : String(error)} (step=${label}, frames=${client.frames.length}, len=${last.length}, tail=${JSON.stringify(last.slice(-200))})`,
      { cause: error },
    );
  });
}

/** Drive one terminal through a line, the directory, a resize and a Ctrl-C. */
async function exercise(w: World, projectId: string, path: string) {
  const winTimeout = process.platform === "win32" ? 60_000 : undefined;
  const id = await open(w.client, projectId);
  // Enter is a newline. `string` would reject it as blank; this must not.
  expect(await send(w.client, id, "\n")).toEqual({ ok: true });

  await drain(w.client, id);
  await typeLine(w.client, id, "printf 'hello-%s\\n' pty\n");
  await expectOutput(
    w.client,
    id,
    "hello-pty",
    (text) => text.includes("hello-pty"),
    winTimeout,
  );

  // Git's sh writes `/c/...`; `pwd -W` is the same directory as Windows writes it, with `/`.
  const same = (text: string) => text.replaceAll("\\", "/").toLowerCase();
  const cwd = realpathSync(path);
  const cwdCmd =
    process.platform === "win32"
      ? "printf 'cwd:'; pwd -W\n"
      : "printf 'cwd:%s\\n' \"$PWD\"\n";
  const hasCwd = (text: string) => {
    const norm = same(text);
    return (
      norm.includes(same(`cwd:${path}`)) || norm.includes(same(`cwd:${cwd}`))
    );
  };
  await drain(w.client, id);
  await typeLine(w.client, id, cwdCmd);
  await expectOutput(w.client, id, "cwd", hasCwd, winTimeout);

  expect(
    await w.client.call("projects", "terminalResize", {
      terminalId: id,
      cols: 100,
      rows: 40,
    }),
  ).toEqual({ ok: true });
  if (process.platform === "win32") {
    // Wait for each `stty size` probe to finish (via a unique marker) before checking whether
    // ConPTY has propagated the new size, so slow MSYS2 forks never queue duplicate commands
    // ahead of the next step.
    await new Promise<void>((resolve) => setTimeout(resolve, 300));
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const done = `rsz-${attempt}`;
      await typeLine(
        w.client,
        id,
        `stty size; printf 'rsz-%s\\n' ${attempt}\n`,
      );
      await expectOutput(
        w.client,
        id,
        `resize-probe-${attempt}`,
        (text) => text.includes(done),
        winTimeout,
      );
      if (output(w.client, id).includes("40 100")) break;
      await new Promise<void>((resolve) => setTimeout(resolve, 300));
    }
  } else {
    await typeLine(w.client, id, "stty size\n");
  }
  await expectOutput(
    w.client,
    id,
    "resize",
    (text) => text.includes("40 100"),
    winTimeout,
  );

  // `ready-go` is the command's output, not the echo of what was typed.
  const sleepSeconds = process.platform === "win32" ? 60 : 30;
  await drain(w.client, id);
  await typeLine(
    w.client,
    id,
    `printf 'ready-%s\\n' go; sleep ${sleepSeconds}\n`,
  );
  await expectOutput(
    w.client,
    id,
    "ready-go",
    (text) => text.includes("ready-go"),
    winTimeout,
  );
  // The sleep has to have started for Ctrl-C to stop it (Git's sh forks slowly), and a console's
  // Ctrl-C throws away what was typed ahead of it (Windows): the next line goes after it.
  await new Promise<void>((resolve) =>
    setTimeout(resolve, process.platform === "win32" ? 3_000 : 1_000),
  );
  // The marker goes in with an echo receipt, and if its output still does not come, the console
  // ate the line at the Ctrl-C and the whole line is typed again from a settled prompt. The
  // clock then measures the attempt that could answer, which is the Ctrl-C responsiveness this
  // step asserts.
  const interrupt = async (): Promise<void> => {
    await send(w.client, id, "\x03");
    await new Promise<void>((resolve) =>
      setTimeout(resolve, process.platform === "win32" ? 1_000 : 300),
    );
  };
  const typeMarker = async (): Promise<void> => {
    await drain(w.client, id);
    await typeLine(w.client, id, "printf 'marker-%s\\n' ok\n");
  };
  let started = Date.now();
  let arrived = false;
  try {
    await interrupt();
    await typeMarker();
    arrived = await until(
      () => output(w.client, id).includes("marker-ok"),
      15_000,
    ).then(
      () => true,
      () => false,
    );
  } catch {
    // A missing echo no longer throws — the gating degrades — but the net stays up, and the
    // retype below is the recovery either way.
  }
  if (!arrived) {
    await interrupt();
    started = Date.now();
    await typeMarker();
  }
  await expectOutput(
    w.client,
    id,
    "marker-ok",
    (text) => text.includes("marker-ok"),
    winTimeout,
  );
  expect(Date.now() - started).toBeLessThan(
    process.platform === "win32" ? 45_000 : 10_000,
  );
  return id;
}

describe("projects terminal", () => {
  it(
    "runs a line, stays in the project, resizes, and takes a Ctrl-C",
    async () => {
      const w = await world();
      const project = await w.project();
      const id = await exercise(w, project.id, project.path);
      await w.client.call("projects", "terminalClose", { terminalId: id });
    },
    process.platform === "win32" ? 180_000 : undefined,
  );

  it(
    "kills the shell when the terminal closes",
    async () => {
      const w = await world();
      const project = await w.project();
      const id = await open(w.client, project.id);
      const pid = await pidOf(w.client, id);
      expect(
        await w.client.call("projects", "terminalClose", { terminalId: id }),
      ).toEqual({ closed: true });
      await until(() => gone(pid));
      expect(
        await w.client.call("projects", "terminalList", {
          projectId: project.id,
        }),
      ).toEqual({ terminals: [] });
    },
    process.platform === "win32" ? 120_000 : undefined,
  );

  it(
    "keeps the shell for a client that leaves, and draws it again for the next",
    async () => {
      const w = await world();
      const project = await w.project();
      const id = await open(w.client, project.id);
      const pid = await pidOf(w.client, id);
      await send(w.client, id, "printf 'before-%s\\n' leaving\n");
      await until(() => output(w.client, id).includes("before-leaving"));
      w.client.close();

      const next = await connect(`ws://127.0.0.1:${w.host.port}/ws`);
      await next.hello();
      const { terminals } = (await next.call("projects", "terminalList", {
        projectId: project.id,
      })) as { terminals: { terminalId: string; open: boolean }[] };
      expect(
        terminals.map(({ terminalId, open }) => ({ terminalId, open })),
      ).toEqual([{ terminalId: id, open: true }]);
      expect(gone(pid)).toBe(false);

      next.subscribe(`projects.terminals.${id}`);
      const replay = (await next.call("projects", "terminalAttach", {
        terminalId: id,
      })) as { text: string; end: number; open: boolean };
      expect(replay.open).toBe(true);
      expect(plain(replay.text)).toContain("before-leaving");
      // The same shell, still there: what it prints now comes after what was kept.
      await send(next, id, "printf 'after-%s\\n' back\n");
      await until(() => output(next, id).includes("after-back"));
      await next.call("projects", "terminalClose", { terminalId: id });
      await until(() => gone(pid));
      next.close();
    },
    process.platform === "win32" ? 120_000 : undefined,
  );

  // On Windows the wait for the output below takes up to 120 s, past the 60 s the config gives a
  // test there: this one gets that wait and room for the exit after it.
  it(
    "keeps only the tail of a long output, and says when a shell exits",
    async () => {
      const w = await world();
      const project = await w.project();
      const id = await open(w.client, project.id);
      if (process.platform === "win32") {
        await send(w.client, id, "printf 'ready-%s\\n' tail\n");
        await until(() => output(w.client, id).includes("ready-tail"));
      }
      // 80K characters of digits (more than is kept), then a marker: the kept text ends with the
      // marker and is no longer than the limit. Shell builtins only, no `yes | head` pipe: avoids
      // MSYS2 fork/pipe stalls under loaded Windows CI runners.
      await send(
        w.client,
        id,
        "s=0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789; s=$s$s$s$s$s$s$s$s$s$s; i=0; while [ $i -lt 80 ]; do printf '%s\\n' \"$s\"; i=$((i+1)); done; printf 'tail-%s\\n' end\n",
      );
      let seenFrames = -1;
      let lastOutput = "";
      await until(
        () => {
          if (w.client.frames.length === seenFrames) return false;
          seenFrames = w.client.frames.length;
          lastOutput = output(w.client, id);
          return lastOutput.includes("tail-end");
        },
        process.platform === "win32" ? 240_000 : 30_000,
      ).catch((error: unknown) => {
        throw new Error(
          `${error instanceof Error ? error.message : String(error)} (frames=${w.client.frames.length}, len=${lastOutput.length}, tail=${JSON.stringify(lastOutput.slice(-200))})`,
          { cause: error },
        );
      });
      const replay = (await w.client.call("projects", "terminalAttach", {
        terminalId: id,
      })) as { text: string; end: number };
      expect(replay.text.length).toBeLessThanOrEqual(TERMINAL_LIMITS.keepChars);
      expect(plain(replay.text)).toContain("tail-end");
      expect(replay.end).toBeGreaterThan(TERMINAL_LIMITS.keepChars);

      await send(w.client, id, "exit 3\n");
      await until(() =>
        w.client.frames.some(
          (frame) =>
            frame.type === "event" &&
            frame.target === `projects.terminals.${id}` &&
            frame.name === "exit",
        ),
      );
      const listed = (await w.client.call("projects", "terminalList", {
        projectId: project.id,
      })) as { terminals: { open: boolean; code: number | null }[] };
      expect(listed.terminals).toMatchObject([{ open: false, code: 3 }]);
      expect(await send(w.client, id, "\n")).toEqual({ ok: false });
    },
    process.platform === "win32" ? 300_000 : undefined,
  );

  it("has no limit on how many are open", async () => {
    const w = await world();
    const project = await w.project();
    const ids: string[] = [];
    for (let i = 0; i < 12; i += 1) ids.push(await open(w.client, project.id));
    const { terminals } = (await w.client.call("projects", "terminalList", {
      projectId: project.id,
    })) as { terminals: unknown[] };
    expect(terminals).toHaveLength(12);
    for (const terminalId of ids)
      await w.client.call("projects", "terminalClose", { terminalId });
  });

  it("refuses an unknown id and a paste that is too large", async () => {
    const w = await world();
    const project = await w.project();
    expect(await send(w.client, "missing", "\n")).toEqual({ ok: false });
    expect(
      await w.client.call("projects", "terminalClose", {
        terminalId: "missing",
      }),
    ).toEqual({ closed: false });
    await expect(
      w.client.call("projects", "terminalAttach", { terminalId: "missing" }),
    ).rejects.toThrow(/ended/);

    const id = await open(w.client, project.id);
    const huge = "x".repeat(TERMINAL_LIMITS.maxInputBytes + 1);
    await expect(send(w.client, id, huge)).rejects.toThrow(/too large/);
    expect(Buffer.byteLength(huge)).toBeGreaterThan(
      TERMINAL_LIMITS.maxInputBytes,
    );
    await w.client.call("projects", "terminalClose", { terminalId: id });
  });

  it("refuses an SSH machine's project", async () => {
    const w = await world();
    const machineId = crypto.randomUUID();
    const projectId = crypto.randomUUID();
    const now = Date.now();
    w.host.db
      .query(
        "INSERT INTO machine (id, kind, name, created_at) VALUES (?, 'ssh', 'gpu-box', ?)",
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
    ).rejects.toThrow(/has no terminal/);
  });
});

describe("a daemon's terminal", () => {
  it(
    "runs on the daemon's machine, through its link",
    async () => {
      const w = await world();
      const daemon = await startDaemon(w.host, w.client, { name: "gpu-box" });
      await approve(w.client, daemon);
      const project = await w.project({ machineId: daemon.machineId });
      const id = await exercise(w, project.id, project.path);
      const pid = await pidOf(w.client, id);
      expect(
        await w.client.call("projects", "terminalClose", { terminalId: id }),
      ).toEqual({ closed: true });
      await until(() => gone(pid));
    },
    process.platform === "win32" ? 180_000 : undefined,
  );

  it(
    "keeps running while the link is down, and catches up when it is back",
    async () => {
      const w = await world();
      const daemon = await startDaemon(w.host, w.client, { name: "gpu-box" });
      await approve(w.client, daemon);
      const project = await w.project({ machineId: daemon.machineId });
      const id = await open(w.client, project.id);
      const pid = await pidOf(w.client, id);

      // Printed while the link is down: no event can carry it, the kept output does.
      const from = w.client.frames.length;
      await drain(w.client, id);
      await typeLine(w.client, id, "sleep 0.3; printf 'while-%s\\n' away\n");
      await dropLink(w.host, w.client, daemon);
      await until(() =>
        w.client.frames
          .slice(from)
          .some(
            (frame) =>
              frame.type === "event" &&
              frame.target === `projects.terminals.${id}` &&
              frame.name === "reattach",
          ),
      );
      expect(gone(pid)).toBe(false);
      await until(async () => {
        const replay = (await w.client.call("projects", "terminalAttach", {
          terminalId: id,
        })) as { text: string };
        return plain(replay.text).includes("while-away");
      });
      await drain(w.client, id);
      await typeLine(w.client, id, "printf 'still-%s\\n' here\n");
      await until(() => output(w.client, id).includes("still-here"));
      await w.client.call("projects", "terminalClose", { terminalId: id });
    },
    process.platform === "win32" ? 180_000 : undefined,
  );

  it("ends with its daemon", async () => {
    const w = await world();
    const daemon = await startDaemon(w.host, w.client, { name: "gpu-box" });
    await approve(w.client, daemon);
    const project = await w.project({ machineId: daemon.machineId });
    const id = await open(w.client, project.id);
    const pid = await pidOf(w.client, id);

    await daemon.stop();
    await until(() => gone(pid));
  });
});
