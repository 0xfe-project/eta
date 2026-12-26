import type { Locale } from "./config/types";
import os from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { ProcessTerminal } from "@earendil-works/pi-tui";
import { createDraftStore } from "./config/drafts";
import { loadConfig } from "./config/load";
import { resolvePaths } from "./config/paths";
import { ensureConfigFile } from "./config/save";
import { loadState, saveState } from "./config/state";
import {
  createConnectionController,
  DEFAULT_TIMING,
} from "./connection/controller";
import { findHostProgram } from "./connection/host-program";
import { extensions } from "./extensions.gen";
import { createRegistry } from "./extensions/registry";
import { chooseLocale } from "./i18n/locale";
import { translatorFor } from "./i18n/messages";
import { createApp } from "./ui/app";
import { mainMessages } from "./ui/entry-messages";
import { runInterface, runOnTerminal } from "./ui/run-interface";
import { EtaScreen } from "./ui/screen";
import { TUI_VERSION } from "./version";

const EXIT_OK = 0;
const EXIT_FAILURE = 1;
const EXIT_USAGE = 2;
const CRASH_STOP_DEADLINE_MS = DEFAULT_TIMING.temporaryStopMs + 2_000;

export interface LaunchOptions {
  /** What follows the command on the command line. */
  args: readonly string[];
  /** The command as the user typed it, for the usage and the argument problems. */
  command: string;
  /** The `eta-host` this interface is part of, when it is part of one. */
  ownHost?: string;
}

function answerArguments(
  { args, command }: LaunchOptions,
  locale: Locale,
): number | undefined {
  const t = translatorFor(mainMessages, locale);
  const usage = () =>
    t("usage", {
      command,
      config: resolvePaths(process.env, process.platform, os.homedir()).config,
    });
  const [first] = args;
  if (first === undefined) return undefined;
  if (args.length === 1 && first === "--version") {
    process.stdout.write(`eta ${TUI_VERSION}\n`);
    return EXIT_OK;
  }
  if (args.length === 1 && (first === "--help" || first === "-h")) {
    process.stdout.write(`${usage()}\n`);
    return EXIT_OK;
  }
  const unknown =
    args.find((a) => !["--version", "--help", "-h"].includes(a)) ??
    args.join(" ");
  process.stderr.write(
    `${t("unknownArgument", { command, arg: unknown })}\n\n${usage()}\n`,
  );
  return EXIT_USAGE;
}

async function openInterface(ownHost: string | undefined): Promise<void> {
  const home = os.homedir();
  const paths = resolvePaths(process.env, process.platform, home);
  const loaded = await loadConfig(paths.config);
  const state = await loadState(paths.state);
  const registry = createRegistry(extensions);
  const controller = createConnectionController({
    paths,
    setting: loaded.config.connection,
    env: process.env,
    findHost: () =>
      findHostProgram({
        env: process.env,
        platform: process.platform,
        home,
        own: ownHost,
      }),
    tuiVersion: TUI_VERSION,
  });
  const screen = new EtaScreen(new ProcessTerminal(), loaded.config.mouse);
  const drafts = createDraftStore(join(dirname(paths.state), "tui-drafts"));
  runInterface({
    process,
    controller,
    deadlineMs: CRASH_STOP_DEADLINE_MS,
    screen,
    drafts,
    startProgram: runOnTerminal,
    draw: ({ quit, runProcess }) => {
      createApp(screen, {
        controller,
        registry,
        paths,
        drafts,
        initialConfig: loaded,
        initialState: state,
        env: process.env,
        platform: process.platform,
        tuiVersion: TUI_VERSION,
        loadConfig,
        ensureConfigFile,
        saveState,
        runProcess,
        which: (command) => Bun.which(command),
        quit,
      });
    },
  });
}

/** Answers the arguments, else opens the interface. The exit code goes to `process.exitCode`. */
export function launchTui(options: LaunchOptions): void {
  const locale = chooseLocale(undefined, process.env);
  const answered = answerArguments(options, locale);
  if (answered !== undefined) {
    process.exitCode = answered;
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write(
      `${translatorFor(mainMessages, locale)("needsTerminal", { command: options.command })}\n`,
    );
    process.exitCode = EXIT_FAILURE;
    return;
  }
  openInterface(options.ownHost).catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
    process.exit(EXIT_FAILURE);
  });
}
