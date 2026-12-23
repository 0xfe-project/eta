import type { LlmCode } from "@eta/client-contracts";
import { uiText } from "../i18n";

/** Every code the gateway has: a new one does not compile until it has a text. */
const PROBLEMS = {
  login_expired: "llmProblemLoginExpired",
  invalid_api_key: "llmProblemInvalidApiKey",
  login_start_failed: "llmProblemLoginStartFailed",
  login_timeout: "llmProblemLoginTimeout",
  device_code_timeout: "llmProblemDeviceCodeTimeout",
  login_failed: "llmProblemLoginFailed",
  login_save_failed: "llmProblemLoginSaveFailed",
  api_key_required: "llmProblemApiKeyRequired",
  duplicate_api_key: "llmProblemDuplicateApiKey",
  key_check_unavailable: "llmProblemKeyCheckUnavailable",
  gateway_unavailable: "llmProblemGatewayUnavailable",
  quota_exhausted: "llmProblemQuotaExhausted",
  rate_limited: "llmProblemRateLimited",
  upstream_error: "llmProblemUpstreamError",
  upstream_unstable: "llmProblemUpstreamUnstable",
  upstream_unreachable: "llmProblemUpstreamUnreachable",
  account_disabled: "llmProblemAccountDisabled",
  model_disabled: "llmProblemModelDisabled",
  model_quota_exhausted: "llmProblemModelQuotaExhausted",
  model_forbidden: "llmProblemModelForbidden",
  model_not_found: "llmProblemModelNotFound",
  no_connection: "llmProblemNoConnection",
  check_failed: "llmProblemCheckFailed",
  usage_unavailable: "llmProblemUsageUnavailable",
  no_token: "llmProblemNoToken",
  not_found: "llmProblemNotFound",
  invalid_request: "llmProblemInvalidRequest",
  unsupported: "llmProblemUnsupported",
} as const satisfies Record<LlmCode, Parameters<typeof uiText>[0]>;

/** A gateway problem (a code and its values) in the user's language. */
export function llmProblemText(problem: {
  code: string;
  message: string;
  params?: { provider?: string | undefined } | undefined;
}): string {
  const key = PROBLEMS[problem.code as keyof typeof PROBLEMS];
  if (key === undefined)
    return uiText("llmProblemUnknown", {
      code: problem.code,
      message: problem.message,
    });
  return uiText(key, { provider: problem.params?.provider ?? "" });
}
