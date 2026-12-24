import type { CompactResult, SessionCompaction } from "@eta/client-contracts";
import { uiText } from "../i18n";

/** What became of a compaction someone asked for, as a toast. */
export function compactNote(
  result: CompactResult,
  name: string,
  last: SessionCompaction["last"] | undefined,
) {
  if (result.compacted)
    return { title: uiText("compactDone", { name }), tone: "green" as const };
  const runtime = result.runtime;
  const failed = (reason?: string) => ({
    title: uiText("compactFailed", { name }),
    ...(reason ? { body: reason } : {}),
    tone: "red" as const,
  });
  switch (runtime?.outcome) {
    case "busy":
      return {
        title: uiText("compactBusy", { name }),
        tone: "warning" as const,
      };
    case "unsupported":
      return {
        title: uiText("compactUnsupportedBody", { runtime: runtime.runtime }),
        tone: "warning" as const,
      };
    case "aborted":
      return { title: uiText("compactStopped"), tone: "warning" as const };
    case "unconfirmed":
      return {
        title: uiText("compactUnconfirmed", { runtime: runtime.runtime }),
        tone: "warning" as const,
      };
    case "failed":
      return failed(runtime.reason);
    case "empty":
      return { title: uiText("compactNothing"), tone: "blue" as const };
  }
  // eta's own: the session says whether the summary failed or there was nothing to fold.
  return last?.status === "failed"
    ? failed(last.error)
    : { title: uiText("compactNothing"), tone: "blue" as const };
}
