import type { TaskWatchSummaryView } from "@eta/client-contracts";
import { LLM_CODES } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { llmProblemText } from "../src/shared/llm-problem";
import { externalWaitText } from "../src/shared/task-facts";
import { runState } from "../src/shared/task-runs";

// What the host names with a code reaches the reader in words.

test("every gateway code has a text of its own", () => {
  const unnamed = LLM_CODES.filter((code) =>
    llmProblemText({ code, message: "raw" }).includes("raw"),
  );
  expect(unnamed).toEqual([]);
});

test("a run that failed is not said to have been stopped", () => {
  const failed = { status: "failed" } as Parameters<typeof runState>[0];
  expect(runState(failed)).toBe("Run failed");
});

test("a wait without a phase is only said to be one", () => {
  const watch = { currentState: "waiting" } as TaskWatchSummaryView;
  expect(externalWaitText(watch)).toBe("Waiting externally");
});
