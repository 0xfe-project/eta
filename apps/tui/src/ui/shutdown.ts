/** What ending eta needs from the program around it. */
export interface ShutdownDeps {
  releaseTerminal: () => void;
  stop: () => Promise<void>;
  killNow: () => void;
  restore: () => void;
  writeError: (text: string) => void;
  exit: (code: number) => void;
  deadlineMs: number;
}

const EXIT_OK = 0;
const EXIT_FAILURE = 1;

export type ShutdownSignal = "SIGINT" | "SIGTERM" | "SIGHUP";

function describeError(error: unknown): string {
  return error instanceof Error
    ? (error.stack ?? `${error.name}: ${error.message}`)
    : String(error);
}

function attempt(step: () => void): void {
  try {
    step();
  } catch {}
}

export function createShutdown(deps: ShutdownDeps) {
  let quitting: Promise<void> | undefined;
  let crashing: Promise<void> | undefined;
  let children = 0;
  const running = new Set<{ kill: () => void }>();

  const killPrograms = () => {
    for (const program of [...running]) attempt(program.kill);
  };

  const quit = (): Promise<void> => {
    quitting ??= (async () => {
      attempt(deps.releaseTerminal);
      killPrograms();
      await deps.stop();
      if (crashing) return;
      attempt(deps.restore);
      deps.exit(EXIT_OK);
    })();
    return quitting;
  };

  const crash = (error: unknown): Promise<void> => {
    crashing ??= (async () => {
      attempt(deps.releaseTerminal);
      killPrograms();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, deps.deadlineMs);
      });
      const stopped = (async () => deps.stop())().catch(() => {});
      await Promise.race([stopped, deadline]);
      clearTimeout(timer);
      attempt(deps.killNow);
      attempt(deps.restore);
      attempt(() => deps.writeError(`${describeError(error)}\n`));
      deps.exit(EXIT_FAILURE);
    })();
    return crashing;
  };

  return {
    quit,
    crash,
    leaving: (): boolean => quitting !== undefined || crashing !== undefined,
    onSignal: (signal: ShutdownSignal): void => {
      if (signal === "SIGINT" && children > 0) return;
      void quit();
    },
    runChild: <T>(task: Promise<T>, kill?: () => void): Promise<T> => {
      children += 1;
      const program = kill === undefined ? undefined : { kill };
      if (program) running.add(program);
      return task.finally(() => {
        children -= 1;
        if (program) running.delete(program);
      });
    },
  };
}
