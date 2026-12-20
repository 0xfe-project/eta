import { expect, it } from "vitest";
import { classifyFailure } from "../src/kernel/failure";

it.each([
  [{ type: "usage_limit_reached" }, "quota"],
  [
    {
      code: "model_cooldown",
      last_upstream_error: "usage_limit_reached: reset in 1h",
    },
    "quota",
  ],
  [
    {
      code: "model_cooldown",
      last_upstream_error: "rate_limit_exceeded: slow down",
    },
    "rate_limit",
  ],
  [{ type: "rate_limit_exceeded" }, "rate_limit"],
] as const)(
  "distinguishes a spent allowance from a transient 429: %j",
  (error, code) => {
    const failure = classifyFailure({
      stopReason: "error",
      provider: "llm",
      model: "model-a",
      errorMessage: `429: ${JSON.stringify({ error })}`,
    });
    expect(failure).toMatchObject({ code, retryable: code === "rate_limit" });
  },
);
