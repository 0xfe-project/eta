/**
 * Which shell a person's terminal runs: theirs, as a login shell, found the way a terminal
 * window finds it; and on Windows the best of what is installed.
 */
import type { ShellProbe } from "../src/terminal/shell";
import { describe, expect, it } from "vitest";
import { findShell } from "../src/terminal/shell";

function posix(
  fields: Partial<ShellProbe> & { have?: string[] } = {},
): ShellProbe {
  const have = new Set(fields.have ?? []);
  return {
    platform: "linux",
    env: {},
    loginShell: () => undefined,
    runnable: (path) => have.has(path),
    gitShell: () => undefined,
    ...fields,
  };
}

describe("a POSIX terminal's shell", () => {
  it("is $SHELL, started as a login shell", () => {
    const shell = findShell(
      posix({
        env: { SHELL: "/usr/bin/fish", PATH: "/usr/bin:/bin" },
        loginShell: () => "/bin/bash",
        have: ["/usr/bin/fish", "/bin/bash"],
      }),
    );
    expect(shell.file).toBe("/usr/bin/fish");
    expect(shell.args).toEqual(["-l"]);
    expect(shell.env.SHELL).toBe("/usr/bin/fish");
  });

  it("is the account's login shell when $SHELL is not set or cannot run", () => {
    expect(
      findShell(
        posix({
          env: { SHELL: "/gone/zsh" },
          loginShell: () => "/bin/bash",
          have: ["/bin/bash", "/bin/zsh"],
        }),
      ).file,
    ).toBe("/bin/bash");
  });

  it("is zsh, then bash, then sh, when neither says one", () => {
    expect(
      findShell(posix({ have: ["/usr/bin/zsh", "/bin/bash", "/bin/sh"] }))
        .file,
    ).toBe("/usr/bin/zsh");
    expect(findShell(posix({ have: ["/bin/bash", "/bin/sh"] })).file).toBe(
      "/bin/bash",
    );
    expect(findShell(posix({ have: [] })).file).toBe("/bin/sh");
  });

  it("is ETA_TERMINAL_SHELL before anything", () => {
    const shell = findShell(
      posix({
        env: { SHELL: "/bin/zsh", ETA_TERMINAL_SHELL: "/bin/sh" },
        have: ["/bin/zsh", "/bin/sh"],
      }),
    );
    expect(shell.file).toBe("/bin/sh");
    expect(shell.args).toEqual(["-l"]);
    expect(shell.env.ETA_TERMINAL_SHELL).toBeUndefined();
  });

  it("is not an account's nologin", () => {
    expect(
      findShell(
        posix({
          loginShell: () => "/usr/sbin/nologin",
          have: ["/usr/sbin/nologin", "/bin/bash"],
        }),
      ).file,
    ).toBe("/bin/bash");
  });

  it("starts from a login's environment, not the process's", () => {
    const shell = findShell(
      posix({
        env: {
          HOME: "/home/ada",
          USER: "ada",
          PATH: "/usr/bin:/bin",
          LANG: "en_US.UTF-8",
          LC_ALL: "C.UTF-8",
          XDG_RUNTIME_DIR: "/run/user/1000",
          SSH_AUTH_SOCK: "/tmp/agent",
          ETA_ADMIN_TOKEN: "secret",
          ANTHROPIC_API_KEY: "secret",
          NODE_OPTIONS: "--inspect",
        },
        have: ["/bin/sh"],
      }),
    );
    expect(shell.env).toEqual({
      HOME: "/home/ada",
      USER: "ada",
      PATH: "/usr/bin:/bin",
      LANG: "en_US.UTF-8",
      LC_ALL: "C.UTF-8",
      XDG_RUNTIME_DIR: "/run/user/1000",
      SSH_AUTH_SOCK: "/tmp/agent",
      SHELL: "/bin/sh",
      TERM: "xterm-256color",
      COLORTERM: "truecolor",
    });
  });
});

describe("a Windows terminal's shell", () => {
  const windows = (fields: Partial<ShellProbe> & { have?: string[] }) =>
    posix({
      platform: "win32",
      env: {
        SystemRoot: "C:\\Windows",
        Path: "C:\\Program Files\\PowerShell\\7;C:\\Windows\\System32",
        ComSpec: "C:\\Windows\\System32\\cmd.exe",
        ETA_ADMIN_TOKEN: "secret",
      },
      ...fields,
    });

  it("is PowerShell 7 when it is on PATH", () => {
    const shell = findShell(
      windows({
        have: [
          "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
          "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
        ],
      }),
    );
    expect(shell.file).toBe("C:\\Program Files\\PowerShell\\7\\pwsh.exe");
    expect(shell.args).toEqual(["-NoLogo"]);
    expect(shell.env.ETA_ADMIN_TOKEN).toBeUndefined();
  });

  it("is Windows PowerShell, then Git's sh, then cmd", () => {
    expect(
      findShell(
        windows({
          have: [
            "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
          ],
          gitShell: () => "C:\\Program Files\\Git\\usr\\bin\\sh.exe",
        }),
      ).file,
    ).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");

    const sh = findShell(
      windows({ gitShell: () => "C:\\Program Files\\Git\\usr\\bin\\sh.exe" }),
    );
    expect(sh.file).toBe("C:\\Program Files\\Git\\usr\\bin\\sh.exe");
    expect(sh.args).toEqual(["--login", "-i"]);
    expect(sh.env.Path?.startsWith("C:\\Program Files\\Git\\usr\\bin;")).toBe(
      true,
    );
    expect(sh.env.PATH).toBeUndefined();
    expect(sh.env.CHERE_INVOKING).toBe("1");

    expect(findShell(windows({})).file).toBe(
      "C:\\Windows\\System32\\cmd.exe",
    );
  });
});
