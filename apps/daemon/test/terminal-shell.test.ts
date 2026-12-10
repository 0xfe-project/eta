/**
 * Which shell a person's terminal runs: theirs, as a login shell, found the way a terminal
 * window finds it; and on Windows the best of what is installed.
 */
import type { ShellProbe } from "../src/terminal/shell";
import { userInfo } from "node:os";
import { describe, expect, it } from "vitest";
import { accountShell, findShell } from "../src/terminal/shell";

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
      findShell(posix({ have: ["/usr/bin/zsh", "/bin/bash", "/bin/sh"] })).file,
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
          ETA_DATA_DIR: "/Users/Ada/Library/Application Support/Team",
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
      ETA_DATA_DIR: "/Users/Ada/Library/Application Support/Team",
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
        ETA_DATA_DIR: "D:\\App Data\\Team",
        USERPROFILE: "C:\\Users\\Ada",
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
    expect(shell.env.ETA_DATA_DIR).toBe("D:\\App Data\\Team");
    expect(shell.env.USERPROFILE).toBe("C:\\Users\\Ada");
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

    expect(findShell(windows({})).file).toBe("C:\\Windows\\System32\\cmd.exe");
  });
});

describe("the account's login shell", () => {
  const fail = () => {
    throw new Error("not here");
  };
  it("is what the user database says, not $SHELL", () => {
    expect(
      accountShell("linux", () => "ada:x:1000:1000::/home/ada:/usr/bin/fish\n"),
    ).toBe("/usr/bin/fish");
    expect(
      accountShell("darwin", () => "UserShell: /opt/homebrew/bin/bash\n"),
    ).toBe("/opt/homebrew/bin/bash");
  });

  it("is read from /etc/passwd when there is no getent", () => {
    const uid = String(userInfo().uid);
    expect(
      accountShell(
        "linux",
        fail,
        () =>
          `root:x:0:0::/root:/bin/sh\nada:x:${uid}:${uid}::/home/ada:/bin/bash\n`,
      ),
    ).toBe("/bin/bash");
  });

  it("is nothing on Windows, or when nothing answers", () => {
    expect(accountShell("win32")).toBeUndefined();
    expect(accountShell("darwin", fail)).toBeUndefined();
    expect(accountShell("linux", fail, fail)).toBeUndefined();
  });
});
