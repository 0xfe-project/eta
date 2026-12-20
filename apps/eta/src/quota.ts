import type { RunOutcome } from "@eta/client-contracts";
import { isProviderQuotaError } from "@eta/core";

export function isQuotaExhausted(error: string | null | undefined): boolean {
  if (!error) return false;
  return (
    error === "quota" ||
    error === "quota_exhausted" ||
    error === "model_quota_exhausted" ||
    isProviderQuotaError(error.trim())
  );
}

export function isQuotaFailure(
  result: Pick<RunOutcome, "error" | "failure">,
): boolean {
  return (
    isQuotaExhausted(result.failure?.code) ||
    isQuotaExhausted(result.error) ||
    isQuotaExhausted(result.failure?.providerMessage)
  );
}
