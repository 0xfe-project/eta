/**
 * How to run this eta-host again from a terminal on the machine it runs on, written for that
 * machine's shell: the built executable, or Bun and the source it was started from. A page that
 * shows a command to copy puts this in front of the arguments, so what is pasted runs.
 */
import { homedir, userInfo } from "node:os";
import process from "node:process";

/** A built executable runs its code from Bun's own file system: `/$bunfs/…` or `B:\~BUN\…`. */
const built = (main: string): boolean =>
  main.startsWith("/$bunfs/") || /^[A-Z]:[\\/]~BUN[\\/]/i.test(main);

const shell = (word: string): string =>
  /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;

const powershell = (word: string): string => `'${word.replaceAll("'", "''")}'`;

/** The words that run this eta-host: the built executable, or Bun and the source. */
export function hostArgv(
  main: string = Bun.main,
  execPath: string = process.execPath,
): string[] {
  return built(main) ? [execPath] : [execPath, main];
}

export function hostProgram(
  options: {
    main?: string;
    execPath?: string;
    platform?: NodeJS.Platform;
    home?: string;
    ownHome?: string;
  } = {},
): string {
  const main = options.main ?? Bun.main;
  const execPath = options.execPath ?? process.execPath;
  const platform = options.platform ?? process.platform;
  const home = options.home ?? homedir();
  const ownHome = options.ownHome ?? userInfo().homedir;
  const words = hostArgv(main, execPath);
  // A host started with another home keeps its data there, and so must the command.
  if (platform === "win32")
    return `${home === ownHome ? "" : `$env:USERPROFILE=${powershell(home)}; `}& ${words.map(powershell).join(" ")}`;
  return `${home === ownHome ? "" : `HOME=${shell(home)} `}${words.map(shell).join(" ")}`;
}
