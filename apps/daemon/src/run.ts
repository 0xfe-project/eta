/**
 * One run of a session, from the words that start it to the quiet after it.
 *
 * The same few lines serve a session on the primary (the conversation engine runs it in process)
 * and one on a daemon (the primary asks for it over the link), so a reply means the same thing
 * wherever it ran: the words go in as the session's next run, the runner goes until nothing is
 * left in the inbox, and what the session said is the text of its last assistant message that
 * had any, with what it thought in the same message (or, failing that, the last thought it had).
 */
import type {
  Backgrounded,
  ProcessStep,
  PromptImage,
  RunMessageUsage,
  RunOutcome,
  ToolActivity,
} from "@eta/client-contracts";
import type { AgentMessage, AssistantMessage } from "@eta/core";
import type { ManagedSession } from "@eta/server";
import { kernelOn, tokensReported } from "@eta/core";
import { ActivityRecorder } from "./activity";

/** One assistant message's tokens as its runtime reported them; null tokens when it did not. */
function messageUsageOf(message: AssistantMessage): RunMessageUsage {
  const { usage } = message;
  return {
    at: message.timestamp,
    provider: message.provider,
    model: message.model,
    tokens: tokensReported(usage)
      ? {
          input: usage.input,
          output: usage.output,
          cacheRead: usage.cacheRead,
          cacheWrite: usage.cacheWrite,
          ...(usage.reasoning === undefined
            ? {}
            : { reasoning: usage.reasoning }),
        }
      : null,
  };
}

/** What a session says during a run; `stop` lets go of the listener. */
export function listen(managed: ManagedSession): {
  said: () => {
    text: string;
    thinking: string;
    activity: ToolActivity[];
    process: ProcessStep[];
    failure: RunOutcome["failure"];
    partialOutput: boolean;
    usage: RunMessageUsage[] | undefined;
  };
  stop: () => void;
} {
  // A session on eta's own loop is counted where its requests go out (the host's model layer); one
  // on an external runtime only tells its tokens in its transcript, so they are collected here.
  const usage: RunMessageUsage[] | undefined =
    managed.meta.runtime === undefined ? undefined : [];
  let text = "";
  let thinking = "";
  let failure: RunOutcome["failure"];
  let partialOutput = false;
  const activity = new ActivityRecorder();
  const off = kernelOn(managed.session.kernel.ctx)(
    "message:end",
    ({ message }: { message: AgentMessage }) => {
      activity.see(message);
      if (message.role !== "assistant") return;
      usage?.push(messageUsageOf(message));
      const blocks = Array.isArray(message.content) ? message.content : [];
      const spoken = blocks
        .filter((block) => block.type === "text")
        .map((block) => (block as { text: string }).text)
        .join("");
      const thought = blocks
        .filter((block) => block.type === "thinking")
        .map((block) => (block as { thinking: string }).thinking)
        .join("\n\n")
        .trim();
      if (thought !== "") thinking = thought;
      if (spoken.trim() !== "") text = spoken;
    },
  );
  // Failed native generations emit turn:end, but never message:end. Do not
  // expose their discarded text as a reply or treat them as safe to replay.
  const offTurn =
    managed.meta.runtime === undefined
      ? kernelOn(managed.session.kernel.ctx)("turn:end", ({ message }) => {
          if (message.stopReason === "error")
            partialOutput = message.content.some(
              (part) => part.type === "text" && part.text.trim() !== "",
            );
        })
      : undefined;
  const offFailure = kernelOn(managed.session.kernel.ctx)(
    "turn:run-failed",
    ({ failure: classified }: { failure?: RunOutcome["failure"] }) => {
      if (classified !== undefined) failure = classified;
    },
  );
  return {
    said: () => ({
      text,
      thinking,
      activity: activity.list(),
      process: activity.steps(),
      failure,
      partialOutput,
      usage,
    }),
    stop: () => {
      off();
      offFailure();
      offTurn?.();
    },
  };
}

/**
 * Where the session's journal stands. Whatever is written from here on has a higher `seq`, so this
 * is the line between what the session said before and what the next run will say.
 */
export function lastSeq(managed: ManagedSession): number {
  return managed.session.journaling.entries().at(-1)?.seq ?? 0;
}

/**
 * Run the session on `prompt` until it is quiet. Words that reached the inbox after the run's
 * last look (a steer that lost the race) belong to this run too; a run that failed leaves the
 * inbox as it found it, and asking again would only fail again. `keepGoing` lets a caller that
 * is shutting down end the loop. `images` go in the same first message as the words.
 */
