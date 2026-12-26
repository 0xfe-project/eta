import { describe, expect, it } from "vitest";
import {
  browserCommand,
  launchBrowser,
  whyNoBrowser,
} from "../../src/ext/web/browser";

const URL_WITH_SHELL_TEXT =
  "http://127.0.0.1:8787/?conversation=%26%20whoami&x=1|y";

describe("opening a browser", () => {
  it.each(["darwin", "linux", "win32"] as const)(
    "hands the address to the %s opener as one argument, with no shell",
    (platform) => {
      const [program, ...args] = browserCommand(platform, URL_WITH_SHELL_TEXT);
      expect(args.at(-1)).toBe(URL_WITH_SHELL_TEXT);
      expect(args.filter((arg) => arg.includes("whoami"))).toHaveLength(1);
      expect(program).not.toMatch(/^(cmd|sh|bash|powershell|pwsh)(\.exe)?$/);
    },
  );

  it("does not go through explorer, which misreads a query on Windows", () => {
    expect(browserCommand("win32", "http://h/?a=b")).toEqual([
      "rundll32.exe",
      "url.dll,FileProtocolHandler",
      "http://h/?a=b",
    ]);
  });

  it.each(["file:///etc/passwd", "javascript:alert(1)", "not a url"])(
    "refuses %s",
    (url) => {
      expect(() => browserCommand("linux", url)).toThrow();
    },
  );

  it("is not possible in a terminal reached over SSH", () => {
    for (const env of [
      { SSH_CONNECTION: "a b c d" },
      { SSH_TTY: "/dev/pts/1" },
    ])
      expect(whyNoBrowser({ ...env, DISPLAY: ":0" }, "linux")).toBe("ssh");
  });

  it("is not possible on Linux without a graphical session", () => {
    expect(whyNoBrowser({}, "linux")).toBe("noDisplay");
    expect(whyNoBrowser({ DISPLAY: ":0" }, "linux")).toBeUndefined();
    expect(whyNoBrowser({ WAYLAND_DISPLAY: "w" }, "linux")).toBeUndefined();
  });

  it("needs no display variable on macOS or Windows", () => {
    expect(whyNoBrowser({}, "darwin")).toBeUndefined();
    expect(whyNoBrowser({}, "win32")).toBeUndefined();
  });

  it("reports an opener that is not there", async () => {
    await expect(
      launchBrowser(["eta-no-such-opener-program", "http://h/"]),
    ).resolves.toBe(false);
  });

  it("reports an opener that fails, and one that succeeds", async () => {
    const node = process.execPath;
    await expect(launchBrowser([node, "-e", "process.exit(3)"])).resolves.toBe(
      false,
    );
    await expect(launchBrowser([node, "-e", "process.exit(0)"])).resolves.toBe(
      true,
    );
  });
});
