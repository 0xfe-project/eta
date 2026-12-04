import type { SessionCompaction } from "@eta/client-contracts";
import type { OpenSession } from "@eta/harness";
import { kernelOn } from "@eta/core";

/** Whether a session can be asked to compact, and why not when it cannot. */
export type ManualCompaction = SessionCompaction["manual"];

const states = new WeakMap<OpenSession, () => SessionCompaction>();

/** What a session's compaction section says now; undefined for a session it was never attached to. */
export function compactionState(
  session: OpenSession,
): SessionCompaction | undefined {
  return states.get(session)?.();
}

/**
 * The `compaction` section of a session's view: whether it is folding its history right now, how
 * the last time ended, and whether it can be asked to. eta's own compaction says so on the bus
 * (`compaction:start` / `compaction:end`); an external runtime's is told as `compaction:runtime`,
 * by the manager around a `/compact` and by the delegate for the runtime's automatic ones.
 *
 * A runtime that announced a start and never an end (its process went away) is not left
 * compacting forever: the run it was in ends, and a compaction in a run ends with it.
 */
export function attachSessionCompaction(
  session: OpenSession,
  manual: () => ManualCompaction,
): void {
  const on = kernelOn(session.kernel.ctx);
  let active: SessionCompaction["active"] = null;
  let last: SessionCompaction["last"] = null;
  let inRun = false;
  let startedInRun = false;
  const project = (): SessionCompaction => ({
    active,
    last,
    manual: manual(),
  });
  states.set(session, project);

  const begin = (
    reason: NonNullable<SessionCompaction["active"]>["reason"],
  ) => {
    active = { reason, startedAt: Date.now() };
    startedInRun = inRun;
  };
  const end = (
    status: NonNullable<SessionCompaction["last"]>["status"],
    endedAt: number,
    extra: { tokensBefore?: number | undefined; error?: string | undefined },
  ) => {
    last = {
      reason: active?.reason ?? "manual",
      status,
      endedAt,
      ...(extra.tokensBefore === undefined
        ? {}
        : { tokensBefore: extra.tokensBefore }),
      ...(extra.error === undefined ? {} : { error: extra.error }),
    };
    active = null;
  };

  on("turn:run-start", () => {
    inRun = true;
  });
  on("turn:run-end", () => {
    inRun = false;
    if (active !== null && startedInRun)
      end("failed", Date.now(), { error: "the run ended first" });
  });
  on("compaction:start", ({ reason }) => begin(reason));
  on("compaction:end", ({ status, endedAt, tokensBefore, error }) =>
    end(status, endedAt, { tokensBefore, error }),
  );
  on("compaction:runtime", ({ phase, reason, at, status, error }) => {
    if (phase === "start") {
      begin(reason);
      active = { reason, startedAt: at };
    } else if (active !== null) end(status ?? "completed", at, { error });
  });

  session.view.contribute({
    name: "compaction",
    project,
    revision: () => JSON.stringify(project()),
  });
}