export async function runAndWait(
  managed: ManagedSession,
  prompt: string,
  keepGoing: () => boolean = () => true,
  images: readonly PromptImage[] = [],
): Promise<RunOutcome> {
  const { kernel, runner } = managed.session;
  // Wait for any prior run still unwinding (such as a freshly aborted daemon RPC) before queuing
  // ours so `runner.run()` does not return that dying run's outcome for this prompt.
  while (runner.running && keepGoing())
    await runner.run().catch(() => undefined);
  if (!keepGoing()) return { status: "aborted", text: "", thinking: "" };
  const heard = listen(managed);
  try {
    kernel.nextRun({
      role: "user",
      timestamp: Date.now(),
      content: [
        { type: "text", text: prompt },
        ...images.map((image) => ({
          type: "image" as const,
          data: image.dataBase64,
          mimeType: image.mime,
        })),
      ],
    });
    let result = await runner.run();
    while (
      result.status === "completed" &&
      kernel.inboxDepth > 0 &&
      keepGoing()
    )
      result = await runner.run();
    return outcomeOf(result.status, result.error, heard.said());
  } finally {
    heard.stop();
  }
}

/** A run's outcome: how it ended, and what the session said in it (`listen`). */
export function outcomeOf(
  status: RunOutcome["status"],
  error: string | undefined,
  said: ReturnType<ReturnType<typeof listen>["said"]>,
): RunOutcome {
  return {
    status,
    ...(status === "failed"
      ? {
          error: error ?? "The run failed.",
          ...(said.failure === undefined ? {} : { failure: said.failure }),
          ...(said.partialOutput ? { partialOutput: true } : {}),
        }
      : {}),
    text: said.text,
    thinking: said.thinking,
    ...(said.activity.length === 0 ? {} : { activity: said.activity }),
    ...(said.process.length === 0 ? {} : { process: said.process }),
    ...(said.usage === undefined ? {} : { usage: said.usage }),
  };
}

/** How long `waitBackground` waits, and what ends the wait early. */
export interface BackgroundWait {
  /** The longest wait for the runtime's own turn, in case its notification is lost. */
  limitMs: number;
  /** Somebody else needs the session (a comment, a stop): stop waiting. */
  signal: AbortSignal;
  /** The runtime's own turn began: from here on the wait follows a run, as `runAndWait` does. */
  following: () => void;
}

/** How long the runtime may take to open its turn after its background work ended. */
const BACKGROUND_GRACE_MS = 15_000;
/** How often the runtime's background work is looked at while nothing else would say it ended. */
const BACKGROUND_POLL_MS = 1_000;

/**
 * After a run: the runtime's turn ended with work still running in the background (Claude Code
 * moves a long build there and stops). When that work ends, the runtime opens a turn of its own on
 * the notification (the session's `wake` starts a run for it): wait for that run, and answer it the
 * way `runAndWait` answers its own. A run already going when this is asked is that turn. The same
 * wait serves a session on the primary and one on a daemon (`backgrounded` over the link).
 */
export function waitBackground(
  managed: ManagedSession,
  wait: BackgroundWait,
): Promise<Backgrounded> {
  const pending = managed.background;
  const { runner, kernel } = managed.session;
  if (pending === undefined || (!runner.running && pending() === 0))
    return Promise.resolve({ kind: "none" });
  return new Promise((resolve) => {
    const on = kernelOn(kernel.ctx);
    /** What to let go of when the wait ends. */
    const cleanups: (() => void)[] = [];
    let heard: ReturnType<typeof listen> | undefined;
    let quietSince: number | undefined;
    let over = false;
    const end = (result: Backgrounded) => {
      if (over) return;
      over = true;
      for (const cleanup of cleanups) cleanup();
      heard?.stop();
      resolve(result);
    };
    const follow = () => {
      if (over || heard !== undefined) return;
      heard = listen(managed);
      wait.following();
    };
    const called = () => end({ kind: "called" });
    cleanups.push(
      on("turn:run-start", follow),
      on("turn:run-end", ({ status, error }) => {
        if (heard === undefined) return;
        end({
          kind: "turn",
          outcome: outcomeOf(status, error, heard.said()),
        });
      }),
    );
    // A run that has begun ends on its own, whatever the limit says.
    const limit = setTimeout(() => {
      if (heard === undefined) end({ kind: "quiet" });
    }, wait.limitMs);
    const poll = setInterval(() => {
      if (heard !== undefined) return;
      if (pending() > 0) {
        quietSince = undefined;
        return;
      }
      quietSince ??= Date.now();
      if (Date.now() - quietSince >= BACKGROUND_GRACE_MS)
        end({ kind: "quiet" });
    }, BACKGROUND_POLL_MS);
    cleanups.push(
      () => clearTimeout(limit),
      () => clearInterval(poll),
      () => wait.signal.removeEventListener("abort", called),
    );
    if (wait.signal.aborted) {
      called();
      return;
    }
    wait.signal.addEventListener("abort", called);
    if (runner.running) follow();
  });
}
