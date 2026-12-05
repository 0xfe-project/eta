/**
 * How to run this eta-host again from a terminal on the machine it runs on, written for that
 * machine's shell: the built executable, or the runtime and the source it was started from. A page that
 * shows a command to copy puts this in front of the arguments, so what is pasted runs.
 */
import type { Platform } from "node:process";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import process from "node:process";
import { COMPILED } from "./resources";

/**
 * A built executable is its own program: an XMASPKG build, or a Bun one that runs its code from its
 * own file system (`/$bunfs/…` or `B:\~BUN\…`). The empty name is the running host when built.
 */
const built = (main: string): boolean =>
  main === "" ||
  main.startsWith("/$bunfs/") ||
  /^[A-Z]:[\\/]~BUN[\\/]/i.test(main);

/** The source this process was started from; none when it is a built executable. */
const ownMain = (): string => (COMPILED ? "" : (process.argv[1] ?? ""));

const shell = (word: string): string =>
  /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;

const powershell = (word: string): string => `'${word.replaceAll("'", "''")}'`;

/**
 * The account's own home, from the system's record of it rather than `HOME`, which Bun's
 * `userInfo()` follows too: `~name` in sh reads the account database. Windows keeps it in
 * `HOMEDRIVE` and `HOMEPATH`, which a changed `USERPROFILE` leaves alone. Undefined when nothing
 * says.
 */
function accountHome(platform: Platform): string | undefined {
  if (platform === "win32") {
    const { HOMEDRIVE, HOMEPATH } = process.env;
    return HOMEDRIVE && HOMEPATH ? `${HOMEDRIVE}${HOMEPATH}` : undefined;
  }
  const said = spawnSync("sh", ["-c", 'eval printf %s "~$(id -un)"'], {
    encoding: "utf8",
  });
  return said.status === 0 && said.stdout.startsWith("/")
    ? said.stdout
    : undefined;
}

/** The words that run this eta-host: the built executable, or the runtime and the source. */
export function hostArgv(
  main: string = ownMain(),
  execPath: string = process.execPath,
): string[] {
  return built(main) ? [execPath] : [execPath, main];
}

export function hostProgram(
  options: {
    main?: string;
    execPath?: string;
    platform?: Platform;
    home?: string;
    ownHome?: string;
  } = {},
): string {
  const main = options.main ?? ownMain();
  const execPath = options.execPath ?? process.execPath;
  const platform = options.platform ?? process.platform;
  const home = options.home ?? homedir();
  const ownHome = options.ownHome ?? accountHome(platform) ?? home;
  const words = hostArgv(main, execPath);
  // A host started with another home keeps its data there, and so must the command.
  if (platform === "win32")
    return `${home === ownHome ? "" : `$env:USERPROFILE=${powershell(home)}; `}& ${words.map(powershell).join(" ")}`;
  return `${home === ownHome ? "" : `HOME=${shell(home)} `}${words.map(shell).join(" ")}`;
}
