import { spawn } from "node:child_process";

export type NoBrowser = "ssh" | "noDisplay";

const STILL_RUNNING_MS = 3_000;

export function whyNoBrowser(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): NoBrowser | undefined {
  if (env.SSH_CONNECTION || env.SSH_TTY) return "ssh";
  if (platform === "darwin" || platform === "win32") return undefined;
  return env.DISPLAY || env.WAYLAND_DISPLAY ? undefined : "noDisplay";
}

export function browserCommand(
  platform: NodeJS.Platform,
  url: string,
): string[] {
  const { protocol } = new URL(url);
  if (protocol !== "http:" && protocol !== "https:")
    throw new Error(`not a web address: ${url}`);
  if (platform === "darwin") return ["open", url];
  if (platform === "win32")
    return ["rundll32.exe", "url.dll,FileProtocolHandler", url];
  return ["xdg-open", url];
}

export function launchBrowser(argv: string[]): Promise<boolean> {
  const [program, ...args] = argv;
  if (program === undefined) return Promise.resolve(false);
  return new Promise((resolve) => {
    const child = spawn(program, args, { detached: true, stdio: "ignore" });
    const timer = setTimeout(resolve, STILL_RUNNING_MS, true);
    const settle = (opened: boolean) => {
      clearTimeout(timer);
      resolve(opened);
    };
    child.once("error", () => settle(false));
    child.once("exit", (code) => settle(code === 0));
    child.unref();
  });
}
